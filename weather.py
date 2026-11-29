"""
Modul Layanan Cuaca (weather.py) - FloodPing-Py
Mengambil data kondisi cuaca terkini dan prakiraan 24 jam ke depan dari Open-Meteo API
untuk wilayah Pamulang, Tangerang Selatan, lengkap dengan sistem cache 10 menit dan fallback offline.
Library utama: httpx, time, datetime.
"""

# === BAGIAN 1: IMPORT, KONSTANTA ZONA WAKTU & KOORDINAT ===
import httpx
import time
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List

# Helper zona waktu WIB (UTC+7) agar seragam dengan waktu lokal pengguna
WIB = timezone(timedelta(hours=7))

# Fungsi untuk mengembalikan string waktu WIB saat ini
def get_wib_now_str() -> str:
    """Mengembalikan waktu lokal WIB saat ini dengan format YYYY-MM-DD HH:MM:SS."""
    return datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")

# Koordinat lokasi pemantauan utama: Pamulang, Tangerang Selatan
DEFAULT_LAT = -6.3442
DEFAULT_LON = 106.7372
CACHE_DURATION_SECONDS = 600  # Cache disimpan selama 10 menit (600 detik)

_cached_weather: Dict[str, Any] = {}
_last_fetch_time: float = 0.0

# === BAGIAN 2: PEMETAAN KODE CUACA WMO ===
WMO_WEATHER_MAP = {
    0: ("Cerah", "sun"),
    1: ("Sebagian Cerah", "cloud-sun"),
    2: ("Cerah Berawan", "cloud-sun"),
    3: ("Berawan Tebal", "cloud"),
    45: ("Berkabut", "cloud-fog"),
    48: ("Kabut Embun", "cloud-fog"),
    51: ("Gerimis Ringan", "cloud-drizzle"),
    53: ("Gerimis Sedang", "cloud-drizzle"),
    55: ("Gerimis Lebat", "cloud-rain"),
    61: ("Hujan Ringan", "cloud-rain"),
    63: ("Hujan Sedang", "cloud-rain"),
    65: ("Hujan Lebat", "cloud-rain-wind"),
    80: ("Hujan Guyur Ringan", "cloud-rain"),
    81: ("Hujan Guyur Sedang", "cloud-rain-wind"),
    82: ("Hujan Deras Ekstrem", "cloud-lightning"),
    95: ("Badai Petir", "cloud-lightning"),
    96: ("Badai Petir + Hujan Es Ringan", "cloud-lightning"),
    99: ("Badai Petir + Hujan Es Lebat", "cloud-lightning"),
}


# Fungsi untuk menerjemahkan kode numerik WMO menjadi deskripsi bahasa Indonesia dan nama ikon
def _interpret_wmo(code: int) -> tuple[str, str]:
    """Menerjemahkan kode cuaca standar WMO menjadi teks kondisi dan nama ikon."""
    return WMO_WEATHER_MAP.get(code, ("Berawan", "cloud"))


