"""
Weather Service using Open-Meteo API
Provides live weather conditions, 24-hour hourly forecast, and caching
for Pamulang, Tangerang Selatan (lat=-6.3442, lon=106.7372).
"""

import httpx
import time
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List

# WIB Timezone (UTC+7) Helper
WIB = timezone(timedelta(hours=7))

def get_wib_now_str() -> str:
    return datetime.now(WIB).strftime("%Y-%m-%d %H:%M:%S")

# Coordinates: Pamulang, Tangerang Selatan
DEFAULT_LAT = -6.3442
DEFAULT_LON = 106.7372
CACHE_DURATION_SECONDS = 600  # 10 minutes

_cached_weather: Dict[str, Any] = {}
_last_fetch_time: float = 0.0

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


def _interpret_wmo(code: int) -> tuple[str, str]:
    return WMO_WEATHER_MAP.get(code, ("Berawan", "cloud"))


async def get_live_weather(lat: float = DEFAULT_LAT, lon: float = DEFAULT_LON) -> Dict[str, Any]:
    """
    Fetch live weather and 24-hour forecast from Open-Meteo API
    with 10-minute cache and graceful offline fallback.
    """
    global _cached_weather, _last_fetch_time

    now = time.time()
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
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.get(url)
            if resp.status_code == 200:
                data = resp.json()
                current = data.get("current", {})
                wcode = current.get("weather_code", 0)
                desc, icon = _interpret_wmo(wcode)

                # Process 24-hour hourly forecast (step of 3 hours -> 8 slots)
                hourly = data.get("hourly", {})
                h_times = hourly.get("time", [])
                h_temps = hourly.get("temperature_2m", [])
                h_pops = hourly.get("precipitation_probability", [])
                h_codes = hourly.get("weather_code", [])

                now_iso = current.get("time", "")
                start_idx = 0
                for i, t in enumerate(h_times):
                    if t >= now_iso:
                        start_idx = i
                        break

                forecast_slots: List[Dict[str, Any]] = []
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

    # Fallback to existing cache or default fallback payload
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
