"""
Weather Service using Open-Meteo API
Provides live weather condition and caching for Parung / Pamulang, West Java (lat=-6.42, lon=106.73).
"""

import httpx
import time
from typing import Dict, Any

# Parung / Pamulang coordinates
DEFAULT_LAT = -6.42
DEFAULT_LON = 106.73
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
    """Fetch live weather from Open-Meteo API with 10-minute cache and graceful offline fallback."""
    global _cached_weather, _last_fetch_time

    now = time.time()
    if _cached_weather and (now - _last_fetch_time < CACHE_DURATION_SECONDS):
        return _cached_weather

    url = (
        f"https://api.open-meteo.com/v1/forecast"
        f"?latitude={lat}&longitude={lon}"
        f"&current=temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m"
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

                _cached_weather = {
                    "ok": True,
                    "location": "Parung / Pamulang, Jawa Barat",
                    "latitude": lat,
                    "longitude": lon,
                    "temperature": current.get("temperature_2m", 28.0),
                    "humidity": current.get("relative_humidity_2m", 80),
                    "precipitation_mm": current.get("precipitation", 0.0),
                    "wind_speed_kmh": current.get("wind_speed_10m", 5.0),
                    "weather_code": wcode,
                    "condition": desc,
                    "icon": icon,
                    "cached_at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(now)),
                    "source": "Open-Meteo API (Live)"
                }
                _last_fetch_time = now
                return _cached_weather
    except Exception as e:
        print(f"[Weather] Failed to fetch live Open-Meteo data: {e}")

    # Fallback to existing cache or default fallback payload
    if not _cached_weather:
        _cached_weather = {
            "ok": True,
            "location": "Parung / Pamulang, Jawa Barat",
            "latitude": lat,
            "longitude": lon,
            "temperature": 28.5,
            "humidity": 78,
            "precipitation_mm": 0.5,
            "wind_speed_kmh": 6.2,
            "weather_code": 61,
            "condition": "Hujan Ringan (Offline Cache)",
            "icon": "cloud-rain",
            "cached_at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(now)),
            "source": "Local Fallback"
        }
    return _cached_weather
