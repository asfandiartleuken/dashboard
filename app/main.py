"""Productivity dashboard: FastAPI backend + static frontend. Local only."""
import calendar as pycal
from datetime import date, datetime, timedelta
from pathlib import Path

import shutil
import socket
import subprocess
import threading
import time

from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import auth, aw, coding, db, ext, snapshot

STATIC = Path(__file__).resolve().parent.parent / "static"
app = FastAPI(title="Dashboard")
app.middleware("http")(auth.middleware)
db.init()

SECRET_KEYS = {"access_password", "session_secret"}


def parse_date(s: str | None, c) -> date:
    if not s:
        return db.logical_today(c)
    try:
        return date.fromisoformat(s)
    except ValueError:
        raise HTTPException(400, "date must be YYYY-MM-DD")


def one(c, sql, *args):
    r = c.execute(sql, args).fetchone()
    return dict(r) if r else None


def many(c, sql, *args):
    return [dict(r) for r in c.execute(sql, args)]


# ---------------- coding / learning platforms (Stepik, Codeforces, LeetCode) ----------------

_synced: dict[str, float] = {}
PLATFORMS = tuple(coding.SOURCES)


def sync_platforms(force: str | None = None) -> list[str]:
    """Pull daily activity of every connected platform into ext_daily (each at most every 15 min).
    `force` = name of a platform to refresh right now. Returns error texts."""
    import time as _t
    with db.connect() as c:
        st = db.get_settings(c)
        dsh = db.day_start_hour(c)
    errors = []
    for src, meta in coding.SOURCES.items():
        user = st.get(meta["setting"], "")
        if not user or (force != src and _t.time() - _synced.get(src, 0) < 900):
            continue
        _synced[src] = _t.time()  # also on failure: don't hammer a site that is down
        try:
            days = coding.fetch(src, user, dsh)
        except Exception as e:
            errors.append(f"{src}: {e.__class__.__name__}")
            continue
        with db.connect() as c:
            c.execute("DELETE FROM ext_daily WHERE source = ? AND date >= ?", (src, min(days) if days else "9999"))
            c.executemany("INSERT INTO ext_daily(source, date, count) VALUES (?, ?, ?) "
                          "ON CONFLICT(source, date) DO UPDATE SET count = excluded.count",
                          [(src, d, n) for d, n in days.items()])
    return errors


def platform_levels(c, src: str, a: str, b: str) -> dict[str, int]:
    return {r[0]: r[1] for r in c.execute(
        "SELECT date, count FROM ext_daily WHERE source = ? AND date BETWEEN ? AND ? AND count > 0", (src, a, b))}


class PlatformIn(BaseModel):
    user: str = Field(default="", max_length=200)  # profile link, id or handle


@app.put("/api/platforms/{src}")
def set_platform(src: str, body: PlatformIn):
    if src not in coding.SOURCES:
        raise HTTPException(404, "unknown platform")
    try:
        user = coding.parse_user(src, body.user)
    except ValueError:
        raise HTTPException(400, "Не похоже на ссылку на профиль / not a profile link")
    name = None
    if user:
        try:
            name = coding.lookup(src, user)
        except Exception:
            raise HTTPException(502, f"{src} не отвечает, попробуйте позже")
        if not name:
            raise HTTPException(404, "Пользователь не найден (или профиль скрыт)")
    with db.connect() as c:
        db.set_setting(c, coding.SOURCES[src]["setting"], user)
        db.set_setting(c, f"{src}_name", name or "")
        c.execute("DELETE FROM ext_daily WHERE source = ?", (src,))
    errs = sync_platforms(force=src) if user else []
    if errs:
        raise HTTPException(502, errs[0])
    converted = 0
    if user:
        # an existing manual habit named after the platform becomes automatic (manual marks stay in the DB)
        with db.connect() as c:
            converted = c.execute("UPDATE habits SET auto_kind = ?, auto_value = 1 "
                                  "WHERE auto_kind IS NULL AND lower(trim(name)) = ?", (src, src)).rowcount
    return {"user": user, "name": name, "converted": converted}


@app.get("/api/platforms")
def get_platforms():
    with db.connect() as c:
        st = db.get_settings(c)
        out = {}
        for src, meta in coding.SOURCES.items():
            user = st.get(meta["setting"], "")
            out[src] = {"user": user, "name": st.get(f"{src}_name", ""),
                        "url": meta["profile"].format(user) if user else "",
                        "days": c.execute("SELECT COUNT(*) FROM ext_daily WHERE source = ? AND count > 0", (src,)).fetchone()[0]}
        return out


# ---------------- habits: manual + automatic ----------------

HABIT_COLS = "id, name, emoji, auto_kind, auto_target, auto_value"


