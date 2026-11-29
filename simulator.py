"""
Modul Simulator Telemetri (simulator.py) - FloodPing-Py
Menghasilkan data sensor sintetis yang realistis untuk pos pemantauan virtual (dummy)
serta mengatur mode override manual guna keperluan pengujian dan demo presentasi.
Library utama: random, time, typing.
"""

# === BAGIAN 1: IMPORT & PENYIMPANAN STATE INTERNAL ===
import random
import time
from typing import Dict, Any, Optional

# Menyimpan status override manual per pos: { device_id: { "status": "BAHAYA", "set_at": ... } }
_manual_overrides: Dict[str, Dict[str, Any]] = {}

# State dinamis tiap pos agar perubahan angka sensor berlangsung bertahap (random-walk)
_state: Dict[str, Dict[str, float]] = {
    "POS-02": {
        "tinggi_air": 24.5,
        "hujan_persen": 42.0,
        "suhu": 27.8,
        "kelembapan": 82.0
    },
    "POS-03": {
        "tinggi_air": 12.0,
        "hujan_persen": 5.0,
        "suhu": 29.5,
        "kelembapan": 68.0
    },
    "POS-01": {
        "tinggi_air": 14.0,
        "hujan_persen": 0.0,
        "suhu": 28.5,
        "kelembapan": 70.0
    }
}


# === BAGIAN 2: KONTROL OVERRIDE MANUAL & RESET STATE ===
# Fungsi untuk mengaktifkan atau menonaktifkan override status manual pada pos tertentu
def set_manual_override(device_id: str, status: Optional[str]) -> Dict[str, Any]:
    """
    Mengatur atau menghapus override manual untuk sebuah pos pantau.
    Nilai status: 'AMAN', 'SIAGA', 'WASPADA', 'BAHAYA', atau None/'AUTO' untuk kembali normal.
    """
    if not status or status.upper() in ("AUTO", "RESET", "CLEAR"):
        _manual_overrides.pop(device_id, None)
        return {"device_id": device_id, "mode": "AUTO", "override_status": None}

    clean_status = status.upper()
    if clean_status not in ("AMAN", "SIAGA", "WASPADA", "BAHAYA"):
        raise ValueError(f"Invalid status '{status}'. Must be AMAN, SIAGA, WASPADA, or BAHAYA.")

    _manual_overrides[device_id] = {
        "status": clean_status,
        "set_at": time.time()
    }
    return {"device_id": device_id, "mode": "MANUAL", "override_status": clean_status}


# Fungsi untuk mengambil status override aktif pada pos tertentu (jika sedang disimulasikan)
def get_override_status(device_id: str) -> Optional[str]:
    """Mengambil status override yang sedang aktif jika ada."""
    if device_id in _manual_overrides:
        return _manual_overrides[device_id]["status"]
    return None


# Fungsi untuk mengambil seluruh daftar pos yang sedang dalam mode override manual
def get_all_overrides() -> Dict[str, Any]:
    """Mengembalikan dictionary seluruh pos beserta status override-nya."""
    return {dev: info["status"] for dev, info in _manual_overrides.items()}


# Fungsi untuk mereset atau menginisialisasi ulang nilai awal simulasi suatu pos
def reset_post_state(device_id: str, initial_data: Optional[Dict[str, float]] = None) -> None:
    """Mereset atau mengisi nilai awal state internal untuk sebuah pos."""
    if initial_data:
        _state[device_id] = {
            "tinggi_air": float(initial_data.get("tinggi_air", 15.0)),
            "hujan_persen": float(initial_data.get("hujan_persen", 5.0)),
            "suhu": float(initial_data.get("suhu", 28.0)),
            "kelembapan": float(initial_data.get("kelembapan", 70.0))
        }
    else:
        _state.pop(device_id, None)


# Fungsi untuk membersihkan seluruh state dan override saat sebuah pos dihapus
def remove_post_state(device_id: str) -> None:
    """Menghapus state internal dan override saat pos pantau dihapus."""
    _manual_overrides.pop(device_id, None)
    _state.pop(device_id, None)


