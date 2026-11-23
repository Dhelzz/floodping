"""
Notification & Web Push Manager for FloodPing-Py
Handles pywebpush delivery, VAPID signing, HTTP fallback,
and the continuous 7-second emergency alarm burst loop for BAHAYA states.
"""

import asyncio
import json
import logging
from typing import Dict, Any, Optional
from database import get_all_push_subscriptions, delete_push_subscription, acknowledge_active_alerts

logger = logging.getLogger("FloodPing.Notifier")

# Active alarm burst tasks by device_id
_alarm_tasks: Dict[str, asyncio.Task] = {}
_is_alarm_active: bool = False
_last_push_error: Optional[str] = None


def is_any_alarm_active() -> bool:
    return _is_alarm_active or len(_alarm_tasks) > 0


def get_last_push_error() -> Optional[str]:
    """Retrieve the last recorded error message during Web Push dispatch."""
    global _last_push_error
    return _last_push_error


def send_web_push(subscription_info: Dict[str, Any], payload: Dict[str, Any], vapid_config: Dict[str, Any]) -> bool:
    """Send push notification to single subscription using pywebpush with error handling and high urgency."""
    global _last_push_error
    try:
        from pywebpush import webpush, WebPushException
        from py_vapid import Vapid

        vapid_private = vapid_config.get("private_key")
        vapid_claims = {
            "sub": f"mailto:{vapid_config.get('email', 'admin@floodping.dev')}"
        }

        # If private key is PEM string, instantiate via Vapid.from_pem for py_vapid
        if isinstance(vapid_private, str) and "-----BEGIN" in vapid_private:
            try:
                vapid_key_arg = Vapid.from_pem(vapid_private.encode("utf-8"))
            except Exception as e:
                logger.warning(f"[Push] Vapid.from_pem error, falling back to raw key: {e}")
                vapid_key_arg = vapid_private
        else:
            vapid_key_arg = vapid_private

        urgency = payload.get("urgency", "high")
        custom_headers = {
            "Urgency": urgency
        }

        webpush(
            subscription_info=subscription_info,
            data=json.dumps(payload),
            vapid_private_key=vapid_key_arg,
            vapid_claims=vapid_claims,
            headers=custom_headers,
            ttl=60,
            timeout=5
        )
        _last_push_error = None
        return True
    except Exception as exc:
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        response_text = getattr(getattr(exc, "response", None), "text", None)
        err_msg = str(exc)
        if status_code:
            err_msg += f" (HTTP {status_code}"
            if response_text:
                err_msg += f": {response_text[:120]}"
            err_msg += ")"
        _last_push_error = err_msg

        # Check if subscription has expired or is gone (HTTP 404 or 410)
        if status_code in (404, 410) or "410" in err_msg or "404" in err_msg or "Gone" in err_msg:
            endpoint = subscription_info.get("endpoint", "")
            if endpoint:
                delete_push_subscription(endpoint)
                logger.info(f"[Push] Removed expired subscription {endpoint[:30]}...")
        else:
            logger.error(f"[Push] Send failed: {err_msg}")
        return False


async def broadcast_push_notification(payload: Dict[str, Any], vapid_config: Dict[str, Any]) -> int:
    """Broadcast push notification payload to all stored subscriptions asynchronously in parallel."""
    subs = get_all_push_subscriptions()
    if not subs:
        logger.info(f"[Push] No subscriptions registered yet. Payload ready: {payload.get('title')}")
        return 0

    loop = asyncio.get_running_loop()

    async def _send_one(sub):
        try:
            return await loop.run_in_executor(None, send_web_push, sub, payload, vapid_config)
        except Exception as e:
            logger.error(f"[Push] Error dispatching push: {e}")
            return False

    results = await asyncio.gather(*[_send_one(sub) for sub in subs], return_exceptions=True)
    success_count = sum(1 for r in results if r is True)

    logger.info(f"[Push] Broadcast delivered to {success_count}/{len(subs)} endpoints.")
    return success_count