def auto_dates(c, h: dict, a: str, b: str) -> set[str]:
    """Days in [a, b] on which an automatic habit was met, computed from the dashboard's own data."""
    kind, v = h["auto_kind"], h["auto_value"] or 0
    if kind == "pomos":
        sql, args = "SELECT date FROM pomodoros WHERE date BETWEEN ? AND ? GROUP BY date HAVING COUNT(*) >= ?", (a, b, v)
    elif kind == "focus_min":
        sql, args = "SELECT date FROM pomodoros WHERE date BETWEEN ? AND ? GROUP BY date HAVING SUM(minutes) >= ?", (a, b, v)
    elif kind == "tasks":
        sql, args = "SELECT done_on date FROM tasks WHERE done_on BETWEEN ? AND ? GROUP BY done_on HAVING COUNT(*) >= ?", (a, b, v)
    elif kind in coding.SOURCES:
        sql, args = "SELECT date FROM ext_daily WHERE source = ? AND date BETWEEN ? AND ? AND count >= ?", (kind, a, b, max(1, v))
    elif kind == "screen_max":
        tg = h["auto_target"] or "all"
        cond, extra = ("app = ?", (tg[4:],)) if tg.startswith("app:") else \
            ("device = 'phone'", ()) if tg == "phone" else ("device LIKE 'pc:%'", ()) if tg == "pc" else ("1", ())
        # a day counts once it is over (today can still go over the limit) and only if there is data for it
        today = db.logical_today(c).isoformat()
        sql = (f"SELECT date FROM screen_daily WHERE date BETWEEN ? AND ? AND date < ? GROUP BY date "
               f"HAVING COALESCE(SUM(CASE WHEN {cond} THEN seconds END), 0) <= ?")
        args = (a, b, today, *extra, v * 60)
    else:
        return set()
    return {r[0] for r in c.execute(sql, args)}


def habit_dates(c, habits: list[dict], a: str, b: str) -> dict[int, set[str]]:
    out: dict[int, set[str]] = {h["id"]: set() for h in habits}
    for r in c.execute("SELECT habit_id, date FROM habit_log WHERE date BETWEEN ? AND ?", (a, b)):
        if r["habit_id"] in out:
            out[r["habit_id"]].add(r["date"])
    for h in habits:
        if h["auto_kind"]:
            out[h["id"]] = auto_dates(c, h, a, b)
    return out


def active_habits(c) -> list[dict]:
    return many(c, f"SELECT {HABIT_COLS} FROM habits WHERE archived = 0 ORDER BY position, id")


# ---------------- day view ----------------

def habits_for(c, d: date) -> list[dict]:
    habits = active_habits(c)
    logs = habit_dates(c, habits, (d - timedelta(days=400)).isoformat(), d.isoformat())
    for h in habits:
        done = logs.get(h["id"], set())
        h["done"] = d.isoformat() in done
        # streak counts back from d; if d itself isn't done yet the streak from d-1 is still alive
        cur = d if h["done"] else d - timedelta(days=1)
        streak = 0
        while cur.isoformat() in done:
            streak += 1
            cur -= timedelta(days=1)
        h["streak"] = streak
        h["recent"] = [(d - timedelta(days=i)).isoformat() in done for i in range(13, -1, -1)]
    return habits


def screen_for(c, d: date, today: date) -> dict:
    errors: list[str] = []
    if d == today:
        _, errors = snapshot.snapshot_day(c, d)
    rows = many(c, "SELECT device, app, seconds FROM screen_daily WHERE date = ? ORDER BY seconds DESC", d.isoformat())
    if not rows and d < today:
        _, errors = snapshot.snapshot_day(c, d)
        rows = many(c, "SELECT device, app, seconds FROM screen_daily WHERE date = ? ORDER BY seconds DESC", d.isoformat())
    devices: dict[str, dict] = {}
    for r in rows:
        dev = devices.setdefault(r["device"], {"total": 0.0, "apps": []})
        dev["total"] += r["seconds"]
        dev["apps"].append([r["app"], r["seconds"]])
    for dev in devices.values():
        dev["apps"] = dev["apps"][:12]
    return {"devices": devices, "errors": errors}