# === BAGIAN 3: PENGAMBILAN DATA CUACA & PRAKIRAAN 24 JAM ===
# Fungsi asinkron untuk mengambil data cuaca live dan prakiraan per 3 jam dari Open-Meteo API
async def get_live_weather(lat: float = DEFAULT_LAT, lon: float = DEFAULT_LON) -> Dict[str, Any]:
    """
    Mengambil data cuaca terkini dan prakiraan 24 jam dari Open-Meteo API
    dengan penyimpanan cache 10 menit serta data cadangan jika koneksi terputus.
    """
    global _cached_weather, _last_fetch_time

    now = time.time()
    # Gunakan data cache jika usianya belum melewati batas 10 menit
    if _cached_weather and (now - _last_fetch_time < CACHE_DURATION_SECONDS):
        return _cached_weather

    url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat}&longitude={lon}"
        f"&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m"
        f"&hourly=temperature_2m,precipitation_probability,weather_code"
        f"&forecast_days=2"
        f"&timezone=Asia%2FJakarta"
    )

    try:
        # Panggil API Open-Meteo secara asinkron dengan batas waktu (timeout) 6 detik
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(url)
            if resp.status_code == 200:
                data = resp.json()
                current = data.get("current", {})
                wcode = current.get("weather_code", 0)
                desc, icon = _interpret_wmo(wcode)

                # Olah data prakiraan per jam menjadi 8 slot (interval 3 jam untuk 24 jam)
                hourly = data.get("hourly", {})
                h_times = hourly.get("time", [])
                h_temps = hourly.get("temperature_2m", [])
                h_pops = hourly.get("precipitation_probability", [])
                h_codes = hourly.get("weather_code", [])

                now_iso = current.get("time", "")
                start_idx = 0
                # Cari indeks waktu saat ini di dalam array prakiraan per jam
                for i, t in enumerate(h_times):
                    if t >= now_iso:
                        start_idx = i
                        break

                forecast_slots: List[Dict[str, Any]] = []
                # Ambil data tiap kelipatan 3 jam selama 24 jam ke depan
                for i in range(start_idx, min(start_idx + 24, len(h_times)), 3):
                    raw_time = h_times[i]
                    time_display = raw_time.split("T")[1] if "T" in raw_time else raw_time
                    slot_code = h_codes[i] if i < len(h_codes) else 0
                    slot_desc, slot_icon = _interpret_wmo(slot_code)
                    forecast_slots.append({
                        "time": time_display,
                        "temp": round(float(h_temps[i]), 1) if i < len(h_temps) else 28.0,
                        "pop": int(h_pops[i]) if i < len(h_pops) else 0,
                        "weather_code": slot_code,
                        "condition": slot_desc,
                        "icon": slot_icon
                    })

                _cached_weather = {
                    "ok": True,
                    "location": "Pamulang, Tangerang Selatan",
                    "latitude": lat,
                    "longitude": lon,
                    "temperature": current.get("temperature_2m", 28.0),
                    "humidity": current.get("relative_humidity_2m", 80),
                    "precipitation_mm": current.get("precipitation", 0.0),
                    "wind_speed_kmh": current.get("wind_speed_10m", 5.0),
                    "weather_code": wcode,
                    "condition": desc,
                    "icon": icon,
                    "hourly_forecast": forecast_slots,
                    "cached_at": get_wib_now_str(),
                    "source": "Open-Meteo API (Live)"
                }
                _last_fetch_time = now
                return _cached_weather
    except Exception as e:
        print(f"[Weather] Failed to fetch live Open-Meteo data: {e}")

    # Jika request API gagal, kembalikan cache lama atau data cadangan (fallback) lokal
    if not _cached_weather:
        fallback_slots = [
            {"time": "00:00", "temp": 25.0, "pop": 20, "condition": "Berawan", "icon": "cloud"},
            {"time": "03:00", "temp": 24.5, "pop": 35, "condition": "Gerimis Ringan", "icon": "cloud-drizzle"},
            {"time": "06:00", "temp": 26.0, "pop": 15, "condition": "Cerah Berawan", "icon": "cloud-sun"},
            {"time": "09:00", "temp": 29.5, "pop": 10, "condition": "Cerah", "icon": "sun"},
            {"time": "12:00", "temp": 32.0, "pop": 45, "condition": "Berawan Tebal", "icon": "cloud"},
            {"time": "15:00", "temp": 29.0, "pop": 70, "condition": "Hujan Ringan", "icon": "cloud-rain"},
            {"time": "18:00", "temp": 27.5, "pop": 80, "condition": "Hujan Sedang", "icon": "cloud-rain"},
            {"time": "21:00", "temp": 26.0, "pop": 50, "condition": "Berawan", "icon": "cloud"}
        ]
        _cached_weather = {
            "ok": True,
            "location": "Pamulang, Tangerang Selatan",
            "latitude": lat,
            "longitude": lon,
            "temperature": 28.5,
            "humidity": 78,
            "precipitation_mm": 0.5,
            "wind_speed_kmh": 6.2,
            "weather_code": 61,
            "condition": "Hujan Ringan (Offline Cache)",
            "icon": "cloud-rain",
            "hourly_forecast": fallback_slots,
            "cached_at": get_wib_now_str(),
            "source": "Local Fallback"
        }
    return _cached_weather
