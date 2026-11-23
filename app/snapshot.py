"""Save per-day screen-time totals into SQLite, so history survives ActivityWatch cleanup.

Run nightly:  python -m app.snapshot            (yesterday + today)
Backfill:     python -m app.snapshot --days 30
"""
import argparse
import sys
from datetime import date, datetime, timedelta

from . import aw, db


def snapshot_day(c, d: date) -> tuple[bool, list[str]]:
    start, end = db.day_bounds(c, d)
    urls = db.split_urls(db.get_settings(c).get("aw_urls", ""))
    data, errors = aw.screen_for_period(urls, start, end)
    if not data:
        return False, errors
    hidden = db.hidden_apps(c)
    for device, apps in data.items():
        # Replace only devices we actually got data for; an offline phone keeps its old numbers.
        c.execute("DELETE FROM screen_daily WHERE date = ? AND device = ?", (d.isoformat(), device))
        c.executemany(
            "INSERT INTO screen_daily(date, device, app, seconds) VALUES (?, ?, ?, ?)",
            [(d.isoformat(), device, app, secs) for app, secs in apps.items() if secs >= 1 and app.lower() not in hidden],
        )
    db.set_setting(c, "last_snapshot", datetime.now().isoformat(timespec="seconds"))
    return True, errors


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--days", type=int, default=2, help="how many days back, including today")
    args = p.parse_args()
    db.init()
    ok_any = False
    with db.connect() as c:
        today = db.logical_today(c)
        for i in range(args.days):
            d = today - timedelta(days=i)
            ok, errors = snapshot_day(c, d)
            ok_any |= ok
            print(f"{d}: {'ok' if ok else 'нет данных'}", *errors, sep="\n  ")
    return 0 if ok_any else 1


if __name__ == "__main__":
    sys.exit(main())