@app.get("/api/day")
def get_day(date: str | None = None):
    st_errs = sync_platforms()  # before opening our own connection: it writes in separate ones
    with db.connect() as c:
        today = db.logical_today(c)
        d = parse_date(date, c)
        s = db.get_settings(c)
        start, end = db.day_bounds(c, d)
        # calendar: use the calendar day, not the logical day
        cal_start = datetime.combine(d, datetime.min.time()).astimezone()
        events, cal_errors = ext.calendar_events(db.split_urls(s["ics_urls"]), cal_start, cal_start + timedelta(days=1))
        screen = screen_for(c, d, today)
        return {
            "date": d.isoformat(),
            "today": today.isoformat(),
            "habits": habits_for(c, d),
            "tasks": many(
                c,
                "SELECT t.*, COUNT(p.id) pomos, COALESCE(SUM(p.minutes), 0) pomo_min "
                "FROM tasks t LEFT JOIN pomodoros p ON p.task_id = t.id "
                "WHERE t.done_on IS NULL OR t.done_on = ? "
                "GROUP BY t.id ORDER BY t.done_on IS NOT NULL, t.due IS NULL, t.due, t.id",
                d.isoformat(),
            ),
            "screen": screen,
            "goals": goals_for(c, d),
            "phone_last": aw.phone_last_seen(db.split_urls(s["aw_urls"])) if d == today else None,
            "events": events,
            "errors": screen["errors"] + cal_errors + st_errs,
        }


@app.get("/api/week")
def get_week(date: str | None = None, device: str = "all"):
    """Screen time by category for the 7 days ending at `date` (from saved snapshots)."""
    with db.connect() as c:
        d = parse_date(date, c)
        first = d - timedelta(days=6)
        days = {(first + timedelta(days=i)).isoformat(): {"work": 0.0, "browsing": 0.0, "social": 0.0, "other": 0.0, "apps": {}}
                for i in range(7)}
        dev_sql = {"pc": " AND device LIKE 'pc:%'", "phone": " AND device = 'phone'"}.get(device, "")
        for r in c.execute("SELECT date, app, seconds FROM screen_daily WHERE date BETWEEN ? AND ?" + dev_sql,
                           (first.isoformat(), d.isoformat())):
            day = days[r["date"]]
            day[aw.categorize(r["app"])] += r["seconds"]
            day["apps"][r["app"]] = day["apps"].get(r["app"], 0.0) + r["seconds"]
        return [{"date": k, **v} for k, v in days.items()]


@app.get("/api/habits/year")
def habits_year(year: int):
    with db.connect() as c:
        habits = active_habits(c)
        logs = habit_dates(c, habits, f"{year}-01-01", f"{year}-12-31")
        for h in habits:
            h["dates"] = sorted(logs[h["id"]])
            if h["auto_kind"] in coding.SOURCES:
                h["levels"] = platform_levels(c, h["auto_kind"], f"{year}-01-01", f"{year}-12-31")
        return {"year": year, "habits": habits}


@app.get("/api/month")
def get_month(month: str):
    try:
        y, m = (int(x) for x in month.split("-"))
        first = date(y, m, 1)
    except ValueError:
        raise HTTPException(400, "month must be YYYY-MM")
    last = date(y, m, pycal.monthrange(y, m)[1])
    a, b = first.isoformat(), last.isoformat()
    with db.connect() as c:
        days: dict[str, dict] = {}

        def put(rows, key):
            for r in rows:
                days.setdefault(r["date"], {})[key] = r["v"]

        hs = active_habits(c)
        per_day: dict[str, int] = {}
        for ds in habit_dates(c, hs, a, b).values():
            for x in ds:
                per_day[x] = per_day.get(x, 0) + 1
        put(({"date": k, "v": v} for k, v in per_day.items()), "habits")
        put(c.execute("SELECT date, SUM(seconds) v FROM screen_daily WHERE device = 'phone' "
                      "AND date BETWEEN ? AND ? GROUP BY date", (a, b)), "phone")
        put(c.execute("SELECT date, SUM(seconds) v FROM screen_daily WHERE device LIKE 'pc:%' "
                      "AND date BETWEEN ? AND ? GROUP BY date", (a, b)), "pc")
        put(c.execute("SELECT done_on date, COUNT(*) v FROM tasks WHERE done_on BETWEEN ? AND ? GROUP BY done_on", (a, b)), "tasks")
        total = c.execute("SELECT COUNT(*) FROM habits WHERE archived = 0").fetchone()[0]
        urls = db.split_urls(db.get_settings(c)["ics_urls"])
    start = datetime.combine(first, datetime.min.time()).astimezone()
    events, errors = ext.calendar_events(urls, start, start + timedelta(days=(last - first).days + 1))
    by_day: dict[str, list] = {}
    for e in events:
        s_day = date.fromisoformat(e["start"][:10])
        e_day = date.fromisoformat(e["end"][:10]) if e["end"] else s_day
        if e["all_day"] or (e["end"] and e["end"][11:16] == "00:00"):
            e_day -= timedelta(days=1)  # DTEND is exclusive
        cur = max(s_day, first)
        while cur <= min(max(e_day, s_day), last):
            by_day.setdefault(cur.isoformat(), []).append(e)
            cur += timedelta(days=1)
    return {"month": f"{y:04d}-{m:02d}", "habits_total": total, "days": days, "events": by_day, "errors": errors}


