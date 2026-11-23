"""Screen time from one or more ActivityWatch servers.

Desktop buckets (aw-watcher-window / awatcher) are intersected with the AFK bucket of the
same host, so only time you were actually at the computer counts. Android buckets
(aw-android) have no AFK data: an app in the foreground means the screen was on.
"""
import json
from datetime import datetime

import httpx


def pretty_app(app: str) -> str:
    """'org.gnome.Ptyxis' -> 'Ptyxis', 'firefox.desktop' -> 'firefox'."""
    app = app.removesuffix(".desktop")
    parts = app.split(".")
    if len(parts) >= 3 and all(parts):
        return parts[-1]
    return app


def _desktop_query(window: str, afk: str | None) -> list[str]:
    q = [f"window = flood(query_bucket({json.dumps(window)}));"]
    if afk:
        q += [
            f"afk = flood(query_bucket({json.dumps(afk)}));",
            'not_afk = filter_keyvals(afk, "status", ["not-afk"]);',
            "window = filter_period_intersect(window, not_afk);",
        ]
    q += ['events = merge_events_by_keys(window, ["app"]);', "RETURN = sort_by_duration(events);"]
    return q


def _android_query(bucket: str) -> list[str]:
    return [
        f"events = flood(query_bucket({json.dumps(bucket)}));",
        'events = merge_events_by_keys(events, ["app"]);',
        "RETURN = sort_by_duration(events);",
    ]


def _run(client: httpx.Client, base: str, query: list[str], start: datetime, end: datetime) -> list[dict]:
    r = client.post(
        f"{base}/api/0/query/",
        json={"timeperiods": [f"{start.isoformat()}/{end.isoformat()}"], "query": query},
    )
    r.raise_for_status()
    return r.json()[0]


def screen_for_period(urls: list[str], start: datetime, end: datetime) -> tuple[dict, list[str]]:
    """Returns ({device: {app: seconds}}, [errors])."""
    result: dict[str, dict[str, float]] = {}
    errors: list[str] = []

    def add(device: str, events: list[dict]) -> None:
        apps = result.setdefault(device, {})
        for ev in events:
            app = pretty_app((ev.get("data") or {}).get("app") or "unknown")
            apps[app] = apps.get(app, 0.0) + float(ev.get("duration") or 0)

    with httpx.Client(timeout=15) as client:
        for base in urls:
            base = base.rstrip("/")
            try:
                buckets = client.get(f"{base}/api/0/buckets/").json()
            except Exception as e:  # server down / not installed
                errors.append(f"ActivityWatch {base} недоступен: {e.__class__.__name__}")
                continue

            hosts: dict[str, dict[str, str]] = {}
            for bid, b in buckets.items():
                kind = b.get("type")
                is_android = "android" in bid.lower() or "android" in (b.get("client") or "").lower()
                if is_android:
                    if kind == "currentwindow":
                        try:
                            add("phone", _run(client, base, _android_query(bid), start, end))
                        except Exception as e:
                            errors.append(f"{bid}: {e}")
                    continue
                host = b.get("hostname") or "unknown"
                if kind == "currentwindow":
                    hosts.setdefault(host, {})["window"] = bid
                elif kind == "afkstatus":
                    hosts.setdefault(host, {})["afk"] = bid

            for host, bs in hosts.items():
                if "window" not in bs:
                    continue
                try:
                    events = _run(client, base, _desktop_query(bs["window"], bs.get("afk")), start, end)
                    add(f"pc:{host}", events)
                except Exception as e:
                    errors.append(f"{bs['window']}: {e}")

    return result, errors


def phone_last_seen(urls: list[str]) -> str | None:
    """End time (ISO, UTC) of the newest phone event across all servers, or None if there is no phone bucket."""
    last = None
    with httpx.Client(timeout=5) as client:
        for base in urls:
            try:
                buckets = client.get(f"{base.rstrip('/')}/api/0/buckets/").json()
            except Exception:
                continue
            for bid, b in buckets.items():
                is_android = "android" in bid.lower() or "android" in (b.get("client") or "").lower()
                if not is_android or b.get("type") != "currentwindow":
                    continue
                try:
                    end = client.get(f"{base.rstrip('/')}/api/0/buckets/{bid}").json().get("metadata", {}).get("end")
                except Exception:
                    continue
                if end and (last is None or end > last):
                    last = end
    return last


# ---------- categories for the activity chart ----------
# Matched as substrings of the lower-cased app name (desktop WM class or Android app label).
CATEGORIES: list[tuple[str, tuple[str, ...]]] = [
    ("work", (
        "code", "codium", "terminal", "ptyxis", "console", "kitty", "alacritty", "wezterm", "foot", "konsole",
        "jetbrains", "pycharm", "idea", "webstorm", "clion", "goland", "rider", "android studio", "zed",
        "vim", "emacs", "sublime", "gedit", "texteditor", "kate", "builder", "libreoffice", "soffice",
        "onlyoffice", "writer", "calc", "obsidian", "notion", "logseq", "anki", "zotero", "okular", "evince",
        "papers", "figma", "gimp", "inkscape", "blender", "krita", "kdenlive", "resolve", "freecad", "kicad",
        "postman", "dbeaver", "nautilus", "files", "docs", "sheets", "word", "excel",
    )),
    ("browsing", ("firefox", "helium", "chrome", "chromium", "brave", "opera", "vivaldi", "edge", "epiphany", "zen", "librewolf", "browser")),
    ("social", (
        "telegram", "discord", "slack", "whatsapp", "signal", "element", "thunderbird", "geary", "mail",
        "gmail", "zoom", "teams", "skype", "vk", "instagram", "tiktok", "twitter", "x.com", "threads",
        "facebook", "messenger", "reddit", "youtube", "netflix", "twitch", "spotify", "steam",
    )),
]


def categorize(app: str) -> str:
    a = app.lower()
    for cat, needles in CATEGORIES:
        if any(n in a for n in needles):
            return cat
    return "other"
