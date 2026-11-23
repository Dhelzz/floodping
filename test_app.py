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

    # 6b. Test Operator Authentication & Protection
    # Unauthorized attempt to simulate
    unauth_sim = client.post("/api/v1/simulate", json={"device_id": "POS-01", "status": "BAHAYA"})
    assert unauth_sim.status_code == 401, f"Expected 401 unauth simulate, got {unauth_sim.status_code}"
    print("[PASS] POST /api/v1/simulate without auth -> 401 Unauthorized (Protected)")

    # Failed login attempt
    fail_login = client.post("/api/v1/auth/login", json={"username": "fadhel", "password": "wrongpassword"})
    assert fail_login.status_code == 401
    print("[PASS] POST /api/v1/auth/login with wrong NIM -> 401 Unauthorized")

    # Successful login attempt (Fadhel Muhammad Dzikri - 261010100778)
    login_res = client.post("/api/v1/auth/login", json={"username": "fadhel", "password": "261010100778"})
    assert login_res.status_code == 200, f"Login failed: {login_res.text}"
    login_data = login_res.json()
    assert login_data.get("ok") is True
    token = login_data.get("token")
    assert token and token.startswith("fp_token_")
    auth_headers = {"Authorization": f"Bearer {token}"}
    print(f"[PASS] POST /api/v1/auth/login (fadhel) -> 200 OK, Token: {token[:18]}...")

    # Verify /api/v1/auth/me
    me_res = client.get("/api/v1/auth/me", headers=auth_headers)
    assert me_res.status_code == 200
    assert me_res.json().get("user", {}).get("username") == "fadhel"
    print(f"[PASS] GET /api/v1/auth/me -> Operator {me_res.json().get('user', {}).get('name')}")

    # 6c. Test Remote D0 Calibration Endpoint
    calib_sched = client.post("/api/v1/posts/POS-01/calibrate", headers=auth_headers)
    assert calib_sched.status_code == 200
    assert calib_sched.json().get("ok") is True
    print("[PASS] POST /api/v1/posts/POS-01/calibrate -> Scheduled calibration")

    # Verify telemetry ingestion picks up calibrate_d0: True
    t_calib = client.post(
        "/api/v1/telemetry",
        headers={"X-API-Key": api_key},
        json={
            "device_id": "POS-01",
            "suhu": 29.0,
            "kelembapan": 75,
            "hujan_persen": 0,
            "hujan_valid": True,
            "tinggi_air": 10.0,
            "d0": 150.0,
            "status": "AMAN"
        }
    )
    assert t_calib.status_code == 200
    assert t_calib.json().get("calibrate_d0") is True
    print("[PASS] POST /api/v1/telemetry -> Received calibrate_d0: true flag for ESP32!")

    # 7. Test Demo Simulator (Classroom override) with Operator Token
    res = client.post("/api/v1/simulate", headers=auth_headers, json={"device_id": "POS-01", "status": "BAHAYA"})
    assert res.status_code == 200
    print("[PASS] POST /api/v1/simulate POS-01 -> BAHAYA (Authenticated)")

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
    res = client.post("/api/v1/simulate", headers=auth_headers, json={"device_id": "POS-01", "status": "AUTO"})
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

    # 10b. Test Test-Push Endpoint (Verification of sent_count, total_subs, and detailed error reporting)
    unauth_test_push = client.post("/api/v1/test-push")
    assert unauth_test_push.status_code == 401
    print("[PASS] POST /api/v1/test-push without token -> 401 Unauthorized (Protected)")

    auth_test_push = client.post("/api/v1/test-push", headers=auth_headers)
    assert auth_test_push.status_code == 200
    tp_data = auth_test_push.json()
    assert "sent_count" in tp_data and "total_subs" in tp_data
    assert tp_data["total_subs"] >= 1
    print(f"[PASS] POST /api/v1/test-push -> 200 OK (sent: {tp_data['sent_count']}, total: {tp_data['total_subs']})")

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
    create_res = client.post("/api/v1/posts", headers=auth_headers, json=new_post_payload)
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
    update_res = client.put("/api/v1/posts/POS-04", headers=auth_headers, json={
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
    del_res = client.delete("/api/v1/posts/POS-04", headers=auth_headers)
    assert del_res.status_code == 200, f"Delete post failed: {del_res.text}"
    assert del_res.json().get("ok") is True
    print("[PASS] DELETE /api/v1/posts/POS-04 -> Deleted POS-04 successfully")

    # Verify POS-04 is no longer in GET /api/v1/posts
    posts_res2 = client.get("/api/v1/posts")
    assert not any(p["device_id"] == "POS-04" for p in posts_res2.json())
    print("[PASS] GET /api/v1/posts -> Verified POS-04 was removed")

    # 12. Test Logs & History & CSV Export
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

    # 13. Test CSV Export Endpoint
    csv_res = client.get("/api/v1/logs/export")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers.get("content-type", "")
    assert "floodping_telemetry.csv" in csv_res.headers.get("content-disposition", "")
    assert "id,timestamp,device_id,tinggi_air,hujan_persen,suhu,kelembapan,status,d0" in csv_res.text
    print(f"[PASS] GET /api/v1/logs/export -> 200 OK (CSV attachment verified)")

    # 14. Test Operator Audit Logs Endpoint
    unauth_audit = client.get("/api/v1/audit-logs")
    assert unauth_audit.status_code == 401, f"Expected 401 for unauth audit-logs, got {unauth_audit.status_code}"
    print("[PASS] GET /api/v1/audit-logs without token -> 401 Unauthorized (Protected)")

    auth_audit = client.get("/api/v1/audit-logs", headers=auth_headers)
    assert auth_audit.status_code == 200
    audit_data = auth_audit.json()
    assert isinstance(audit_data, list)
    assert len(audit_data) > 0
    first_audit = audit_data[0]
    assert "action" in first_audit and "username" in first_audit and "timestamp" in first_audit
    print(f"[PASS] GET /api/v1/audit-logs -> 200 OK ({len(audit_data)} audit records logged)")

    # 15. Test Anti Brute-Force Rate Limiter & Security (SHA-256 Auth)
    # Verify profile never leaks nim_hash
    assert "nim_hash" not in login_data.get("user", {})
    assert "nim_hash" not in me_res.json().get("user", {})
    print("[PASS] Verified zero credential/hash leakage in operator API profiles")

    # Test progressive brute force lockout for an attacker IP
    attacker_headers = {"X-Forwarded-For": "198.51.100.42"}
    for attempt in range(1, 5):
        bf_res = client.post("/api/v1/auth/login", headers=attacker_headers, json={"username": "andra", "password": "wrong"})
        assert bf_res.status_code == 401, f"Attempt {attempt} expected 401, got {bf_res.status_code}"
    
    # 5th attempt must trigger 429 Too Many Requests
    bf_lockout = client.post("/api/v1/auth/login", headers=attacker_headers, json={"username": "andra", "password": "wrong"})
    assert bf_lockout.status_code == 429, f"Attempt 5 expected 429 lockout, got {bf_lockout.status_code}"
    lockout_data = bf_lockout.json()
    assert lockout_data.get("retry_after") >= 60, f"Expected retry_after >= 60, got {lockout_data.get('retry_after')}"
    assert "Terlalu banyak percobaan gagal" in lockout_data.get("detail", "")
    print(f"[PASS] Anti Brute-Force Rate Limiter triggered HTTP 429 (retry_after: {lockout_data.get('retry_after')}s)")

    # Test SHA-256 login with another operator from another IP
    andra_login = client.post("/api/v1/auth/login", headers={"X-Forwarded-For": "203.0.113.10"}, json={"username": "andra", "password": "261010100681"})
    assert andra_login.status_code == 200
    assert andra_login.json().get("user", {}).get("username") == "andra"
    print("[PASS] POST /api/v1/auth/login (andra / SHA-256 verified) -> 200 OK")

    print("\n🎉 ALL 15 INTEGRATION TESTS PASSED PERFECTLY!")

if __name__ == "__main__":
    run_tests()