# ---------------- habits ----------------

AUTO_KIND = r"^(pomos|focus_min|tasks|screen_max|stepik|codeforces|leetcode)$"
AUTO_TARGET = r"^(all|phone|pc|app:.{1,120})$"


class HabitIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    emoji: str = Field(default="", max_length=8)
    auto_kind: str | None = Field(default=None, pattern=AUTO_KIND)
    auto_target: str | None = Field(default=None, pattern=AUTO_TARGET)
    auto_value: int | None = Field(default=None, ge=1, le=24 * 60)


class HabitPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    emoji: str | None = Field(default=None, max_length=8)
    archived: bool | None = None
    position: int | None = None
    auto_kind: str | None = Field(default=None, pattern=AUTO_KIND)
    auto_target: str | None = Field(default=None, pattern=AUTO_TARGET)
    auto_value: int | None = Field(default=None, ge=1, le=24 * 60)
    manual: bool = False  # true = turn an automatic habit back into a manual one


class DateIn(BaseModel):
    date: str


@app.post("/api/habits")
def add_habit(h: HabitIn):
    with db.connect() as c:
        pos = c.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM habits").fetchone()[0]
        if h.auto_kind and not h.auto_value:
            raise HTTPException(400, "auto_value is required for an automatic habit")
        cur = c.execute("INSERT INTO habits(name, emoji, position, created, auto_kind, auto_target, auto_value) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (h.name.strip(), h.emoji.strip(), pos, datetime.now().isoformat(),
                         h.auto_kind, h.auto_target if h.auto_kind == "screen_max" else None, h.auto_value if h.auto_kind else None))
        return {"id": cur.lastrowid}


@app.get("/api/habits")
def list_habits():
    with db.connect() as c:
        return many(c, "SELECT * FROM habits ORDER BY archived, position, id")


@app.patch("/api/habits/{hid}")
def patch_habit(hid: int, p: HabitPatch):
    fields = {k: (int(v) if isinstance(v, bool) else v) for k, v in p.model_dump(exclude_none=True).items() if k != "manual"}
    if p.manual:
        fields.update(auto_kind=None, auto_target=None, auto_value=None)
    if fields:
        with db.connect() as c:
            sets = ", ".join(f"{k} = ?" for k in fields)
            c.execute(f"UPDATE habits SET {sets} WHERE id = ?", (*fields.values(), hid))
    return {"ok": True}


@app.delete("/api/habits/{hid}")
def delete_habit(hid: int):
    with db.connect() as c:
        c.execute("DELETE FROM habits WHERE id = ?", (hid,))
    return {"ok": True}


@app.post("/api/habits/{hid}/toggle")
def toggle_habit(hid: int, body: DateIn):
    with db.connect() as c:
        d = parse_date(body.date, c).isoformat()
        if c.execute("SELECT auto_kind FROM habits WHERE id = ?", (hid,)).fetchone()[0]:
            raise HTTPException(409, "this habit is tracked automatically")
        if c.execute("DELETE FROM habit_log WHERE habit_id = ? AND date = ?", (hid, d)).rowcount == 0:
            c.execute("INSERT INTO habit_log(habit_id, date) VALUES (?, ?)", (hid, d))
            return {"done": True}
        return {"done": False}


# ---------------- tasks ----------------

REPEAT = r"^(daily|weekdays|weekly|monthly)$"


def next_due(rule: str, base: date, after: date) -> date:
    """Next occurrence of a repeating task: step from `base` until the date is later than `after`."""
    d = base
    while True:
        if rule == "daily":
            d += timedelta(days=1)
        elif rule == "weekdays":
            d += timedelta(days=3 if d.weekday() == 4 else 2 if d.weekday() == 5 else 1)
        elif rule == "weekly":
            d += timedelta(days=7)
        else:  # monthly, keeping the day of month where possible
            y, m = (d.year + 1, 1) if d.month == 12 else (d.year, d.month + 1)
            d = date(y, m, min(base.day, pycal.monthrange(y, m)[1]))
        if d > after:
            return d


class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    due: str | None = None
    repeat: str | None = Field(default=None, pattern=REPEAT)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=300)
    due: str | None = None
    clear_due: bool = False
    done: bool | None = None
    date: str | None = None  # which day it was completed on
    repeat: str | None = Field(default=None, pattern=REPEAT)
    clear_repeat: bool = False


