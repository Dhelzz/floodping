"""
Automated Integration Tests for FloodPing-Py API
Covers Endpoints, Service Worker Scope Header, VAPID, and Post Management CRUD
"""

import asyncio
from fastapi.testclient import TestClient
from main import app
import config_manager

client = TestClient(app)
cfg = config_manager.load_config()
api_key = cfg.get("api_key")

def run_tests():
    print("=== STARTING FLOODPING-PY INTEGRATION TESTS ===")

    # 1. Test Index HTML
    res = client.get("/")
    assert res.status_code == 200, f"Index failed: {res.status_code}"
    assert "FloodPing" in res.text
    print("[PASS] GET / -> 200 OK & rendered HTML")

    # 2. Test Weather API
    res = client.get("/api/v1/weather")
    assert res.status_code == 200
    data = res.json()
    assert data.get("ok") is True
    assert "temperature" in data
    print(f"[PASS] GET /api/v1/weather -> {data.get('condition')} ({data.get('temperature')}°C)")

    # 3. Test VAPID Key & Email Config
    res = client.get("/api/v1/vapid-public-key")
    assert res.status_code == 200
    vapid_key = res.json().get("public_key")
    assert len(vapid_key) > 20
    print(f"[PASS] GET /api/v1/vapid-public-key -> {vapid_key[:25]}...")

    latest_cfg = config_manager.load_config()
    assert latest_cfg.get("vapid", {}).get("email") == "admin@floodping.dev", "VAPID email must be admin@floodping.dev"
    print("[PASS] VAPID email verified as admin@floodping.dev")

    # 4. Test Service Worker Root Route & Scope Header
    sw_res = client.get("/sw.js")
    assert sw_res.status_code == 200, f"SW route failed with status {sw_res.status_code}"
    assert "javascript" in sw_res.headers.get("content-type", "").lower()
    assert sw_res.headers.get("service-worker-allowed") == "/", f"Missing Service-Worker-Allowed header: {sw_res.headers}"
    assert "floodping" in sw_res.text.lower()
    print("[PASS] GET /sw.js -> 200 OK, Content-Type: JS, Service-Worker-Allowed: /")

    # 5. Test Telemetry without Auth
    res = client.post("/api/v1/telemetry", json={
        "device_id": "POS-01",
        "suhu": 28.5,
        "kelembapan": 78,
        "hujan_persen": 65,
        "hujan_valid": True,
        "tinggi_air": 42.5,
        "d0": 150.0,
        "status": "WASPADA"
    })
    assert res.status_code == 401, f"Expected 401, got {res.status_code}"
    print("[PASS] POST /api/v1/telemetry without API Key -> 401 Unauthorized (Protected)")

    # 6. Test Telemetry with Valid API Key
    res = client.post(
        "/api/v1/telemetry",
        headers={"X-API-Key": api_key},
        json={
            "device_id": "POS-01",
            "suhu": 28.5,
            "kelembapan": 78,
            "hujan_persen": 65,
            "hujan_valid": True,
            "tinggi_air": 42.5,
            "d0": 150.0,
            "status": "WASPADA"
        }
    )
    assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.text}"
    t_res = res.json()
    assert t_res.get("ok") is True
    assert "cuaca_api" in t_res
    assert t_res.get("batas_waspada") == 30.0
    assert t_res.get("batas_bahaya") == 60.0
    print(f"[PASS] POST /api/v1/telemetry with X-API-Key -> 200 OK & Bidirectional Response")

    # 7. Test Demo Simulator (Classroom override)
    res = client.post("/api/v1/simulate", json={"device_id": "POS-01", "status": "BAHAYA"})
    assert res.status_code == 200
    print("[PASS] POST /api/v1/simulate POS-01 -> BAHAYA")

    # Verify status change reflected in posts
    res = client.get("/api/v1/posts")
    assert res.status_code == 200
    posts = res.json()
    p1 = next(p for p in posts if p["device_id"] == "POS-01")
    assert p1["status"] == "BAHAYA"
    print("[PASS] GET /api/v1/posts -> POS-01 status updated to BAHAYA")

    # 8. Test Alarm Acknowledge
    res = client.post("/api/v1/alarm/acknowledge", json={"device_id": "POS-01"})
    assert res.status_code == 200
    assert res.json().get("ok") is True
    print("[PASS] POST /api/v1/alarm/acknowledge -> Alarm silenced")

    # 9. Reset Simulator override
    res = client.post("/api/v1/simulate", json={"device_id": "POS-01", "status": "AUTO"})
    assert res.status_code == 200
    print("[PASS] POST /api/v1/simulate POS-01 -> AUTO reset")

    # 10. Test Push Subscription Registration
    res = client.post("/api/v1/subscribe", json={
        "endpoint": "https://fcm.googleapis.com/fcm/send/test-endpoint-token",
        "keys": {
            "p256dh": "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QT9AcUbVJaBoeWcvn",
            "auth": "tBHItJI5svbpez7KI4CCXg"
        }
    })
    assert res.status_code == 200
    print("[PASS] POST /api/v1/subscribe -> Registered successfully")

    # 11. Test Dynamic Post Management CRUD
    # CREATE POST
    new_post_payload = {
        "device_id": "POS-04",
        "name": "Pos 4 — Bendungan Hilir Test",
        "lat": -6.435,
        "lon": 106.725,
        "d0": 160.0,
        "type": "dummy",
        "dummy_config": {
            "tinggi_air": 22.0,
            "hujan_persen": 15.0,
            "suhu": 28.5,
            "kelembapan": 75.0,
            "auto_fluctuate": True
        }
    }
    create_res = client.post("/api/v1/posts", json=new_post_payload)
    assert create_res.status_code == 200, f"Create post failed: {create_res.text}"
    assert create_res.json().get("ok") is True
    print("[PASS] POST /api/v1/posts -> Created POS-04 successfully")

    # Verify POS-04 appears in GET /api/v1/posts
    posts_res = client.get("/api/v1/posts")
    posts = posts_res.json()
    p4 = next((p for p in posts if p["device_id"] == "POS-04"), None)
    assert p4 is not None, "POS-04 not found in posts list"
    assert p4["name"] == "Pos 4 — Bendungan Hilir Test"
    assert p4["type"] == "dummy"
    assert p4["dummy_config"]["tinggi_air"] == 22.0
    print("[PASS] GET /api/v1/posts -> POS-04 verified with dummy_config")

    # UPDATE POST (Switch mode & fine-tuning)
    update_res = client.put("/api/v1/posts/POS-04", json={
        "name": "Pos 4 — Bendungan Hilir Updated",
        "type": "dummy",
        "dummy_config": {
            "tinggi_air": 35.0,
            "hujan_persen": 50.0,
            "suhu": 27.0,
            "kelembapan": 85.0,
            "auto_fluctuate": False
        }
    })
    assert update_res.status_code == 200, f"Update post failed: {update_res.text}"
    updated_p4 = update_res.json().get("post", {})
    assert updated_p4["name"] == "Pos 4 — Bendungan Hilir Updated"
    assert updated_p4["dummy_config"]["auto_fluctuate"] is False
    assert updated_p4["dummy_config"]["tinggi_air"] == 35.0
    print("[PASS] PUT /api/v1/posts/POS-04 -> Updated name and fine-tuning baseline successfully")

    # DELETE POST
    del_res = client.delete("/api/v1/posts/POS-04")
    assert del_res.status_code == 200, f"Delete post failed: {del_res.text}"
    assert del_res.json().get("ok") is True
    print("[PASS] DELETE /api/v1/posts/POS-04 -> Deleted POS-04 successfully")

    # Verify POS-04 is no longer in GET /api/v1/posts
    posts_res2 = client.get("/api/v1/posts")
    assert not any(p["device_id"] == "POS-04" for p in posts_res2.json())
    print("[PASS] GET /api/v1/posts -> Verified POS-04 was removed")

    # 12. Test Logs & History
    res = client.get("/api/v1/logs?limit=5")
    assert res.status_code == 200
    logs = res.json()
    assert len(logs) > 0
    print(f"[PASS] GET /api/v1/logs -> Retrieved {len(logs)} records")

    res = client.get("/api/v1/telemetry/history?device_id=POS-01&limit=5")
    assert res.status_code == 200
    history = res.json()
    assert len(history) > 0
    print(f"[PASS] GET /api/v1/telemetry/history -> Retrieved {len(history)} records")

    print("\n🎉 ALL 12 INTEGRATION TESTS PASSED PERFECTLY!")

if __name__ == "__main__":
    run_tests()