async def _run_alarm_burst(device_id: str, station_name: str, vapid_config: Dict[str, Any]):
    """Background burst loop that re-sends call-style alarm push notifications every 7 seconds."""
    global _is_alarm_active
    _is_alarm_active = True
    iteration = 1
    logger.warning(f"[ALARM BURST] Started emergency call-style alarm loop for {device_id} ({station_name})")

    try:
        while True:
            payload = {
                "title": f"🚨 BAHAYA BANJIR! {station_name}",
                "body": f"Peringatan Darurat #{iteration}: Air meluap melebihi batas bahaya! Buka aplikasi & evakuasi.",
                "tag": "floodping-danger",
                "renotify": True,
                "requireInteraction": True,
                "urgency": "high",
                "vibrate": [600, 200, 600, 200, 1000],
                "data": {
                    "device_id": device_id,
                    "status": "BAHAYA",
                    "action_url": "/?alarm=1",
                    "burst_count": iteration,
                    "timestamp": asyncio.get_event_loop().time()
                },
                "actions": [
                    {"action": "open_app", "title": "🚨 Buka Pantauan"},
                    {"action": "silence", "title": "🔕 MATIKAN ALARM"}
                ]
            }

            await broadcast_push_notification(payload, vapid_config)
            iteration += 1
            await asyncio.sleep(7.0)

    except asyncio.CancelledError:
        logger.info(f"[ALARM BURST] Cancelled / Acknowledged for {device_id}")
    finally:
        _alarm_tasks.pop(device_id, None)
        if not _alarm_tasks:
            _is_alarm_active = False


def trigger_state_alert(device_id: str, station_name: str, old_status: str, new_status: str,
                        tinggi_air: float, hujan_persen: float, vapid_config: Dict[str, Any]):
    """Dispatch tiered alerts based on new state."""
    global _is_alarm_active

    # 1. Tier 2: BAHAYA -> Call-Style Alarm Burst Loop
    if new_status == "BAHAYA":
        if device_id not in _alarm_tasks:
            task = asyncio.create_task(_run_alarm_burst(device_id, station_name, vapid_config))
            _alarm_tasks[device_id] = task

    # If status lowered from BAHAYA to lower state, stop burst
    elif old_status == "BAHAYA" and new_status != "BAHAYA":
        stop_alarm_for_device(device_id)

    # 2. Tier 1: Message-Style Alert (WASPADA / SIAGA)
    if new_status == "WASPADA":
        payload = {
            "title": f"⚠️ STATUS WASPADA: {station_name}",
            "body": f"PERINGATAN WASPADA: Ketinggian air mencapai {tinggi_air:.1f} cm (Mendekati Ambang Bahaya). Segera siagakan langkah mitigasi banjir & pantau terus debit air!",
            "tag": f"floodping-waspada-{device_id}",
            "renotify": True,
            "requireInteraction": True,
            "urgency": "high",
            "vibrate": [400, 150, 400, 150, 500],
            "data": {
                "device_id": device_id,
                "status": "WASPADA",
                "action_url": "/"
            },
            "actions": [
                {"action": "open_app", "title": "⚠️ Pantau Ketinggian Air"}
            ]
        }
        asyncio.create_task(broadcast_push_notification(payload, vapid_config))

    elif new_status == "SIAGA":
        payload = {
            "title": f"🌧️ SIAGA HUJAN — {station_name}",
            "body": f"Hujan terdeteksi di {station_name} ({hujan_persen:.0f}%). Sistem telemetri ultrasonik aktif memantau potensi luapan air.",
            "tag": "floodping-rain",
            "renotify": True,
            "requireInteraction": False,
            "urgency": "normal",
            "vibrate": [200, 100, 200],
            "data": {
                "device_id": device_id,
                "status": "SIAGA",
                "action_url": "/"
            },
            "actions": [
                {"action": "open_app", "title": "Lihat Dashboard"}
            ]
        }
        asyncio.create_task(broadcast_push_notification(payload, vapid_config))


def stop_alarm_for_device(device_id: Optional[str] = None) -> int:
    """Stop active burst task and acknowledge alerts."""
    global _is_alarm_active
    count = 0

    if device_id and device_id in _alarm_tasks:
        _alarm_tasks[device_id].cancel()
        _alarm_tasks.pop(device_id, None)
        count += 1
    elif not device_id:
        for dev, task in list(_alarm_tasks.items()):
            task.cancel()
            count += 1
        _alarm_tasks.clear()

    if not _alarm_tasks:
        _is_alarm_active = False

    acknowledged_count = acknowledge_active_alerts(device_id)
    return count + acknowledged_count