@app.post("/api/tasks")
def add_task(t: TaskIn):
    with db.connect() as c:
        due = t.due or (db.logical_today(c).isoformat() if t.repeat else None)  # a repeating task needs a start date
        cur = c.execute("INSERT INTO tasks(title, due, created, repeat) VALUES (?, ?, ?, ?)",
                        (t.title.strip(), due, datetime.now().isoformat(), t.repeat))
        return {"id": cur.lastrowid}


@app.patch("/api/tasks/{tid}")
def patch_task(tid: int, p: TaskPatch):
    with db.connect() as c:
        if p.title is not None:
            c.execute("UPDATE tasks SET title = ? WHERE id = ?", (p.title.strip(), tid))
        if p.due is not None or p.clear_due:
            c.execute("UPDATE tasks SET due = ? WHERE id = ?", (None if p.clear_due else p.due, tid))
        if p.repeat is not None or p.clear_repeat:
            c.execute("UPDATE tasks SET repeat = ? WHERE id = ?", (None if p.clear_repeat else p.repeat, tid))
        if p.done is not None:
            done_day = parse_date(p.date, c)
            done_on = done_day.isoformat() if p.done else None
            c.execute("UPDATE tasks SET done_on = ? WHERE id = ?", (done_on, tid))
            t = c.execute("SELECT * FROM tasks WHERE id = ?", (tid,)).fetchone()
            if t and t["repeat"]:
                child = c.execute("SELECT id, done_on FROM tasks WHERE spawned_from = ?", (tid,)).fetchone()
                if p.done and not child:
                    base = date.fromisoformat(t["due"]) if t["due"] else done_day
                    nxt = next_due(t["repeat"], base, max(done_day, base))
                    c.execute("INSERT INTO tasks(title, due, created, repeat, spawned_from) VALUES (?, ?, ?, ?, ?)",
                              (t["title"], nxt.isoformat(), datetime.now().isoformat(), t["repeat"], tid))
                elif not p.done and child and not child["done_on"]:
                    c.execute("DELETE FROM tasks WHERE id = ?", (child["id"],))  # undo: drop the not-yet-done next copy
    return {"ok": True}


@app.delete("/api/tasks/{tid}")
def delete_task(tid: int):
    with db.connect() as c:
        c.execute("DELETE FROM tasks WHERE id = ?", (tid,))
    return {"ok": True}


# ---------------- screen time goals (daily limits) ----------------

def goal_used(c, target: str, d: str) -> float:
    """Seconds of screen time on logical day d that count against a goal target."""
    if target.startswith("app:"):
        sql, args = "SELECT SUM(seconds) FROM screen_daily WHERE date = ? AND app = ?", (d, target[4:])
    elif target == "phone":
        sql, args = "SELECT SUM(seconds) FROM screen_daily WHERE date = ? AND device = 'phone'", (d,)
    elif target == "pc":
        sql, args = "SELECT SUM(seconds) FROM screen_daily WHERE date = ? AND device LIKE 'pc:%'", (d,)
    else:
        sql, args = "SELECT SUM(seconds) FROM screen_daily WHERE date = ?", (d,)
    return c.execute(sql, args).fetchone()[0] or 0.0


def goals_for(c, d: date, days: int = 7) -> list[dict]:
    today = db.logical_today(c)
    out = []
    for g in many(c, "SELECT * FROM screen_goals ORDER BY id"):
        hist = []
        for i in range(days - 1, -1, -1):
            x = d - timedelta(days=i)
            if x > today:
                hist.append({"date": x.isoformat(), "used": None, "ok": None})
                continue
            used = goal_used(c, g["target"], x.isoformat())
            has_data = c.execute("SELECT 1 FROM screen_daily WHERE date = ? LIMIT 1", (x.isoformat(),)).fetchone()
            hist.append({"date": x.isoformat(), "used": used, "ok": (used <= g["limit_min"] * 60) if has_data else None})
        out.append({**g, "used": hist[-1]["used"] or 0.0, "days": hist})
    return out


class GoalIn(BaseModel):
    target: str = Field(pattern=r"^(all|phone|pc|app:.{1,120})$")
    limit_min: int = Field(ge=1, le=24 * 60)


@app.get("/api/goals")
def list_goals(date: str | None = None):
    with db.connect() as c:
        return goals_for(c, parse_date(date, c))


@app.post("/api/goals")
def add_goal(g: GoalIn):
    with db.connect() as c:
        c.execute("INSERT INTO screen_goals(target, limit_min) VALUES (?, ?) "
                  "ON CONFLICT(target) DO UPDATE SET limit_min = excluded.limit_min", (g.target, g.limit_min))
    return {"ok": True}


