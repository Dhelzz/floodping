"""
Server Backend Utama (main.py) - FloodPing-Py
Mengatur seluruh alur server IoT sistem peringatan dini banjir: menerima data sensor ESP32-C3
(komunikasi 2 arah), menyiarkan pembaruan real-time ke browser, autentikasi operator, dan Web Push.
Library utama: FastAPI, Uvicorn, Pydantic, asyncio, hashlib/hmac, sqlite3 (via database.py).
"""

# === BAGIAN 1: IMPORT LIBRARY & INISIALISASI APLIKASI ===
import asyncio
import hashlib
import hmac
import json
import logging
import math
import os
import secrets
import time
from datetime import datetime, timezone, timedelta
from contextlib import asynccontextmanager
from typing import Dict, Any, List, Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Header, HTTPException, Query, Request, BackgroundTasks, Depends
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

import config_manager
import database
import weather
import notifier
import simulator
from serial_reader import SerialWorker, list_serial_ports

# Konfigurasi format logging server agar aktivitas terbaca jelas di terminal/Railway
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(name)s] %(message)s"
)
logger = logging.getLogger("FloodPing.Main")

# Helper zona waktu WIB (UTC+7) untuk konsistensi waktu Indonesia di server Linux
WIB = timezone(timedelta(hours=7))

# Fungsi untuk mengambil objek datetime waktu WIB saat ini
def get_wib_now() -> datetime:
    """Mengembalikan objek datetime saat ini dalam zona waktu WIB (UTC+7)."""
    return datetime.now(WIB)

# Fungsi untuk mengambil string stempel waktu WIB saat ini
def get_wib_now_str() -> str:
    """Mengembalikan string timestamp WIB saat ini: YYYY-MM-DD HH:MM:SS."""
    return datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")

# Muat file konfigurasi dan inisialisasi tabel database SQLite saat aplikasi dimulai
app_config = config_manager.load_config()
database.init_db()


# === BAGIAN 2: MANAJEMEN KONEKSI WEBSOCKET & DATA OPERATOR ===
# Kelas pengelola daftar koneksi WebSocket browser yang aktif agar server bisa broadcast real-time
class ConnectionManager:
    # Konstruktor untuk menyiapkan list kosong penampung koneksi WebSocket
    def __init__(self):
        self.active_connections: List[WebSocket] = []

    # Fungsi untuk menerima koneksi WebSocket baru dari browser klien
    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)
        logger.info(f"[WS] Client connected. Active clients: {len(self.active_connections)}")

    # Fungsi untuk menghapus koneksi WebSocket saat klien menutup tab atau terputus
    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)
            logger.info(f"[WS] Client disconnected. Remaining: {len(self.active_connections)}")

    # Fungsi untuk mengirim pesan JSON ke seluruh browser yang sedang terhubung
    async def broadcast(self, message: Dict[str, Any]):
        dead_connections = []
        # Ulangi pengiriman ke setiap koneksi aktif; catat koneksi yang sudah putus
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except Exception:
                dead_connections.append(connection)
        # Bersihkan koneksi mati agar tidak membebani memori
        for dead in dead_connections:
            self.disconnect(dead)

ws_manager = ConnectionManager()

# Pelacak waktu terakhir data hardware diterima dan status terakhir tiap pos pantau
device_last_seen: Dict[str, float] = {}
device_last_status: Dict[str, str] = {
    pid: pdata.get("status", "AMAN") for pid, pdata in app_config.get("posts", {}).items()
}

# Instance worker komunikasi USB Serial cadangan
serial_worker: Optional[SerialWorker] = None

# Direktori akun operator resmi (password NIM disimpan dalam bentuk hash SHA-256)
OPERATORS: Dict[str, Dict[str, str]] = {
    "andra": {
        "username": "andra",
        "name": "Andra Hafidz Setiawan",
        "nim_hash": "cf389d5230d3ad5f3d7c1259b6435953e260489cea136697eae30d932446f693",
        "role": "Lead Operator",
        "avatar_initials": "AH"
    },
    "fadhel": {
        "username": "fadhel",
        "name": "Fadhel Muhammad Dzikri",
        "nim_hash": "b5028492ef92b16707b48e4200858692a779c9f46d48ca499b29b269b1d19d69",
        "role": "System Architect",
        "avatar_initials": "FM"
    },
    "nurul": {
        "username": "nurul",
        "name": "Nurul Hidayatunnisa Al Fath",
        "nim_hash": "1f95c53f5deb7f25348d22b3687ee11d87c11141d95048c1beb55c2dde3f35d2",
        "role": "Telemetry Analyst",
        "avatar_initials": "NH"
    },
    "sidik": {
        "username": "sidik",
        "name": "Sidik Sopikurohman",
        "nim_hash": "89203cc525eaaac17b13cc0bd715eaff7a2bc3c1a88751919356642921ddd19f",
        "role": "Field Engineer",
        "avatar_initials": "SS"
    },
    "rizal": {
        "username": "rizal",
        "name": "Muhammad Rizal Daffa Dhiyaulhak",
        "nim_hash": "89b980a98e4e8d2ed4d56b32d6b7a2303a2e75c60ecc2ad8e267aa0f0e3b2bfb",
        "role": "Network Specialist",
        "avatar_initials": "MR"
    },
    "hamzah": {
        "username": "hamzah",
        "name": "Muhammad Hamzah Muth'i",
        "nim_hash": "b8c2bb113f28c2a7563c622604deafd2a6deb27b44a9dec9a5425661c4a105d1",
        "role": "Hardware Engineer",
        "avatar_initials": "MH"
    }
}

# Penyimpanan sesi token login aktif, antrean kalibrasi D0, dan pembatas percobaan login
active_sessions: Dict[str, Dict[str, Any]] = {}
pending_calibrations: Dict[str, bool] = {}
login_rate_limits: Dict[str, Dict[str, Any]] = {}


# Fungsi untuk mengambil alamat IP asli klien dari header proxy Railway atau socket
def get_client_ip(request: Request) -> str:
    """Mengambil alamat IP klien asli dari header X-Forwarded-For atau koneksi langsung."""
    if not request:
        return "127.0.0.1"
    xff = request.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return request.client.host if request.client else "127.0.0.1"


# Fungsi untuk menyaring profil operator agar hash password tidak pernah bocor ke API
def sanitize_operator_profile(op: Dict[str, Any]) -> Dict[str, Any]:
    """Mengembalikan informasi profil operator tanpa menyertakan nim_hash."""
    return {k: v for k, v in op.items() if k != "nim_hash"}


