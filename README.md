# FloodPing-Py 🌊🚨
**100% Self-Hosted IoT Flood Early-Warning Telemetry & Alerting System**

Built using **Python 3 (FastAPI + Uvicorn)** and a responsive **Mobile-First Progressive Web App (PWA)** frontend with Tailwind CSS, Chart.js, Lucide Icons, and WebSockets (`/ws`).

---

## 🌟 Key Features

1. **100% Self-Hosted & Zero Cloud Dependency:**
   - No dependence on Blynk, Thinger.io, Telegram bots, or WhatsApp bots.
   - All telemetry ingestion, database storage, API authentication, alerting, and simulation run locally on your Python server.

2. **Multi-Pos Architecture (3 Stations Simultaneously):**
   - **Pos 1 — Jembatan Utama (`POS-01` - LIVE ESP32-C3):** Receives real sensor telemetry from ESP32-C3 over WiFi HTTP or USB Serial backup.
   - **Pos 2 — Hulu Sungai / Pamulang (`POS-02` - DUMMY):** Background asyncio task generates realistic fluctuating telemetry every 3 seconds (defaults to light rain / `SIAGA` state).
   - **Pos 3 — Hilir Drainase / Parung (`POS-03` - DUMMY):** Background asyncio task generates normal (`AMAN`) fluctuating telemetry every 3 seconds.
   - **Classroom 1-Click Simulator:** Easily override any station to `AMAN`, `SIAGA`, `WASPADA`, or `BAHAYA` for live demonstrations.

3. **Secure API Authentication & Bidirectional Telemetry:**
   - Protected endpoint: `POST /api/v1/telemetry` requires header `X-API-Key`.
   - Secret key auto-generated into `config.json` on first run (`FLOODPING-KEY-...`).
   - Server returns bidirectional response with live Open-Meteo weather and active thresholds to synchronize the ESP32.

4. **Live Weather via Open-Meteo API:**
   - Fetches live weather for Parung / Pamulang, West Java (`lat=-6.42, lon=106.73`) cached every 10 minutes.

5. **Lock-Screen Web Push & Emergency Call-Style Alarm:**
   - Built-in VAPID key generation with `pywebpush`.
   - **Tier 1 (SIAGA / WASPADA):** Single push notification (`tag: "floodping-rain"`).
   - **Tier 2 (BAHAYA):** Emergency background loop sending high-priority Web Push bursts every 7 seconds until acknowledged.
   - Full-Screen Flashing Red Emergency Overlay with synthesized wailing siren via Web Audio API.

6. **USB Serial Backup:**
   - If WiFi drops, connect ESP32-C3 directly via USB Type-C and enable the Serial Worker (115200 baud).

---

## 🚀 Quick Start Guide

### 1. Run Server
```bash
python -m uvicorn main:app --host 0.0.0.0 --port 8000
```
Open your browser at:
`http://localhost:8000` or `http://<YOUR_IP>:8000` on your mobile phone connected to the same WiFi.

### 2. ESP32-C3 Telemetry Example (cURL / HTTP)
```bash
curl -X POST http://localhost:8000/api/v1/telemetry \
  -H "Content-Type: application/json" \
  -H "X-API-Key: YOUR_API_KEY_FROM_CONFIG" \
  -d '{
    "device_id": "POS-01",
    "suhu": 28.5,
    "kelembapan": 78,
    "hujan_persen": 65,
    "hujan_valid": true,
    "tinggi_air": 42.5,
    "d0": 150.0,
    "status": "WASPADA"
  }'
```

### 3. Flash ESP32-C3 Firmware
Open `esp32_firmware/esp32_c3_floodping.ino` in Arduino IDE, adjust your WiFi SSID & Password and server IP, and flash to your ESP32-C3 board!