@app.delete("/api/goals/{gid}")
def delete_goal(gid: int):
    with db.connect() as c:
        c.execute("DELETE FROM screen_goals WHERE id = ?", (gid,))
    return {"ok": True}


# ---------------- weekly review ----------------

def week_stats(c, mon: date) -> dict:
    """Numbers for the Mon–Sun week starting at `mon` (days after today are ignored)."""
    today = db.logical_today(c)
    sun = mon + timedelta(days=6)
    last = min(sun, today)
    a, b = mon.isoformat(), last.isoformat()
    n_days = max(0, (last - mon).days + 1)
    one = lambda sql, *args: c.execute(sql, args).fetchone()[0] or 0
    screen = {
        "total": one("SELECT SUM(seconds) FROM screen_daily WHERE date BETWEEN ? AND ?", a, b),
        "pc": one("SELECT SUM(seconds) FROM screen_daily WHERE date BETWEEN ? AND ? AND device LIKE 'pc:%'", a, b),
        "phone": one("SELECT SUM(seconds) FROM screen_daily WHERE date BETWEEN ? AND ? AND device = 'phone'", a, b),
    }
    per_day = {r["date"]: r["v"] for r in c.execute(
        "SELECT date, SUM(seconds) v FROM screen_daily WHERE date BETWEEN ? AND ? GROUP BY date", (a, b))}
    apps = many(c, "SELECT app, SUM(seconds) seconds FROM screen_daily WHERE date BETWEEN ? AND ? "
                   "GROUP BY app ORDER BY seconds DESC LIMIT 8", a, b)
    habits = active_habits(c)
    logs = habit_dates(c, habits, a, b)
    hab = [{"id": h["id"], "name": h["name"], "emoji": h["emoji"], "done": len(logs[h["id"]]),
            "days": [(mon + timedelta(days=i)).isoformat() in logs[h["id"]] if mon + timedelta(days=i) <= last else None
                     for i in range(7)]} for h in habits]
    goals = []
    for g in many(c, "SELECT * FROM screen_goals ORDER BY id"):
        ok = sum(1 for i in range(n_days)
                 if (x := (mon + timedelta(days=i)).isoformat()) in per_day and goal_used(c, g["target"], x) <= g["limit_min"] * 60)
        goals.append({"target": g["target"], "limit_min": g["limit_min"], "ok": ok, "days": sum(1 for i in range(n_days) if (mon + timedelta(days=i)).isoformat() in per_day)})
    return {
        "start": mon.isoformat(), "end": sun.isoformat(), "days": n_days,
        "screen": screen, "screen_days": per_day, "apps": apps,
        "focus": {"count": one("SELECT COUNT(*) FROM pomodoros WHERE date BETWEEN ? AND ?", a, b),
                  "minutes": one("SELECT SUM(minutes) FROM pomodoros WHERE date BETWEEN ? AND ?", a, b)},
        "tasks": {"done": one("SELECT COUNT(*) FROM tasks WHERE done_on BETWEEN ? AND ?", a, b),
                  "created": one("SELECT COUNT(*) FROM tasks WHERE substr(created, 1, 10) BETWEEN ? AND ?", a, b),
                  "titles": [r[0] for r in c.execute("SELECT title FROM tasks WHERE done_on BETWEEN ? AND ? ORDER BY done_on", (a, b))]},
        "habits": hab, "goals": goals,
    } if n_days else {"start": mon.isoformat(), "end": sun.isoformat(), "days": 0}


@app.get("/api/review")
def review(date: str | None = None):
    """Weekly review for the Mon–Sun week containing `date`, plus the previous week for comparison."""
    with db.connect() as c:
        d = parse_date(date, c)
        mon = d - timedelta(days=d.weekday())
        week, prev = week_stats(c, mon), week_stats(c, mon - timedelta(days=7))
        if week["days"] and prev["days"]:
            # time of the same apps in the previous week (not only its own top list)
            pa, pb = prev["start"], (mon - timedelta(days=1)).isoformat()
            for x in week["apps"]:
                x["prev"] = c.execute("SELECT COALESCE(SUM(seconds), 0) FROM screen_daily WHERE date BETWEEN ? AND ? AND app = ?",
                                      (pa, pb, x["app"])).fetchone()[0]
        return {"today": db.logical_today(c).isoformat(), "week": week, "prev": prev}


# ---------------- pomodoro ----------------

class PomodoroIn(BaseModel):
    started: datetime
    minutes: float = Field(gt=0, le=600)
    label: str = Field(default="", max_length=200)
    task_id: int | None = None


