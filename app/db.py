"""SQLite storage: schema, connection helper, settings, logical day."""
import os
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("DASHBOARD_DB", ROOT / "data" / "dashboard.db"))

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS habits (
    id       INTEGER PRIMARY KEY,
    name     TEXT NOT NULL,
    emoji    TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS habit_log (
    habit_id INTEGER NOT NULL REFERENCES habits(id) ON DELETE CASCADE,
    date     TEXT NOT NULL,
    PRIMARY KEY (habit_id, date)
);
CREATE TABLE IF NOT EXISTS tasks (
    id      INTEGER PRIMARY KEY,
    title   TEXT NOT NULL,
    due     TEXT,
    done_on TEXT,
    created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pomodoros (
    id      INTEGER PRIMARY KEY,
    date    TEXT NOT NULL,         -- logical day (see day_start_hour)
    started TEXT NOT NULL,         -- ISO timestamp
    minutes REAL NOT NULL,
    label   TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS pomodoros_date ON pomodoros(date);
CREATE TABLE IF NOT EXISTS screen_daily (
    date    TEXT NOT NULL,
    device  TEXT NOT NULL,         -- 'phone' or 'pc:<hostname>'
    app     TEXT NOT NULL,
    seconds REAL NOT NULL,
    PRIMARY KEY (date, device, app)
);
CREATE TABLE IF NOT EXISTS screen_goals (
    id        INTEGER PRIMARY KEY,
    target    TEXT NOT NULL UNIQUE,  -- 'all' | 'phone' | 'pc' | 'app:<name>'
    limit_min INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ext_daily (
    source TEXT NOT NULL,           -- stepik | codeforces | leetcode
    date   TEXT NOT NULL,           -- the platform's own day (UTC for Stepik/LeetCode)
    count  INTEGER NOT NULL,        -- steps / problems / submissions that day
    PRIMARY KEY (source, date)
);
DROP TABLE IF EXISTS meals;
DROP TABLE IF EXISTS workouts;
DROP TABLE IF EXISTS sleep;
"""

DEFAULT_SETTINGS = {
    "day_start_hour": "4",
    "city": "",
    "lat": "",
    "lon": "",
    "ics_urls": "",
    "aw_urls": "http://localhost:5600",
    "last_snapshot": "",
    "pomo_focus": "25",
    "pomo_short": "5",
    "pomo_long": "15",
    "pomo_every": "4",
    "pomo_autostart": "0",
    "stepik_user": "",
    "codeforces_handle": "",
    "leetcode_user": "",
    "hidden_apps": "Syncthing-Fork,ActivityWatch",  # service apps that are not real screen time
}


@contextmanager
def connect():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _add_column(c, table: str, col: str, decl: str) -> None:
    """Tiny migration: add a column to an existing table if it is missing."""
    if col not in {r["name"] for r in c.execute(f"PRAGMA table_info({table})")}:
        c.execute(f"ALTER TABLE {table} ADD COLUMN {col} {decl}")


def init() -> None:
    with connect() as c:
        c.executescript(SCHEMA)
        # auto habits: kind = pomos | focus_min | tasks | screen_max; target only for screen_max
        # stepik_daily (first version) -> ext_daily
        if c.execute("SELECT 1 FROM sqlite_master WHERE name = 'stepik_daily'").fetchone():
            c.execute("INSERT OR IGNORE INTO ext_daily(source, date, count) SELECT 'stepik', date, count FROM stepik_daily")
            c.execute("DROP TABLE stepik_daily")
        _add_column(c, "habits", "auto_kind", "TEXT")
        _add_column(c, "habits", "auto_target", "TEXT")
        _add_column(c, "habits", "auto_value", "INTEGER")
        _add_column(c, "tasks", "repeat", "TEXT")           # daily | weekdays | weekly | monthly
        _add_column(c, "tasks", "spawned_from", "INTEGER")  # the done task this repeat was created from
        _add_column(c, "pomodoros", "task_id", "INTEGER REFERENCES tasks(id) ON DELETE SET NULL")
        for k, v in DEFAULT_SETTINGS.items():
            c.execute("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)", (k, v))
        c.execute("DELETE FROM settings WHERE key IN ('kcal_target', 'protein_target')")


def get_settings(c) -> dict:
    return {r["key"]: r["value"] for r in c.execute("SELECT key, value FROM settings")}


def set_setting(c, key: str, value: str) -> None:
    c.execute(
        "INSERT INTO settings(key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def day_start_hour(c) -> int:
    try:
        return max(0, min(12, int(get_settings(c).get("day_start_hour", "4"))))
    except ValueError:
        return 4


def logical_today(c) -> date:
    """A day lasts from day_start_hour to day_start_hour, so 1 a.m. still counts as yesterday."""
    return (datetime.now() - timedelta(hours=day_start_hour(c))).date()


def day_bounds(c, d: date) -> tuple[datetime, datetime]:
    start = datetime.combine(d, time(day_start_hour(c))).astimezone()
    return start, start + timedelta(days=1)


def hidden_apps(c) -> set[str]:
    return {a.strip().lower() for a in get_settings(c).get("hidden_apps", "").split(",") if a.strip()}


def split_urls(value: str) -> list[str]:
    return [u.strip() for u in value.replace("\n", ",").split(",") if u.strip()]
