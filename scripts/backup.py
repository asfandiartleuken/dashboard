"""Daily backup of the dashboard database (consistent copy via the SQLite backup API).

Keeps the last KEEP daily copies in ~/.local/share/dashboard-backups (outside the project folder,
so deleting the project does not take the backups with it).
"""
import os
import sqlite3
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = Path(os.environ.get("DASHBOARD_DB", ROOT / "data" / "dashboard.db"))
OUT = Path(os.environ.get("DASHBOARD_BACKUP_DIR", Path.home() / ".local/share/dashboard-backups"))
KEEP = int(os.environ.get("DASHBOARD_BACKUP_KEEP", "30"))


def main() -> int:
    if not DB.exists():
        print(f"no database at {DB}", file=sys.stderr)
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    dst = OUT / f"dashboard-{date.today().isoformat()}.db"
    tmp = dst.with_suffix(".tmp")
    src = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
    out = sqlite3.connect(tmp)
    with out:
        src.backup(out)
    ok = out.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
    out.close(); src.close()
    if not ok:
        tmp.unlink(missing_ok=True)
        print("backup failed integrity check", file=sys.stderr)
        return 1
    os.replace(tmp, dst)
    old = sorted(OUT.glob("dashboard-*.db"))[:-KEEP]
    for p in old:
        p.unlink()
    print(f"backup: {dst} ({dst.stat().st_size // 1024} KB), removed {len(old)} old")
    return 0


if __name__ == "__main__":
    sys.exit(main())