@app.post("/api/pomodoros")
def add_pomodoro(p: PomodoroIn):
    with db.connect() as c:
        started = p.started.astimezone() if p.started.tzinfo else p.started
        logical = (started.replace(tzinfo=None) - timedelta(hours=db.day_start_hour(c))).date()
        task_id = p.task_id if p.task_id and c.execute("SELECT 1 FROM tasks WHERE id = ?", (p.task_id,)).fetchone() else None
        cur = c.execute("INSERT INTO pomodoros(date, started, minutes, label, task_id) VALUES (?, ?, ?, ?, ?)",
                        (logical.isoformat(), started.isoformat(timespec="seconds"), round(p.minutes, 2), p.label.strip(), task_id))
        return {"id": cur.lastrowid, "date": logical.isoformat()}


@app.get("/api/pomodoros")
def list_pomodoros(date: str | None = None):
    with db.connect() as c:
        d = parse_date(date, c)
        first = d - timedelta(days=6)
        week = {(first + timedelta(days=i)).isoformat(): {"count": 0, "minutes": 0.0} for i in range(7)}
        for r in c.execute("SELECT date, COUNT(*) n, SUM(minutes) m FROM pomodoros WHERE date BETWEEN ? AND ? GROUP BY date",
                           (first.isoformat(), d.isoformat())):
            week[r["date"]] = {"count": r["n"], "minutes": r["m"]}
        tot = c.execute("SELECT COUNT(*), COALESCE(SUM(minutes), 0) FROM pomodoros").fetchone()
        return {
            "date": d.isoformat(),
            "sessions": many(c, "SELECT * FROM pomodoros WHERE date = ? ORDER BY started", d.isoformat()),
            "week": [{"date": k, **v} for k, v in week.items()],
            "all_time": {"count": tot[0], "minutes": tot[1]},
        }


@app.delete("/api/pomodoros/{pid}")
def delete_pomodoro(pid: int):
    with db.connect() as c:
        c.execute("DELETE FROM pomodoros WHERE id = ?", (pid,))
    return {"ok": True}


# The browser can't be relied on to ring when its tab is in the background or closed, so the server
# (a user service on this computer) also shows a desktop notification when the running timer ends.
_alarm: dict = {"timer": None, "at": None}
_alarm_lock = threading.Lock()


class AlarmIn(BaseModel):
    at: float  # end time, ms since epoch
    title: str = Field(default="Pomodoro", max_length=100)
    body: str = Field(default="", max_length=300)


