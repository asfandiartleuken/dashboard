"""Import phone ActivityWatch data into the local aw-server.

Syncthing keeps ~/ActivityWatchSync identical to the phone. aw-sync renames the phone's
test.db to sync.db when it opens it, which would (a) fight Syncthing and (b) leave aw-sync
reading a stale file once the phone sends a new test.db. So we copy each peer database into a
private staging dir and run aw-sync there; the Syncthing folder is never modified.
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

SRC = Path(os.environ.get("AW_PHONE_SYNC_DIR", Path.home() / "ActivityWatchSync"))
DST = Path(os.environ.get("AW_STAGING_DIR", Path.home() / ".local/share/aw-sync-staging"))
AW_SYNC = Path.home() / ".local/bin/aw-sync"
OWN_HOST = os.uname().nodename.split(".")[0]


def stage() -> int:
    copied = 0
    for host in SRC.iterdir() if SRC.exists() else []:
        if not host.is_dir() or host.name.startswith(".") or host.name == OWN_HOST:
            continue
        for dev in host.iterdir():
            if not dev.is_dir():
                continue
            src_db = next((dev / n for n in ("sync.db", "test.db") if (dev / n).exists()), None)
            if not src_db:
                continue
            out = DST / host.name / dev.name
            out.mkdir(parents=True, exist_ok=True)
            for side in ("-wal", "-shm"):
                (out / f"sync.db{side}").unlink(missing_ok=True)
            tmp = out / "sync.db.tmp"
            shutil.copy2(src_db, tmp)
            os.replace(tmp, out / "sync.db")
            wal = Path(f"{src_db}-wal")
            if wal.exists():
                shutil.copy2(wal, out / "sync.db-wal")
            copied += 1
    return copied


def main() -> int:
    n = stage()
    print(f"staged {n} peer db(s) into {DST}")
    if not n:
        return 0
    # bare `sync` (no --mode) is the only path that reads the 3-level phone layout
    r = subprocess.run([str(AW_SYNC), "--port", "5600", "--sync-dir", str(DST), "sync"])
    return r.returncode


if __name__ == "__main__":
    sys.exit(main())