# === BAGIAN 3: GENERATOR DATA TELEMETRI REALISTIS ===
# Fungsi untuk menghitung dan menghasilkan satu paket pembacaan sensor simulasi terbaru
def generate_station_data(
    device_id: str,
    default_status: str,
    d0: float,
    thresholds: Dict[str, float],
    dummy_config: Optional[Dict[str, Any]] = None
) -> Dict[str, Any]:
    """
    Menghasilkan data telemetri yang berfluktuasi realistis berdasarkan konfigurasi pos,
    nilai dasar dummy, opsi fluktuasi otomatis, dan override manual yang aktif.
    """
    override = get_override_status(device_id)

    # Inisialisasi state pos jika pos baru ditambahkan dan belum tercatat di memori
    if device_id not in _state:
        base_init = dummy_config or {}
        _state[device_id] = {
            "tinggi_air": float(base_init.get("tinggi_air", 15.0)),
            "hujan_persen": float(base_init.get("hujan_persen", 5.0)),
            "suhu": float(base_init.get("suhu", 28.0)),
            "kelembapan": float(base_init.get("kelembapan", 70.0))
        }

    st = _state[device_id]

    # Percabangan mode simulasi: mode override manual vs mode otomatis normal
    if override:
        target_status = override
        # Tentukan target ketinggian air dan curah hujan sesuai skenario override yang dipilih
        if target_status == "BAHAYA":
            target_water = thresholds.get("batas_bahaya", 60.0) + random.uniform(5.0, 18.0)
            target_rain = random.uniform(82.0, 98.0)
        elif target_status == "WASPADA":
            target_water = thresholds.get("batas_waspada", 30.0) + random.uniform(2.0, 12.0)
            target_rain = random.uniform(55.0, 78.0)
        elif target_status == "SIAGA":
            target_water = thresholds.get("batas_waspada", 30.0) - random.uniform(3.0, 8.0)
            target_rain = random.uniform(25.0, 50.0)
        else:  # AMAN
            target_water = random.uniform(8.0, 16.0)
            target_rain = random.uniform(0.0, 8.0)

        # Geser nilai secara bertahap (interpolasi) menuju target skenario agar grafik tetap halus
        st["tinggi_air"] += (target_water - st["tinggi_air"]) * 0.35 + random.uniform(-0.4, 0.4)
        st["tinggi_air"] = max(2.0, min(d0 - 5.0, round(st["tinggi_air"], 1)))

        st["hujan_persen"] += (target_rain - st["hujan_persen"]) * 0.4 + random.uniform(-1.5, 1.5)
        st["hujan_persen"] = max(0.0, min(100.0, round(st["hujan_persen"], 1)))

        st["suhu"] += random.uniform(-0.1, 0.1)
        st["suhu"] = max(24.0, min(36.0, round(st["suhu"], 1)))

        st["kelembapan"] += random.uniform(-0.4, 0.4)
        st["kelembapan"] = max(50.0, min(99.0, round(st["kelembapan"], 1)))

        status = target_status

    else:
        # Mode otomatis berdasarkan baseline dummy_config masing-masing pos
        cfg = dummy_config or {}
        auto_fluctuate = cfg.get("auto_fluctuate", True)
        base_water = float(cfg.get("tinggi_air", 15.0))
        base_rain = float(cfg.get("hujan_persen", 5.0))
        base_temp = float(cfg.get("suhu", 28.0))
        base_hum = float(cfg.get("kelembapan", 70.0))

        if not auto_fluctuate:
            # Kunci nilai tetap persis sesuai pengaturan operator jika fluktuasi dimatikan
            st["tinggi_air"] = max(0.0, min(d0, round(base_water, 1)))
            st["hujan_persen"] = max(0.0, min(100.0, round(base_rain, 1)))
            st["suhu"] = max(15.0, min(50.0, round(base_temp, 1)))
            st["kelembapan"] = max(10.0, min(100.0, round(base_hum, 1)))
        else:
            # Fluktuasi Otomatis: nilai berayun halus di sekitar nilai dasar tiap 3 detik
            target_water = base_water + random.uniform(-1.2, 1.2)
            st["tinggi_air"] += (target_water - st["tinggi_air"]) * 0.35 + random.uniform(-0.25, 0.25)
            st["tinggi_air"] = max(0.0, min(d0 - 1.0, round(st["tinggi_air"], 1)))

            target_rain = base_rain + random.uniform(-2.5, 2.5)
            st["hujan_persen"] += (target_rain - st["hujan_persen"]) * 0.35 + random.uniform(-0.6, 0.6)
            st["hujan_persen"] = max(0.0, min(100.0, round(st["hujan_persen"], 1)))

            target_temp = base_temp + random.uniform(-0.3, 0.3)
            st["suhu"] += (target_temp - st["suhu"]) * 0.25 + random.uniform(-0.06, 0.06)
            st["suhu"] = max(20.0, min(45.0, round(st["suhu"], 1)))

            target_hum = base_hum + random.uniform(-1.5, 1.5)
            st["kelembapan"] += (target_hum - st["kelembapan"]) * 0.25 + random.uniform(-0.3, 0.3)
            st["kelembapan"] = max(30.0, min(99.0, round(st["kelembapan"], 1)))

        # Tentukan status banjir secara otomatis berdasarkan ambang batas (threshold)
        batas_bahaya = thresholds.get("batas_bahaya", 60.0)
        batas_waspada = thresholds.get("batas_waspada", 30.0)
        batas_siaga_hujan = thresholds.get("batas_siaga_hujan", 20.0)

        if st["tinggi_air"] >= batas_bahaya:
            status = "BAHAYA"
        elif st["tinggi_air"] >= batas_waspada:
            status = "WASPADA"
        elif st["hujan_persen"] >= batas_siaga_hujan:
            status = "SIAGA"
        else:
            status = "AMAN"

    _state[device_id] = st

    # Kembalikan paket JSON telemetri hasil simulasi yang siap diproses oleh backend
    return {
        "device_id": device_id,
        "suhu": st["suhu"],
        "kelembapan": st["kelembapan"],
        "hujan_persen": st["hujan_persen"],
        "hujan_valid": True,
        "tinggi_air": st["tinggi_air"],
        "d0": d0,
        "status": status,
        "simulated": True,
        "override_active": bool(override)
    }