def desktop_notify(title: str, body: str) -> None:
    try:
        subprocess.Popen(["notify-send", "-a", "Dashboard", "-u", "critical", "-i", "alarm-symbolic",
                          "-h", "string:sound-name:alarm-clock-elapsed", title, body],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if shutil.which("canberra-gtk-play"):
            subprocess.Popen(["canberra-gtk-play", "-i", "alarm-clock-elapsed"],
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except Exception:
        pass


def _cancel_alarm() -> None:
    if _alarm["timer"]:
        _alarm["timer"].cancel()
    _alarm.update(timer=None, at=None)


@app.put("/api/pomodoro/alarm")
def set_alarm(a: AlarmIn):
    if not shutil.which("notify-send"):
        return {"desktop": False}
    with _alarm_lock:
        if _alarm["at"] == a.at:
            return {"desktop": True}
        _cancel_alarm()
        delay = a.at / 1000 - time.time()
        if delay > -5:
            t = threading.Timer(max(0.0, delay), desktop_notify, (a.title, a.body))
            t.daemon = True
            t.start()
            _alarm.update(timer=t, at=a.at)
    return {"desktop": True}


@app.delete("/api/pomodoro/alarm")
def cancel_alarm():
    with _alarm_lock:
        _cancel_alarm()
    return {"ok": True}


# ---------------- weather / settings / status ----------------

@app.get("/api/weather")
def get_weather():
    with db.connect() as c:
        s = db.get_settings(c)
    if not s.get("lat"):
        return {"configured": False}
    city_en = s.get("city_en") or city_in_english(s)
    try:
        return {"configured": True, "city": s["city"], "city_en": city_en, **ext.weather(s["lat"], s["lon"])}
    except Exception as e:
        return {"configured": True, "city": s["city"], "city_en": city_en, "error": e.__class__.__name__}


def city_in_english(s: dict) -> str:
    """English name of the saved city (looked up once and remembered)."""
    try:
        g = ext.geocode(s["city"].split(",")[0])
        name = ext.place_name(g["id"], "en") if g and g.get("id") else None
    except Exception:
        return ""
    if not name:
        return ""
    with db.connect() as c:
        db.set_setting(c, "city_en", name)
    return name


EDITABLE = {"hidden_apps", "day_start_hour", "ics_urls", "aw_urls", "pomo_focus", "pomo_short", "pomo_long", "pomo_every", "pomo_autostart"}


class SettingsIn(BaseModel):
    values: dict[str, str] = {}
    city: str | None = None


@app.get("/api/settings")
def get_settings():
    with db.connect() as c:
        return public_settings(c)


def public_settings(c) -> dict:
    return {k: v for k, v in db.get_settings(c).items() if k not in SECRET_KEYS}


def resnapshot(days: int = 60) -> None:
    """Rebuild saved screen time from ActivityWatch (after un-hiding an app)."""
    with db.connect() as c:
        today = db.logical_today(c)
        for i in range(days):
            snapshot.snapshot_day(c, today - timedelta(days=i))


@app.put("/api/settings")
def put_settings(body: SettingsIn, background: BackgroundTasks):
    with db.connect() as c:
        if "hidden_apps" in body.values:
            norm = lambda v: {a.strip().lower() for a in v.split(",") if a.strip()}
            before, after = db.hidden_apps(c), norm(body.values["hidden_apps"])
            body.values["hidden_apps"] = ",".join(dict.fromkeys(a.strip() for a in body.values["hidden_apps"].split(",") if a.strip()))
            if after - before:
                c.executemany("DELETE FROM screen_daily WHERE lower(app) = ?", [(a,) for a in after - before])
            if before - after:
                background.add_task(resnapshot)
        for k, v in body.values.items():
            if k in EDITABLE:
                db.set_setting(c, k, v.strip())
        if body.city is not None:
            if body.city.strip():
                try:
                    g = ext.geocode(body.city.strip())
                except Exception:
                    raise HTTPException(502, "Не удалось связаться с сервисом погоды")
                if not g:
                    raise HTTPException(404, "Город не найден")
                for k in ("city", "lat", "lon"):
                    db.set_setting(c, k, str(g[k]))
                db.set_setting(c, "city_en", "")  # re-resolved on the next weather request
            else:
                for k in ("city", "lat", "lon"):
                    db.set_setting(c, k, "")
        return public_settings(c)


@app.post("/api/snapshot")
def run_snapshot(days: int = 1):
    out = []
    with db.connect() as c:
        today = db.logical_today(c)
        for i in range(max(1, min(days, 60))):
            d = today - timedelta(days=i)
            ok, errors = snapshot.snapshot_day(c, d)
            out.append({"date": d.isoformat(), "ok": ok, "errors": errors})
    return out


# ---------------- access from other devices ----------------

def lan_ips() -> list[str]:
    ips = set()
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))  # no packet is sent; just picks the outgoing interface
            ips.add(s.getsockname()[0])
    except OSError:
        pass
    return sorted(ip for ip in ips if not ip.startswith("127."))


class AccessIn(BaseModel):
    password: str = Field(default="", max_length=200)


@app.get("/api/access")
def get_access(request: Request):
    with db.connect() as c:
        has = bool(db.get_settings(c).get("access_password"))
    port = request.url.port or 8765
    return {"has_password": has, "local": auth.is_local(request), "urls": [f"http://{ip}:{port}" for ip in lan_ips()]}


@app.put("/api/access")
def put_access(body: AccessIn, request: Request):
    if not auth.is_local(request):
        raise HTTPException(403, "the password can only be changed on the computer itself")
    pw = body.password
    if pw and len(pw) < 6:
        raise HTTPException(400, "Пароль слишком короткий (минимум 6 символов)")
    with db.connect() as c:
        db.set_setting(c, "access_password", auth.hash_password(pw) if pw else "")
    return {"has_password": bool(pw)}


@app.get("/login")
def login_form():
    return auth.login_page()


@app.post("/login")
async def login_submit(request: Request):
    return await auth.login(request)


@app.get("/manifest.webmanifest")
def manifest():
    return JSONResponse({
        "name": "Дашборд", "short_name": "Дашборд", "start_url": "/", "display": "standalone",
        "background_color": "#141619", "theme_color": "#141619",
        "icons": [{"src": "/static/icon.svg", "sizes": "any", "type": "image/svg+xml"}],
    }, media_type="application/manifest+json")


# ---------------- frontend ----------------

class NoCacheStatic(StaticFiles):
    """Always revalidate, so the browser never runs a stale app.js/pomodoro.js after an update."""

    def file_response(self, *args, **kwargs):
        r = super().file_response(*args, **kwargs)
        r.headers["Cache-Control"] = "no-cache"
        return r


app.mount("/static", NoCacheStatic(directory=STATIC), name="static")


@app.get("/api/version")
def version():
    """Changes whenever a frontend file changes: open tabs reload themselves to pick up new code."""
    return {"v": max(int(f.stat().st_mtime) for f in STATIC.iterdir() if f.is_file())}


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html", headers={"Cache-Control": "no-cache"})
