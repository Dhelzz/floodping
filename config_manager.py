"""
Modul Pengelola Konfigurasi (config_manager.py) - FloodPing-Py
Bertugas membaca dan menyimpan konfigurasi aplikasi ke file config.json, serta membuat
API Key ESP32 dan kunci enkripsi VAPID untuk Web Push secara otomatis saat pertama kali jalan.
Library utama: json, os, secrets, base64, cryptography.
"""

# === BAGIAN 1: IMPORT & KONFIGURASI BAWAAN ===
import json
import os
import secrets
import base64
from typing import Dict, Any

CONFIG_FILE = "config.json"

DEFAULT_CONFIG = {
    "api_key": "",
    "app_name": "FloodPing-Py",
    "host": "0.0.0.0",
    "port": 8000,
    "location": {
        "name": "Pamulang, Tangerang Selatan",
        "latitude": -6.3442,
        "longitude": 106.7372
    },
    "thresholds": {
        "batas_siaga_hujan": 20.0,    # Ambang batas persentase hujan untuk status SIAGA
        "batas_waspada": 30.0,        # Ambang batas tinggi air (cm) untuk status WASPADA
        "batas_bahaya": 60.0,         # Ambang batas tinggi air (cm) untuk status BAHAYA
        "sensor_height_d0": 150.0     # Jarak default sensor ultrasonik ke dasar sungai (cm)
    },
    "posts": {
        "POS-01": {
            "name": "Pos 1 — Witana Harja, Pamulang Barat",
            "type": "hardware",
            "lat": -6.3489,
            "lon": 106.7370,
            "d0": 150.0,
            "status": "AMAN"
        },
        "POS-02": {
            "name": "Pos 2 — Kampus Pusat, Pamulang Barat",
            "type": "dummy",
            "lat": -6.3442,
            "lon": 106.7372,
            "d0": 180.0,
            "status": "SIAGA",
            "dummy_config": {
                "tinggi_air": 24.5,
                "hujan_persen": 42.0,
                "suhu": 27.8,
                "kelembapan": 82.0,
                "auto_fluctuate": True
            }
        },
        "POS-03": {
            "name": "Pos 3 — Buaran / Kampus Viktor, Pamulang",
            "type": "dummy",
            "lat": -6.3461,
            "lon": 106.6915,
            "d0": 120.0,
            "status": "AMAN",
            "dummy_config": {
                "tinggi_air": 12.0,
                "hujan_persen": 5.0,
                "suhu": 29.5,
                "kelembapan": 68.0,
                "auto_fluctuate": True
            }
        }
    },
    "vapid": {
        "public_key": "",
        "private_key": "",
        "email": "admin@floodping.dev"
    },
    "serial": {
        "enabled": False,
        "port": "COM3",
        "baudrate": 115200
    }
}


# === BAGIAN 2: PEMBUATAN KUNCI KEAMANAN VAPID ===
# Fungsi untuk membuat pasangan kunci publik & privat EC P-256 (VAPID) guna otentikasi Web Push
def generate_vapid_keys() -> tuple[str, str]:
    """Membuat pasangan kunci privat dan publik VAPID (EC P-256) berformat base64 URL-safe."""
    try:
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives import serialization

        private_key = ec.generate_private_key(ec.SECP256R1())
        # Mengubah private key ke format teks PEM agar diterima oleh library pywebpush
        pem_private = private_key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption()
        ).decode("utf-8")

        # Mengubah public key menjadi titik tak terkompresi (65 byte) lalu encode ke base64 URL-safe
        public_numbers = private_key.public_key().public_numbers()
        x_bytes = public_numbers.x.to_bytes(32, byteorder="big")
        y_bytes = public_numbers.y.to_bytes(32, byteorder="big")
        uncompressed_point = b"\x04" + x_bytes + y_bytes
        pub_b64 = base64.urlsafe_b64encode(uncompressed_point).decode("utf-8").rstrip("=")

        return pub_b64, pem_private
    except Exception as e:
        print(f"[Config] Error generating cryptography VAPID keys: {e}")
        # Gunakan nilai cadangan sementara jika modul cryptography gagal dimuat
        return "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZ_W9Ja0pdUUE985Trgub36VhBQ7Gav-vPoWJpo", ""


# === BAGIAN 3: BACA & SIMPAN FILE KONFIGURASI ===
# Fungsi untuk memuat config.json atau membuat file konfigurasi baru dengan nilai aman bawaan
def load_config() -> Dict[str, Any]:
    """Memuat file config.json atau membuatnya otomatis dengan pengaturan awal."""
    config = DEFAULT_CONFIG.copy()

    # Jika file config.json sudah ada di disk, baca dan timpa pengaturan bawaan
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                config.update(loaded)
        except Exception as e:
            print(f"[Config] Failed to read {CONFIG_FILE}, resetting defaults: {e}")

    updated = False

    # Buat API Key acak secara otomatis jika belum tersedia
    if not config.get("api_key"):
        config["api_key"] = f"FLOODPING-KEY-{secrets.token_hex(16).upper()}"
        updated = True

    # Buat pasangan kunci VAPID secara otomatis jika masih kosong
    vapid = config.get("vapid", {})
    if not vapid.get("public_key") or not vapid.get("private_key"):
        pub, priv = generate_vapid_keys()
        config["vapid"] = {
            "public_key": pub,
            "private_key": priv,
            "email": "admin@floodping.dev"
        }
        updated = True
    elif vapid.get("email") == "admin@floodping.local":
        config["vapid"]["email"] = "admin@floodping.dev"
        updated = True

    # Simpan perubahan ke file config.json jika ada pembaruan atau file belum dibuat
    if updated or not os.path.exists(CONFIG_FILE):
        save_config(config)

    return config


# Fungsi untuk menyimpan dictionary konfigurasi terbaru ke file config.json
def save_config(config: Dict[str, Any]) -> None:
    """Menyimpan konfigurasi sistem terbaru ke file config.json."""
    with open(CONFIG_FILE, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=4)
    print(f"[Config] Configuration saved to {CONFIG_FILE}")
