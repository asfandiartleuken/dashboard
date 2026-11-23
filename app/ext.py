"""External data: calendar (private iCal links) and weather (Open-Meteo, no API key)."""
import time
from datetime import date, datetime, timedelta, timezone

import httpx
import icalendar
import recurring_ical_events

_cache: dict[str, tuple[float, object]] = {}


def _cached(key: str, ttl: float, fetch):
    hit = _cache.get(key)
    if hit and time.monotonic() - hit[0] < ttl:
        return hit[1]
    value = fetch()
    _cache[key] = (time.monotonic(), value)
    return value


# ---------- calendar ----------

def _load_calendar(url: str):
    if url.startswith("webcal://"):
        url = "https://" + url[len("webcal://"):]

    def fetch():
        r = httpx.get(url, timeout=20, follow_redirects=True)
        r.raise_for_status()
        return icalendar.Calendar.from_ical(r.content)

    return _cached("ics:" + url, 600, fetch)


def _iso(v) -> tuple[str, bool]:
    if isinstance(v, datetime):
        return (v.astimezone() if v.tzinfo else v).isoformat(timespec="minutes"), False
    return v.isoformat(), True


def calendar_events(urls: list[str], start: datetime, end: datetime) -> tuple[list[dict], list[str]]:
    events, errors = [], []
    for url in urls:
        try:
            cal = _load_calendar(url)
            for ev in recurring_ical_events.of(cal).between(start, end):
                s, all_day = _iso(ev.get("DTSTART").dt)
                e = ev.get("DTEND")
                events.append({
                    "title": str(ev.get("SUMMARY", "(без названия)")),
                    "start": s,
                    "end": _iso(e.dt)[0] if e else None,
                    "all_day": all_day,
                    "location": str(ev.get("LOCATION", "") or ""),
                })
        except Exception as e:
            errors.append(f"Календарь недоступен: {e.__class__.__name__}")
    events.sort(key=lambda x: (not x["all_day"], x["start"]))
    return events, errors


# ---------- weather ----------

WMO = {
    0: ("☀️", "Ясно"), 1: ("🌤️", "Преимущественно ясно"), 2: ("⛅", "Переменная облачность"),
    3: ("☁️", "Пасмурно"), 45: ("🌫️", "Туман"), 48: ("🌫️", "Изморозь"),
    51: ("🌦️", "Лёгкая морось"), 53: ("🌦️", "Морось"), 55: ("🌧️", "Сильная морось"),
    56: ("🌧️", "Ледяная морось"), 57: ("🌧️", "Ледяная морось"),
    61: ("🌦️", "Небольшой дождь"), 63: ("🌧️", "Дождь"), 65: ("🌧️", "Ливень"),
    66: ("🌧️", "Ледяной дождь"), 67: ("🌧️", "Ледяной дождь"),
    71: ("🌨️", "Небольшой снег"), 73: ("🌨️", "Снег"), 75: ("❄️", "Сильный снег"), 77: ("🌨️", "Снежные зёрна"),
    80: ("🌦️", "Ливни"), 81: ("🌧️", "Ливни"), 82: ("⛈️", "Сильные ливни"),
    85: ("🌨️", "Снегопад"), 86: ("❄️", "Сильный снегопад"),
    95: ("⛈️", "Гроза"), 96: ("⛈️", "Гроза с градом"), 99: ("⛈️", "Гроза с градом"),
}

# English names for the same codes (the UI picks by language)
WMO_EN = {0: 'Clear', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail'}


def geocode(name: str, language: str = "ru") -> dict | None:
    r = httpx.get(
        "https://geocoding-api.open-meteo.com/v1/search",
        params={"name": name, "count": 1, "language": language},
        timeout=15,
    )
    r.raise_for_status()
    res = (r.json().get("results") or [None])[0]
    if not res:
        return None
    label = ", ".join(x for x in (res.get("name"), res.get("country")) if x)
    return {"city": label, "lat": res["latitude"], "lon": res["longitude"], "id": res.get("id")}


def place_name(place_id: int, language: str) -> str | None:
    """Name of a geocoded place (by its Open-Meteo id) in another language."""
    r = httpx.get("https://geocoding-api.open-meteo.com/v1/get", params={"id": place_id, "language": language}, timeout=15)
    r.raise_for_status()
    j = r.json()
    return ", ".join(x for x in (j.get("name"), j.get("country")) if x) or None


def weather(lat: str, lon: str) -> dict:
    def fetch():
        r = httpx.get(
            "https://api.open-meteo.com/v1/forecast",
            params={
                "latitude": lat, "longitude": lon, "timezone": "auto", "forecast_days": 4,
                "current": "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
                "daily": "temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max,"
                         "precipitation_sum,wind_speed_10m_max,sunrise,sunset",
                "wind_speed_unit": "ms",
            },
            timeout=15,
        )
        r.raise_for_status()
        j = r.json()
        cur = j["current"]
        icon, text = WMO.get(cur["weather_code"], ("🌡️", ""))
        d = j["daily"]
        days = [
            {
                "date": d["time"][i],
                "max": round(d["temperature_2m_max"][i]),
                "min": round(d["temperature_2m_min"][i]),
                "icon": WMO.get(d["weather_code"][i], ("🌡️", ""))[0],
                "precip": d["precipitation_probability_max"][i],
            }
            for i in range(len(d["time"]))
        ]
        return {
            "temp": round(cur["temperature_2m"]), "feels": round(cur["apparent_temperature"]),
            "wind": round(cur["wind_speed_10m"]), "icon": icon, "text": text, "text_en": WMO_EN.get(cur["weather_code"], ""), "days": days,
            "precip_mm": d["precipitation_sum"][0], "wind_max": round(d["wind_speed_10m_max"][0]),
            "sunrise": d["sunrise"][0][-5:], "sunset": d["sunset"][0][-5:],
        }

    return _cached(f"wx:{lat},{lon}", 900, fetch)


# ---------- Stepik ----------

def stepik_activity(user_id: str) -> dict[str, int]:
    """Steps solved per UTC day for the last year, from the public profile activity.

    pins[0] is today (UTC), pins[1] yesterday, and so on.
    """
    r = httpx.get(f"https://stepik.org/api/user-activities/{int(user_id)}", timeout=15)
    r.raise_for_status()
    pins = r.json()["user-activities"][0]["pins"]
    today = datetime.now(timezone.utc).date()
    return {(today - timedelta(days=i)).isoformat(): int(n) for i, n in enumerate(pins)}


def stepik_user(user_id: str) -> dict | None:
    r = httpx.get(f"https://stepik.org/api/users/{int(user_id)}", timeout=15)
    if r.status_code == 404:
        return None
    r.raise_for_status()
    u = r.json()["users"][0]
    return {"id": u["id"], "name": u.get("full_name", ""), "private": u.get("is_private", False)}
