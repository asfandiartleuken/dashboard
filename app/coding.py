"""Daily activity from coding/learning platforms (public data, no login).

Each source returns {date: count}. `date` is the day the platform itself uses for its calendar
(Stepik and LeetCode count in UTC; Codeforces gives exact times, so we use the dashboard's logical day).
  stepik      steps solved per day                  stepik.org/api/user-activities/{id}
  codeforces  distinct problems accepted per day    codeforces.com/api/user.status
  leetcode    submissions per day (profile heatmap) leetcode.com/graphql userCalendar
"""
import json
import re
from datetime import datetime, timedelta, timezone

import httpx

UA = {"User-Agent": "personal-dashboard/1.0"}

SOURCES = {
    "stepik": {"setting": "stepik_user", "profile": "https://stepik.org/users/{}"},
    "codeforces": {"setting": "codeforces_handle", "profile": "https://codeforces.com/profile/{}"},
    "leetcode": {"setting": "leetcode_user", "profile": "https://leetcode.com/u/{}/"},
}


def parse_user(source: str, text: str) -> str:
    """Accept a profile link or a bare id/handle."""
    text = text.strip().rstrip("/")
    if not text:
        return ""
    if source == "stepik":
        m = re.search(r"users/(\d+)", text) or re.fullmatch(r"(\d+)", text)
    elif source == "codeforces":
        m = re.search(r"profile/([\w.\-]+)", text) or re.fullmatch(r"([\w.\-]+)", text)
    else:
        m = re.search(r"leetcode\.com/(?:u/)?([\w\-]+)", text) or re.fullmatch(r"([\w\-]+)", text)
    if not m:
        raise ValueError(text)
    return m.group(1)


def lookup(source: str, user: str) -> str | None:
    """Display name if the account exists (and is public), else None."""
    with httpx.Client(timeout=20, headers=UA) as c:
        if source == "stepik":
            r = c.get(f"https://stepik.org/api/users/{int(user)}")
            if r.status_code == 404:
                return None
            r.raise_for_status()
            return r.json()["users"][0].get("full_name") or user
        if source == "codeforces":
            r = c.get("https://codeforces.com/api/user.info", params={"handles": user})
            j = r.json()
            if j.get("status") != "OK":
                return None
            u = j["result"][0]
            return u["handle"] + (f" · {u['rating']}" if u.get("rating") else "")
        r = c.post("https://leetcode.com/graphql", headers={"Referer": "https://leetcode.com"},
                   json={"query": "query($u:String!){matchedUser(username:$u){username}}", "variables": {"u": user}})
        r.raise_for_status()
        mu = r.json().get("data", {}).get("matchedUser")
        return mu["username"] if mu else None


def fetch(source: str, user: str, day_start_hour: int = 4) -> dict[str, int]:
    with httpx.Client(timeout=30, headers=UA) as c:
        if source == "stepik":
            r = c.get(f"https://stepik.org/api/user-activities/{int(user)}")
            r.raise_for_status()
            pins = r.json()["user-activities"][0]["pins"]  # pins[0] = today (UTC), pins[1] = yesterday, ...
            today = datetime.now(timezone.utc).date()
            return {(today - timedelta(days=i)).isoformat(): int(n) for i, n in enumerate(pins)}

        if source == "codeforces":
            r = c.get("https://codeforces.com/api/user.status", params={"handle": user})
            j = r.json()
            if j.get("status") != "OK":
                raise RuntimeError(j.get("comment", "Codeforces error"))
            solved: dict[str, set] = {}
            first_ok: dict[tuple, str] = {}
            for s in j["result"]:
                if s.get("verdict") != "OK":
                    continue
                p = s.get("problem", {})
                key = (p.get("contestId"), p.get("problemsetName"), p.get("index"), p.get("name"))
                local = datetime.fromtimestamp(s["creationTimeSeconds"]) - timedelta(hours=day_start_hour)
                d = local.date().isoformat()
                # count a problem once, on the first day it was accepted
                if key not in first_ok or d < first_ok[key]:
                    first_ok[key] = d
            for key, d in first_ok.items():
                solved.setdefault(d, set()).add(key)
            return {d: len(ps) for d, ps in solved.items()}

        r = c.post("https://leetcode.com/graphql", headers={"Referer": "https://leetcode.com"},
                   json={"query": "query($u:String!){matchedUser(username:$u){userCalendar{submissionCalendar}}}",
                         "variables": {"u": user}})
        r.raise_for_status()
        mu = r.json().get("data", {}).get("matchedUser")
        if not mu:
            raise RuntimeError("LeetCode user not found")
        cal = json.loads(mu["userCalendar"]["submissionCalendar"] or "{}")
        return {datetime.fromtimestamp(int(ts), timezone.utc).date().isoformat(): int(n) for ts, n in cal.items()}