# Dependency FastAPI untuk memverifikasi token Bearer operator pada endpoint yang dikunci
async def get_current_operator(authorization: Optional[str] = Header(None)) -> Dict[str, Any]:
    """Memvalidasi token autentikasi operator sebelum mengakses fitur sensitif."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=401,
            detail="401 Unauthorized: Fitur ini terkunci dan memerlukan login akun operator."
        )
    token = authorization.split("Bearer ", 1)[1].strip()
    session = active_sessions.get(token)
    if not session or session.get("expires_at", 0) < time.time():
        active_sessions.pop(token, None)
        raise HTTPException(
            status_code=401,
            detail="401 Unauthorized: Sesi operator telah kedaluwarsa atau tidak valid. Silakan login kembali."
        )
    op = OPERATORS.get(session["username"])
    if not op:
        raise HTTPException(status_code=401, detail="Akun operator tidak ditemukan.")
    return sanitize_operator_profile(op)


# === BAGIAN 3: PIPELINE PEMROSESAN TELEMETRI & LOOP SIMULASI ===
# Fungsi inti untuk menentukan status banjir, menyimpan data ke SQLite, dan menyiarkan ke dashboard
async def process_telemetry_payload(data: Dict[str, Any], source: str = "HTTP") -> Dict[str, Any]:
    """Pipeline pemrosesan data telemetri dari Hardware ESP32, Serial USB, maupun Simulator."""
    global app_config

    device_id = data.get("device_id", "POS-01")
    thresholds = app_config.get("thresholds", {})
    batas_waspada = thresholds.get("batas_waspada", 30.0)
    batas_bahaya = thresholds.get("batas_bahaya", 60.0)
    batas_siaga_hujan = thresholds.get("batas_siaga_hujan", 20.0)

    # Percabangan penentuan status banjir: prioritaskan override manual jika sedang aktif
    override = simulator.get_override_status(device_id)
    if override:
        status = override
    else:
        # Hitung status otomatis berdasarkan tinggi air (cm) dan intensitas hujan (%)
        tinggi_air = float(data.get("tinggi_air", 0.0))
        hujan_persen = float(data.get("hujan_persen", 0.0))

        if tinggi_air >= batas_bahaya:
            status = "BAHAYA"
        elif tinggi_air >= batas_waspada:
            status = "WASPADA"
        elif hujan_persen >= batas_siaga_hujan:
            status = "SIAGA"
        else:
            status = "AMAN"

    data["status"] = status
    data["source"] = source
    data["timestamp"] = get_wib_now_str()

    # Simpan catatan pembacaan telemetri ke tabel SQLite
    row_id = database.save_telemetry(data)
    data["id"] = row_id

    # Perbarui catatan waktu terakhir aktif dan deteksi perubahan status pos
    old_status = device_last_status.get(device_id, "AMAN")
    if source in ("ESP32_HTTP", "SERIAL", "HTTP"):
        device_last_seen[device_id] = time.time()
    device_last_status[device_id] = status

    # Ambil nama lengkap pos dan tipe node (hardware/dummy)
    posts = app_config.get("posts", {})
    st_info = posts.get(device_id, {})
    station_name = st_info.get("name", device_id)
    ptype = st_info.get("type", "hardware")

    # Jika status berubah, catat ke log alert, kirim Web Push, dan kabari dashboard via WebSocket
    if old_status != status:
        msg = f"Status {device_id} berubah dari {old_status} ke {status} (Tinggi air: {data.get('tinggi_air')} cm, Hujan: {data.get('hujan_persen')}%)"
        database.log_alert(device_id, old_status, status, msg)
        logger.warning(f"[TRANSITION] {msg}")

        # Picu notifikasi Web Push bertingkat (atau alarm berulang jika status BAHAYA)
        notifier.trigger_state_alert(
            device_id=device_id,
            station_name=station_name,
            old_status=old_status,
            new_status=status,
            tinggi_air=float(data.get("tinggi_air", 0.0)),
            hujan_persen=float(data.get("hujan_persen", 0.0)),
            vapid_config=app_config.get("vapid", {})
        )

        # Siarkan event transisi status melalui WebSocket agar browser membunyikan alarm/ping
        await ws_manager.broadcast({
            "type": "STATUS_TRANSITION",
            "device_id": device_id,
            "station_name": station_name,
            "old_status": old_status,
            "new_status": status,
            "tinggi_air": data.get("tinggi_air"),
            "message": msg,
            "is_alarm_active": notifier.is_any_alarm_active()
        })

    # Siarkan pembaruan angka telemetri real-time ke seluruh dashboard yang terbuka
    is_node_online = True if ptype == "dummy" else ((time.time() - device_last_seen.get(device_id, 0) < 15.0) if device_last_seen.get(device_id, 0) > 0 else False)
    await ws_manager.broadcast({
        "type": "TELEMETRY_UPDATE",
        "device_id": device_id,
        "data": data,
        "is_online": is_node_online,
        "is_alarm_active": notifier.is_any_alarm_active()
    })

    return data


# Task latar belakang untuk menghasilkan data pos dummy & mendeteksi pos hardware yang putus (>15 detik)
async def dummy_simulation_task():
    """Loop latar belakang yang memperbarui data pos simulasi dan memantau timeout hardware tiap 3 detik."""
    logger.info("[Simulator] Started background telemetry simulation loop (3s interval).")
    while True:
        try:
            thresholds = app_config.get("thresholds", {})
            posts = app_config.get("posts", {})
            now = time.time()

            # Periksa setiap pos terdaftar secara bergantian menggunakan snapshot list(posts.items())
            for pid, pdata in list(posts.items()):
                ptype = pdata.get("type", "hardware")
                override = simulator.get_override_status(pid)

                # Jalankan generator data jika pos bertipe dummy atau sedang di-override manual
                if ptype == "dummy" or override:
                    d0 = float(pdata.get("d0", 150.0))
                    default_status = pdata.get("status", "AMAN")
                    dummy_cfg = pdata.get("dummy_config")

                    sim_data = simulator.generate_station_data(
                        device_id=pid,
                        default_status=default_status,
                        d0=d0,
                        thresholds=thresholds,
                        dummy_config=dummy_cfg
                    )
                    source = "SIMULATOR_OVERRIDE" if (ptype != "dummy" and override) else "SIMULATOR"
                    await process_telemetry_payload(sim_data, source=source)
                elif ptype == "hardware" and not override:
                    # Cek apakah perangkat keras ESP32 tidak mengirim data selama lebih dari 15 detik
                    last_seen = device_last_seen.get(pid, 0)
                    is_online = (now - last_seen < 15.0) if last_seen > 0 else False
                    if not is_online and device_last_status.get(pid) != "OFFLINE":
                        device_last_status[pid] = "OFFLINE"
                        offline_data = {
                            "device_id": pid,
                            "tinggi_air": 0.0,
                            "hujan_persen": 0.0,
                            "hujan_valid": False,
                            "suhu": 0.0,
                            "kelembapan": 0.0,
                            "status": "OFFLINE",
                            "timestamp": None,
                            "source": "OFFLINE"
                        }
                        await ws_manager.broadcast({
                            "type": "TELEMETRY_UPDATE",
                            "device_id": pid,
                            "data": offline_data,
                            "is_online": False,
                            "is_alarm_active": notifier.is_any_alarm_active()
                        })

        except asyncio.CancelledError:
            logger.info("[Simulator] Background simulation task stopped.")
            break
        except Exception as e:
            logger.error(f"[Simulator] Error in simulation loop: {e}")

        await asyncio.sleep(3.0)


# === BAGIAN 4: LIFESPAN & KONFIGURASI FASTAPI ===
# Fungsi lifespan untuk menjalankan task background saat server nyala dan membersihkannya saat mati
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Fase Startup: jalankan loop simulator dan worker USB Serial jika diaktifkan
    logger.info("[App] FloodPing-Py starting up...")
    sim_task = asyncio.create_task(dummy_simulation_task())

    serial_cfg = app_config.get("serial", {})
    global serial_worker
    if serial_cfg.get("enabled", False):
        serial_worker = SerialWorker(
            port=serial_cfg.get("port", "COM3"),
            baudrate=serial_cfg.get("baudrate", 115200),
            on_data=process_telemetry_payload
        )
        serial_worker.start()

    yield

    # Fase Shutdown: hentikan simulator, serial worker, dan alarm aktif dengan aman
    logger.info("[App] FloodPing-Py shutting down...")
    sim_task.cancel()
    if serial_worker:
        serial_worker.stop()
    notifier.stop_alarm_for_device(None)


# Inisialisasi instance aplikasi FastAPI utama beserta folder static dan template HTML
app = FastAPI(
    title="FloodPing-Py",
    description="100% Self-Hosted IoT Flood Early-Warning Telemetry & Alerting System",
    version="1.0.0",
    lifespan=lifespan
)

app.mount("/static", StaticFiles(directory="static"), name="static")
templates = Jinja2Templates(directory="templates")


# === BAGIAN 5: MODEL DATA (PYDANTIC CLASS) ===
# Model validasi input login operator
class LoginInput(BaseModel):
    username: str
    password: str


# Model validasi payload JSON telemetri yang dikirim oleh ESP32-C3
class TelemetryInput(BaseModel):
    device_id: str = "POS-01"
    suhu: Optional[float] = None
    kelembapan: Optional[float] = None
    hujan_persen: Optional[float] = None
    hujan_valid: Optional[bool] = True
    tinggi_air: Optional[float] = None
    d0: Optional[float] = 150.0
    status: Optional[str] = None


# Model validasi input tombol simulator status banjir
class SimulateInput(BaseModel):
    device_id: str
    status: Optional[str] = None  # AMAN, SIAGA, WASPADA, BAHAYA, atau AUTO


# Model validasi objek subscription Web Push dari browser
class SubscribeInput(BaseModel):
    endpoint: str
    keys: Dict[str, str]


# Model validasi payload untuk mematikan/acknowledge alarm darurat
class AlarmAckInput(BaseModel):
    device_id: Optional[str] = None


# Model validasi perubahan ambang batas (threshold) sensor banjir
class ThresholdsInput(BaseModel):
    batas_siaga_hujan: Optional[float] = None
    batas_waspada: Optional[float] = None
    batas_bahaya: Optional[float] = None
    sensor_height_d0: Optional[float] = None


# Model validasi penambahan pos pemantauan baru
class PostCreateInput(BaseModel):
    device_id: str
    name: str
    lat: float
    lon: float
    d0: float = 150.0
    type: str = "dummy"  # "hardware" atau "dummy"
    status: Optional[str] = "AMAN"
    dummy_config: Optional[Dict[str, Any]] = None


# Model validasi pembaruan konfigurasi pos yang sudah ada
class PostUpdateInput(BaseModel):
    name: Optional[str] = None
    lat: Optional[float] = None
    lon: Optional[float] = None
    d0: Optional[float] = None
    type: Optional[str] = None  # "hardware" atau "dummy"
    status: Optional[str] = None
    dummy_config: Optional[Dict[str, Any]] = None


# === BAGIAN 6: ROUTE HALAMAN WEB & SERVICE WORKER ===
# Endpoint untuk menyajikan file Service Worker PWA pada scope root "/"
@app.get("/sw.js")
async def get_service_worker():
    """Menyajikan file Service Worker dari root dengan header Service-Worker-Allowed."""
    return FileResponse(
        "static/sw.js",
        media_type="application/javascript",
        headers={"Service-Worker-Allowed": "/"}
    )


# Endpoint halaman utama Dashboard Web FloodPing-Py
@app.get("/", response_class=HTMLResponse)
async def index_page(request: Request):
    """Menampilkan halaman web utama (Single-Page PWA Dashboard)."""
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "app_name": app_config.get("app_name", "FloodPing-Py"),
            "api_key": app_config.get("api_key", ""),
            "vapid_public_key": app_config.get("vapid", {}).get("public_key", "")
        }
    )


# === BAGIAN 7: ENDPOINT AUTENTIKASI OPERATOR ===
# Endpoint login operator dengan verifikasi hash SHA-256 dan proteksi anti brute-force
@app.post("/api/v1/auth/login")
async def operator_login(payload: LoginInput, request: Request):
    """
    Mengautentikasi akun operator dengan perbandingan hash SHA-256 constant-time
    serta menerapkan pembatasan percobaan gagal (rate limiter progresif).
    """
    clean_user = payload.username.strip().lower()
    clean_pass = payload.password.strip()
    client_ip = get_client_ip(request)
    now = time.time()

    rate_key = f"{client_ip}:{clean_user}"
    attempt = login_rate_limits.setdefault(rate_key, {"failed_count": 0, "locked_until": 0.0})

    # Cek apakah IP + username ini masih berada dalam masa penguncian sementara
    if now < attempt.get("locked_until", 0.0):
        retry_after = max(1, int(math.ceil(attempt["locked_until"] - now)))
        return JSONResponse(
            status_code=429,
            content={
                "ok": False,
                "detail": f"Terlalu banyak percobaan gagal. Akun/IP terkunci sementara. Coba lagi dalam {retry_after} detik.",
                "retry_after": retry_after
            },
            headers={"Retry-After": str(retry_after)}
        )

    # Hitung hash SHA-256 dari input NIM dan cocokkan secara aman (constant-time)
    op = OPERATORS.get(clean_user)
    cand_hash = hashlib.sha256(clean_pass.encode("utf-8")).hexdigest()
    is_valid = bool(op and hmac.compare_digest(cand_hash, op.get("nim_hash", "")))

    if not is_valid:
        attempt["failed_count"] += 1
        failed_count = attempt["failed_count"]

        # Jika salah >= 5 kali, aktifkan hukuman kunci sementara bertingkat (60s -> 300s -> 900s -> 3600s)
        if failed_count >= 5:
            if failed_count == 5:
                lockout = 60
            elif failed_count == 6:
                lockout = 300
            elif failed_count == 7:
                lockout = 900
            else:
                lockout = 3600

            attempt["locked_until"] = now + lockout
            op_name = op.get("name", "Unknown") if op else "Unknown"
            database.save_audit_log(
                username=clean_user,
                name=op_name,
                action="LOGIN_LOCKOUT_429",
                detail=f"Terkunci {lockout} detik setelah {failed_count} kali salah.",
                ip=client_ip
            )
            logger.warning(f"[Security] Rate limit triggered for {rate_key}. Locked for {lockout}s.")
            return JSONResponse(
                status_code=429,
                content={
                    "ok": False,
                    "detail": f"Terlalu banyak percobaan gagal ({failed_count}x). Akun/IP terkunci sementara.",
                    "retry_after": lockout
                },
                headers={"Retry-After": str(lockout)}
            )
        else:
            sisa = 5 - failed_count
            op_name = op.get("name", "Unknown") if op else "Unknown"
            database.save_audit_log(
                username=clean_user,
                name=op_name,
                action="LOGIN_FAILED",
                detail=f"Percobaan gagal ke-{failed_count}. Sisa kesempatan: {sisa}",
                ip=client_ip
            )
            raise HTTPException(
                status_code=401,
                detail=f"Autentikasi gagal: Username atau NIM tidak cocok. Sisa kesempatan: {sisa}."
            )

    # Jika login berhasil, reset counter gagal dan buat token sesi baru berlaku 7 hari
    login_rate_limits.pop(rate_key, None)

    token = f"fp_token_{secrets.token_hex(20)}"
    active_sessions[token] = {
        "username": clean_user,
        "logged_in_at": now,
        "expires_at": now + (7 * 86400)
    }
    database.save_audit_log(
        username=clean_user,
        name=op["name"],
        action="LOGIN_SUCCESS",
        detail="Login operator berhasil.",
        ip=client_ip
    )
    logger.info(f"[Auth] Operator {op['name']} ({clean_user}) successfully logged in from {client_ip}.")
    return {
        "ok": True,
        "message": f"Selamat datang, {op['name']}!",
        "token": token,
        "user": sanitize_operator_profile(op)
    }


# Endpoint logout operator untuk menghapus token sesi aktif di memori server
@app.post("/api/v1/auth/logout")
async def operator_logout(authorization: Optional[str] = Header(None), request: Request = None):
    """Mengakhiri sesi login operator saat ini."""
    if authorization and authorization.startswith("Bearer "):
        token = authorization.split("Bearer ", 1)[1].strip()
        sess = active_sessions.pop(token, None)
        if sess:
            op = OPERATORS.get(sess.get("username", ""))
            if op:
                database.save_audit_log(
                    username=op["username"],
                    name=op["name"],
                    action="LOGOUT",
                    detail="Operator logout dari sesi.",
                    ip=get_client_ip(request) if request else ""
                )
    return {"ok": True, "message": "Berhasil logout."}


# Endpoint untuk mengecek apakah token operator yang tersimpan di browser masih berlaku
@app.get("/api/v1/auth/me")
async def operator_me(authorization: Optional[str] = Header(None)):
    """Memeriksa status sesi login operator yang sedang aktif."""
    if not authorization or not authorization.startswith("Bearer "):
        return {"ok": False, "authenticated": False, "user": None}
    token = authorization.split("Bearer ", 1)[1].strip()
    session = active_sessions.get(token)
    if not session or session.get("expires_at", 0) < time.time():
        active_sessions.pop(token, None)
        return {"ok": False, "authenticated": False, "user": None}
    op = OPERATORS.get(session["username"])
    if not op:
        return {"ok": False, "authenticated": False, "user": None}
    return {
        "ok": True,
        "authenticated": True,
        "user": sanitize_operator_profile(op)
    }


# === BAGIAN 8: ENDPOINT TELEMETRI ESP32 (KOMUNIKASI 2 ARAH) ===
# Endpoint penerima data sensor real-time dari mikrokontroler ESP32-C3 via HTTP POST
@app.post("/api/v1/telemetry")
async def receive_telemetry(payload: TelemetryInput, x_api_key: Optional[str] = Header(None)):
    """
    Menerima data telemetri langsung dari perangkat keras ESP32-C3.
    Dilindungi header X-API-Key dan mengembalikan balasan JSON 2 arah (ambang batas, cuaca, dan perintah kalibrasi).
    """
    # Validasi kecocokan X-API-Key agar hanya perangkat ESP32 resmi yang diizinkan mengirim data
    expected_key = app_config.get("api_key", "")
    if not x_api_key or x_api_key != expected_key:
        raise HTTPException(
            status_code=401,
            detail="401 Unauthorized: Invalid or missing X-API-Key header."
        )

    dev_id = payload.device_id.strip().upper()
    should_calib = pending_calibrations.pop(dev_id, False)

    # Teruskan data sensor ke pipeline pemrosesan utama (simpan DB + broadcast WebSocket)
    processed = await process_telemetry_payload(payload.model_dump(), source="ESP32_HTTP")

    # Jika ESP32 mengirim nilai kalibrasi d0 baru yang berbeda, simpan otomatis ke config.json
    if payload.d0 is not None and payload.d0 > 0:
        posts = app_config.setdefault("posts", {})
        if dev_id in posts and abs(posts[dev_id].get("d0", 150.0) - payload.d0) > 0.05:
            posts[dev_id]["d0"] = round(payload.d0, 1)
            config_manager.save_config(app_config)
            logger.info(f"[Calibration] Updated post {dev_id} d0 to {payload.d0} cm from hardware")

    # Ambil info cuaca Open-Meteo terbaru dan ambang batas untuk dikirim balik ke ESP32
    live_w = await weather.get_live_weather()
    thresholds = app_config.get("thresholds", {})

    # Komunikasi 2 arah: kirim balasan JSON ke ESP32 berisi cuaca, ambang batas, status tercatat, & flag kalibrasi d0
    return {
        "ok": True,
        "cuaca_api": live_w.get("condition", "Cerah Berawan"),
        "batas_waspada": thresholds.get("batas_waspada", 30.0),
        "batas_bahaya": thresholds.get("batas_bahaya", 60.0),
        "device_id": processed.get("device_id"),
        "status_recorded": processed.get("status"),
        "calibrate_d0": should_calib
    }


# === BAGIAN 9: ENDPOINT DASHBOARD, SIMULATOR, ALARM & KONFIGURASI ===
# Endpoint untuk mengambil data cuaca Pamulang terkini dan prakiraan 24 jam dari Open-Meteo
@app.get("/api/v1/weather")
async def get_weather():
    """Mengambil data cuaca live wilayah Pamulang dari Open-Meteo API (cache 10 menit)."""
    return await weather.get_live_weather()


# Endpoint simulator demo untuk memaksa status pos tertentu (AMAN/SIAGA/WASPADA/BAHAYA/AUTO)
@app.post("/api/v1/simulate")
async def simulate_status(payload: SimulateInput, request: Request, operator: Dict = Depends(get_current_operator)):
    """
    Simulator Demo: Memaksa status pos (POS-01, POS-02, POS-03) menjadi AMAN, SIAGA, WASPADA, atau BAHAYA,
    atau kirim 'AUTO' untuk mengembalikan ke simulasi realistis normal (wajib login operator).
    """
    try:
        # Terapkan status override di modul simulator
        res = simulator.set_manual_override(payload.device_id, payload.status)
        logger.info(f"[Simulator] Override applied: {res}")

        # Catat aksi simulasi ke tabel audit log
        database.save_audit_log(
            username=operator["username"],
            name=operator["name"],
            action="SIMULASI",
            detail=f"Pos {payload.device_id} diatur ke kondisi {payload.status or 'AUTO'}",
            ip=get_client_ip(request)
        )

        # Langsung buat pembacaan baru dan siarkan hasilnya ke dashboard
        thresholds = app_config.get("thresholds", {})
        post_info = app_config.get("posts", {}).get(payload.device_id, {})
        d0 = post_info.get("d0", 150.0)
        default_status = post_info.get("status", "AMAN")

        sim_data = simulator.generate_station_data(
            device_id=payload.device_id,
            default_status=default_status,
            d0=d0,
            thresholds=thresholds,
            dummy_config=post_info.get("dummy_config")
        )
        await process_telemetry_payload(sim_data, source="SIMULATOR_OVERRIDE")
        await ws_manager.broadcast({
            "type": "OVERRIDE_UPDATE",
            "device_id": payload.device_id,
            "status": payload.status if payload.status != "AUTO" else None
        })

        return {
            "ok": True,
            "message": f"Post {payload.device_id} state set to {payload.status or 'AUTO'}",
            "result": res,
            "data": sim_data
        }
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# Endpoint untuk mengambil VAPID public key agar browser bisa mendaftar Web Push
@app.get("/api/v1/vapid-public-key")
async def get_vapid_key():
    """Mengembalikan VAPID Public Key untuk langganan notifikasi Web Push browser."""
    vapid_key = app_config.get("vapid", {}).get("public_key", "")
    return {"public_key": vapid_key}


# Endpoint untuk menyimpan langganan Web Push browser ke database SQLite
@app.post("/api/v1/subscribe")
async def subscribe_push(sub: SubscribeInput):
    """Menyimpan data Web Push Subscription browser ke database SQLite."""
    saved = database.save_push_subscription(sub.model_dump())
    # Tolak jika payload langganan gagal disimpan
    if not saved:
        raise HTTPException(status_code=400, detail="Invalid push subscription payload")
    logger.info(f"[Push] Registered browser subscription: {sub.endpoint[:40]}...")
    return {"ok": True, "message": "Subscription registered successfully"}


# Endpoint untuk mematikan alarm berulang dan menandai peringatan sudah dibaca
@app.post("/api/v1/alarm/acknowledge")
async def acknowledge_alarm(payload: Optional[AlarmAckInput] = None):
    """Menghentikan loop burst alarm aktif dan menandai peringatan sebagai diakui di DB."""
    device_id = payload.device_id if payload else None
    count = notifier.stop_alarm_for_device(device_id)

    # Siarkan penghentian alarm ke seluruh WebSocket yang sedang terbuka
    await ws_manager.broadcast({
        "type": "ALARM_ACKNOWLEDGED",
        "device_id": device_id,
        "is_alarm_active": False,
        "message": "Alarm dimatikan oleh pengguna."
    })

    return {
        "ok": True,
        "message": "Alarm silenced and acknowledged successfully",
        "affected_count": count
    }


# Endpoint untuk mengirim notifikasi uji coba ke semua perangkat yang berlangganan Web Push
@app.post("/api/v1/test-push")
async def test_push(request: Request, operator: Dict = Depends(get_current_operator)):
    """Mengirim notifikasi uji coba untuk memastikan Web Push berfungsi (wajib login operator)."""
    vapid_cfg = app_config.get("vapid", {})
    payload = {
        "title": "🔔 Uji Coba Notifikasi FloodPing-Py",
        "body": "Sistem Web Push PWA berfungsi normal. Siap menerima peringatan siaga & bahaya!",
        "tag": "floodping-test",
        "renotify": True,
        "urgency": "high",
        "vibrate": [100, 50, 100],
        "data": {
            "action_url": "/"
        }
    }

    subs = database.get_all_push_subscriptions()
    total_subs = len(subs)

    # Cek apakah sudah ada minimal 1 perangkat yang terdaftar Web Push
    if total_subs == 0:
        return {
            "ok": False,
            "sent_count": 0,
            "total_subs": 0,
            "detail": "Belum ada perangkat terdaftar. Klik ikon lonceng untuk mengaktifkan notifikasi dulu."
        }

    sent_count = await notifier.broadcast_push_notification(payload, vapid_cfg)
    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="TEST_PUSH",
        detail=f"Uji push dikirim ke {sent_count}/{total_subs} perangkat",
        ip=get_client_ip(request)
    )

    # Jika tidak ada satu pun push yang berhasil terkirim, tampilkan pesan error terakhir
    if sent_count == 0 and total_subs > 0:
        last_err = notifier.get_last_push_error() or "Endpoint push browser menolak permintaan."
        return {
            "ok": False,
            "sent_count": 0,
            "total_subs": total_subs,
            "detail": f"Gagal mengirim ke {total_subs} perangkat terdaftar: {last_err}"
        }

    return {
        "ok": True,
        "sent_count": sent_count,
        "total_subs": total_subs,
        "message": f"Uji notifikasi berhasil dikirim ke {sent_count} dari {total_subs} perangkat terdaftar."
    }


# Endpoint untuk mengambil daftar seluruh pos beserta data telemetri dan status online terbaru
@app.get("/api/v1/posts")
async def get_posts():
    """Mengambil semua pos pemantauan beserta telemetri terbaru, konfigurasi, dan status koneksi."""
    latest_all = database.get_latest_telemetry_all_posts()
    overrides = simulator.get_all_overrides()
    now = time.time()

    posts = app_config.get("posts", {})
    response = []
    # Ulangi setiap pos yang terdaftar di config untuk membangun daftar status lengkap
    for pid, pdata in posts.items():
        latest = latest_all.get(pid, {})
        last_seen = device_last_seen.get(pid, 0)
        ptype = pdata.get("type", "hardware")
        override = overrides.get(pid)

        # Penentuan status koneksi nyata:
        # Pos dianggap ONLINE jika bertipe dummy, atau menerima data hardware nyata dalam 15 detik terakhir.
        # Node hardware tidak pernah dianggap is_online=True hanya karena sedang memakai override simulasi.
        if ptype == "dummy":
            is_online = True
        else:
            is_online = (now - last_seen < 15.0) if last_seen > 0 else False

        # Jika hardware terputus dan TIDAK ada override: nolkan semua angka telemetri & tandai OFFLINE.
        # Jika override simulasi aktif: pertahankan angka simulasi untuk uji coba dengan is_online=False.
        if not is_online and not override:
            latest = {
                "device_id": pid,
                "tinggi_air": 0.0,
                "hujan_persen": 0.0,
                "hujan_valid": False,
                "suhu": 0.0,
                "kelembapan": 0.0,
                "status": "OFFLINE",
                "timestamp": None,
                "source": "OFFLINE"
            }
            status_val = "OFFLINE"
        else:
            status_val = latest.get("status", pdata.get("status", "AMAN"))

        response.append({
            "device_id": pid,
            "name": pdata.get("name"),
            "type": ptype,
            "lat": pdata.get("lat"),
            "lon": pdata.get("lon"),
            "d0": pdata.get("d0", 150.0),
            "status": status_val,
            "is_online": is_online,
            "last_seen_seconds_ago": int(now - last_seen) if last_seen > 0 else None,
            "override": override,
            "dummy_config": pdata.get("dummy_config", {
                "tinggi_air": 15.0,
                "hujan_persen": 5.0,
                "suhu": 28.0,
                "kelembapan": 70.0,
                "auto_fluctuate": True
            }),
            "telemetry": latest
        })
    return response


# Endpoint untuk menambahkan pos pemantauan baru (wajib login operator)
@app.post("/api/v1/posts")
async def create_post(payload: PostCreateInput, request: Request, operator: Dict = Depends(get_current_operator)):
    """Membuat pos pemantauan baru lengkap dengan ID, nama, koordinat, d0, dan mode (terproteksi)."""
    clean_id = payload.device_id.strip().upper()
    # Validasi ID perangkat tidak boleh kosong atau duplikat
    if not clean_id:
        raise HTTPException(status_code=400, detail="Device ID tidak boleh kosong.")

    posts = app_config.setdefault("posts", {})
    if clean_id in posts:
        raise HTTPException(status_code=400, detail=f"Pos dengan ID '{clean_id}' sudah terdaftar.")

    post_type = payload.type.lower() if payload.type else "dummy"
    if post_type not in ("hardware", "dummy"):
        raise HTTPException(status_code=400, detail="Mode harus 'hardware' atau 'dummy'.")

    dummy_cfg = payload.dummy_config or {
        "tinggi_air": 15.0,
        "hujan_persen": 5.0,
        "suhu": 28.0,
        "kelembapan": 70.0,
        "auto_fluctuate": True
    }

    new_post = {
        "name": payload.name,
        "type": post_type,
        "lat": payload.lat,
        "lon": payload.lon,
        "d0": payload.d0,
        "status": payload.status or "AMAN",
        "dummy_config": dummy_cfg
    }

    posts[clean_id] = new_post
    config_manager.save_config(app_config)

    device_last_status[clean_id] = new_post["status"]
    # Inisialisasi state simulator jika pos baru bertipe dummy
    if post_type == "dummy":
        simulator.reset_post_state(clean_id, dummy_cfg)

    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="TAMBAH_POS",
        detail=f"Pos {clean_id} ({payload.name}) mode {post_type}",
        ip=get_client_ip(request)
    )

    # Siarkan daftar pos terbaru ke seluruh client WebSocket
    await ws_manager.broadcast({
        "type": "POSTS_UPDATED",
        "posts": posts
    })

    return {
        "ok": True,
        "message": f"Pos {clean_id} berhasil ditambahkan oleh {operator['name']}.",
        "post": {"device_id": clean_id, **new_post}
    }


# Endpoint untuk memperbarui pengaturan, koordinat, D0, atau konfigurasi dummy pos tertentu
@app.put("/api/v1/posts/{device_id}")
async def update_post(device_id: str, payload: PostUpdateInput, request: Request, operator: Dict = Depends(get_current_operator)):
    """Memperbarui konfigurasi, mode, dan parameter dummy untuk pos yang sudah ada (terproteksi)."""
    clean_id = device_id.strip().upper()
    posts = app_config.setdefault("posts", {})
    if clean_id not in posts:
        raise HTTPException(status_code=404, detail=f"Pos '{clean_id}' tidak ditemukan.")

    post = posts[clean_id]
    # Perbarui field pos hanya jika nilainya dikirim dalam payload request
    if payload.name is not None:
        post["name"] = payload.name
    if payload.lat is not None:
        post["lat"] = payload.lat
    if payload.lon is not None:
        post["lon"] = payload.lon
    if payload.d0 is not None:
        post["d0"] = payload.d0
    if payload.status is not None:
        post["status"] = payload.status
    if payload.type is not None:
        clean_type = payload.type.lower()
        if clean_type in ("hardware", "dummy"):
            post["type"] = clean_type

    # Jika ada perubahan konfigurasi dummy, terapkan dan reset state simulator pos
    if payload.dummy_config is not None:
        current_cfg = post.get("dummy_config", {
            "tinggi_air": 15.0,
            "hujan_persen": 5.0,
            "suhu": 28.0,
            "kelembapan": 70.0,
            "auto_fluctuate": True
        })
        current_cfg.update(payload.dummy_config)
        post["dummy_config"] = current_cfg
        simulator.reset_post_state(clean_id, current_cfg)

    config_manager.save_config(app_config)

    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="UPDATE_POS",
        detail=f"Pos {clean_id} diperbarui",
        ip=get_client_ip(request)
    )

    # Siarkan pembaruan daftar pos ke semua dashboard
    await ws_manager.broadcast({
        "type": "POSTS_UPDATED",
        "posts": posts
    })

    return {
        "ok": True,
        "message": f"Pos {clean_id} berhasil diperbarui oleh {operator['name']}.",
        "post": {"device_id": clean_id, **post}
    }


# Endpoint untuk menghapus pos pemantauan (minimal harus menyisakan 1 pos aktif)
@app.delete("/api/v1/posts/{device_id}")
async def delete_post(device_id: str, request: Request, operator: Dict = Depends(get_current_operator)):
    """Menghapus pos pemantauan dari konfigurasi sistem (terproteksi)."""
    clean_id = device_id.strip().upper()
    posts = app_config.setdefault("posts", {})
    if clean_id not in posts:
        raise HTTPException(status_code=404, detail=f"Pos '{clean_id}' tidak ditemukan.")

    # Cegah penghapusan jika tersisa hanya 1 pos
    if len(posts) <= 1:
        raise HTTPException(status_code=400, detail="Minimal harus ada 1 pos pemantauan aktif.")

    del posts[clean_id]
    config_manager.save_config(app_config)

    # Bersihkan state simulator, cache status, dan alarm untuk pos yang dihapus
    simulator.remove_post_state(clean_id)
    device_last_seen.pop(clean_id, None)
    device_last_status.pop(clean_id, None)
    notifier.stop_alarm_for_device(clean_id)

    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="HAPUS_POS",
        detail=f"Pos {clean_id} dihapus",
        ip=get_client_ip(request)
    )

    # Siarkan daftar pos terbaru ke dashboard
    await ws_manager.broadcast({
        "type": "POSTS_UPDATED",
        "posts": posts
    })

    return {
        "ok": True,
        "message": f"Pos {clean_id} berhasil dihapus oleh {operator['name']}."
    }


# Endpoint untuk menjadwalkan kalibrasi titik nol (D0) sensor ultrasonik di hardware ESP32
@app.post("/api/v1/posts/{device_id}/calibrate")
async def trigger_post_calibration(device_id: str, request: Request, operator: Dict = Depends(get_current_operator)):
    """Menjadwalkan kalibrasi titik nol D0 pada pos hardware saat payload telemetri berikutnya tiba (terproteksi)."""
    clean_id = device_id.strip().upper()
    posts = app_config.get("posts", {})
    if clean_id not in posts:
        raise HTTPException(status_code=404, detail=f"Pos '{clean_id}' tidak ditemukan.")

    # Tandai pos ini agar dikalibrasi ketika payload ESP32 berikutnya masuk
    pending_calibrations[clean_id] = True
    logger.info(f"[Calibration] Operator {operator['name']} scheduled D0 calibration for {clean_id}")
    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="KALIBRASI_D0",
        detail=f"Jadwal kalibrasi D0 pos {clean_id}",
        ip=get_client_ip(request)
    )
    return {
        "ok": True,
        "device_id": clean_id,
        "message": f"Perintah kalibrasi D0 dijadwalkan untuk {clean_id}. Sensor akan membaca jarak saat payload berikutnya dikirim."
    }


# Endpoint untuk mengambil data riwayat telemetri untuk grafik Chart.js
@app.get("/api/v1/telemetry/history")
async def get_history(device_id: str = "POS-01", limit: int = 50):
    """Mengambil riwayat telemetri untuk grafik Chart.js dan inspeksi data."""
    return database.get_telemetry_history(device_id, limit=limit)


# Endpoint untuk mengambil tabel log telemetri dengan filter opsional pos dan status
@app.get("/api/v1/logs")
async def get_logs(limit: int = 100, device_id: Optional[str] = None, status: Optional[str] = None):
    """Mengambil daftar catatan log telemetri dengan filter pos atau status opsional."""
    return database.get_recent_logs(limit=limit, device_id=device_id, status=status)


# Endpoint untuk mengunduh seluruh riwayat log telemetri dalam format file CSV
@app.get("/api/v1/logs/export")
async def export_logs_csv():
    """Mengunduh riwayat telemetri sebagai file CSV standar."""
    csv_content = database.get_telemetry_csv()
    return Response(
        content=csv_content,
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="floodping_telemetry.csv"',
            "Cache-Control": "no-cache"
        }
    )


# Endpoint untuk mengambil catatan audit log aktivitas operator (wajib login)
@app.get("/api/v1/audit-logs")
async def get_audit_logs(limit: int = 50, operator: Dict = Depends(get_current_operator)):
    """Mengambil catatan jejak audit aktivitas operator (terproteksi)."""
    return database.get_recent_audit_logs(limit=limit)


# Endpoint untuk mengambil riwayat peringatan perubahan status dan status alarm aktif
@app.get("/api/v1/alerts")
async def get_alerts(limit: int = 50):
    """Mengambil log transisi peringatan bahaya dan status alarm yang sedang aktif."""
    logs = database.get_alert_logs(limit=limit)
    return {
        "is_alarm_active": notifier.is_any_alarm_active(),
        "alerts": logs
    }


# Endpoint untuk mengambil seluruh konfigurasi sistem bagi operator yang sudah login
@app.get("/api/v1/config")
async def get_settings(operator: Dict = Depends(get_current_operator)):
    """Mengambil ambang batas dan konfigurasi sistem (terproteksi: wajib login operator)."""
    return {
        "api_key": app_config.get("api_key"),
        "thresholds": app_config.get("thresholds"),
        "location": app_config.get("location"),
        "serial": app_config.get("serial"),
        "vapid_public_key": app_config.get("vapid", {}).get("public_key"),
        "operator": operator
    }


# Endpoint untuk memperbarui ambang batas banjir (Siaga Hujan, Waspada, Bahaya, dan D0)
@app.post("/api/v1/config/thresholds")
async def update_thresholds(th: ThresholdsInput, request: Request, operator: Dict = Depends(get_current_operator)):
    """Memperbarui ambang batas tinggi air dan intensitas hujan (terproteksi)."""
    current = app_config.get("thresholds", {})
    # Perbarui nilai ambang batas yang dikirim dari form pengaturan
    if th.batas_siaga_hujan is not None:
        current["batas_siaga_hujan"] = th.batas_siaga_hujan
    if th.batas_waspada is not None:
        current["batas_waspada"] = th.batas_waspada
    if th.batas_bahaya is not None:
        current["batas_bahaya"] = th.batas_bahaya
    if th.sensor_height_d0 is not None:
        current["sensor_height_d0"] = th.sensor_height_d0

    app_config["thresholds"] = current
    config_manager.save_config(app_config)

    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="UBAH_AMBANG_BATAS",
        detail=f"Waspada: {current.get('batas_waspada')}cm, Bahaya: {current.get('batas_bahaya')}cm, D0: {current.get('sensor_height_d0')}cm",
        ip=get_client_ip(request)
    )

    # Siarkan pembaruan ambang batas ke UI dashboard
    await ws_manager.broadcast({
        "type": "CONFIG_UPDATE",
        "thresholds": current
    })

    return {"ok": True, "thresholds": current}


# Endpoint untuk membuat ulang API Key rahasia bagi perangkat ESP32
@app.post("/api/v1/config/regenerate-key")
async def regenerate_api_key(request: Request, operator: Dict = Depends(get_current_operator)):
    """Membuat ulang Secret API Key acak untuk autentikasi ESP32 (terproteksi)."""
    new_key = f"FLOODPING-KEY-{secrets.token_hex(16).upper()}"
    app_config["api_key"] = new_key
    config_manager.save_config(app_config)
    logger.info(f"[Config] Operator {operator['name']} regenerated API Key: {new_key}")
    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="REGENERATE_API_KEY",
        detail="Secret API Key diperbarui",
        ip=get_client_ip(request)
    )
    return {"ok": True, "api_key": new_key}


# Endpoint untuk melihat daftar port COM serial USB yang tersedia di komputer server
@app.get("/api/v1/serial/ports")
async def get_serial_ports(operator: Dict = Depends(get_current_operator)):
    """Menampilkan daftar port COM serial yang tersedia (terproteksi)."""
    return list_serial_ports()


# Endpoint untuk menghubungkan worker pembaca serial USB ke port COM tertentu
@app.post("/api/v1/serial/connect")
async def connect_serial(request: Request, port: str = Query(...), baudrate: int = 115200, operator: Dict = Depends(get_current_operator)):
    """Menghubungkan USB serial worker ke port COM yang dipilih (terproteksi)."""
    global serial_worker
    # Hentikan worker serial sebelumnya jika sedang aktif
    if serial_worker:
        serial_worker.stop()

    serial_worker = SerialWorker(
        port=port,
        baudrate=baudrate,
        on_data=process_telemetry_payload
    )
    serial_worker.start()

    app_config["serial"] = {
        "enabled": True,
        "port": port,
        "baudrate": baudrate
    }
    config_manager.save_config(app_config)
    logger.info(f"[Serial] Operator {operator['name']} connected serial port {port}")
    database.save_audit_log(
        username=operator["username"],
        name=operator["name"],
        action="KONEKSI_SERIAL",
        detail=f"Port: {port}, Baud: {baudrate}",
        ip=get_client_ip(request)
    )
    return {"ok": True, "port": port, "baudrate": baudrate, "connected": True}


# === BAGIAN 10: ENDPOINT WEBSOCKET REAL-TIME & ENTRY POINT SERVER ===
# Jalur WebSocket real-time untuk mengirim pembaruan langsung ke dashboard browser tanpa refresh
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """Menangani koneksi WebSocket dua arah: mengirim state awal dan mendengarkan perintah browser."""
    await ws_manager.connect(websocket)
    try:
        # Kirim state awal lengkap begitu browser baru terhubung ke WebSocket
        latest_all = database.get_latest_telemetry_all_posts()
        live_w = await weather.get_live_weather()
        overrides = simulator.get_all_overrides()
        now = time.time()

        # Nolkan angka telemetri pos hardware yang sedang terputus (kecuali jika ada override simulasi)
        enriched_posts = {}
        for pid, pdata in app_config.get("posts", {}).items():
            ptype = pdata.get("type", "hardware")
            override = overrides.get(pid)
            last_seen = device_last_seen.get(pid, 0)
            is_online = True if ptype == "dummy" else ((now - last_seen < 15.0) if last_seen > 0 else False)
            enriched_posts[pid] = {**pdata, "is_online": is_online}
            if not is_online and not override:
                latest_all[pid] = {
                    "device_id": pid,
                    "tinggi_air": 0.0,
                    "hujan_persen": 0.0,
                    "hujan_valid": False,
                    "suhu": 0.0,
                    "kelembapan": 0.0,
                    "status": "OFFLINE",
                    "timestamp": None,
                    "source": "OFFLINE"
                }

        await websocket.send_json({
            "type": "INITIAL_STATE",
            "posts": enriched_posts,
            "latest_telemetry": latest_all,
            "thresholds": app_config.get("thresholds", {}),
            "weather": live_w,
            "overrides": overrides,
            "is_alarm_active": notifier.is_any_alarm_active()
        })

        # Loop terus-menerus untuk menjaga koneksi tetap hidup dan menerima perintah dari browser
        while True:
            # Keepalive dan pendengar perintah client (PING / ACKNOWLEDGE_ALARM)
            data = await websocket.receive_text()
            try:
                msg = json.loads(data)
                cmd = msg.get("command")
                if cmd == "PING":
                    await websocket.send_json({"type": "PONG", "timestamp": time.time()})
                elif cmd == "ACKNOWLEDGE_ALARM":
                    notifier.stop_alarm_for_device(msg.get("device_id"))
                    await ws_manager.broadcast({
                        "type": "ALARM_ACKNOWLEDGED",
                        "is_alarm_active": False
                    })
            except Exception:
                pass

    except WebSocketDisconnect:
        ws_manager.disconnect(websocket)
    except Exception as e:
        logger.error(f"[WS] Exception: {e}")
        ws_manager.disconnect(websocket)


# Menjalankan server ASGI Uvicorn secara langsung jika file main.py dieksekusi sebagai program utama
if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
