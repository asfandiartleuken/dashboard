"""Password protection for access from other devices (e.g. the phone over Wi-Fi).

Requests from this computer (loopback) are always allowed. Anything else needs a session cookie
obtained on /login with the password set in the dashboard settings. Without a password, remote
access is refused entirely.
"""
import asyncio
import hashlib
import hmac
import html
import secrets
import time

from fastapi import Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

from . import db

COOKIE = "dash_session"
SESSION_DAYS = 90
LOCAL = {"127.0.0.1", "::1", "localhost", "testclient"}  # testclient = FastAPI TestClient (peer address, cannot be spoofed)
PUBLIC = {"/login", "/manifest.webmanifest", "/static/icon.svg"}
_fails: dict[str, list[float]] = {}  # ip -> recent failed login times


def hash_password(pw: str) -> str:
    salt = secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 300_000).hex()
    return f"pbkdf2$300000${salt}${h}"


def check_password(pw: str, stored: str) -> bool:
    try:
        _, it, salt, h = stored.split("$")
        got = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), int(it)).hex()
        return hmac.compare_digest(got, h)
    except ValueError:
        return False


def _secret(c) -> str:
    s = db.get_settings(c).get("session_secret")
    if not s:
        s = secrets.token_hex(32)
        db.set_setting(c, "session_secret", s)
    return s


def _sign(c, expires: int) -> str:
    # bound to the current password hash: changing the password logs every device out
    key = (_secret(c) + db.get_settings(c).get("access_password", "")).encode()
    return f"{expires}.{hmac.new(key, str(expires).encode(), hashlib.sha256).hexdigest()}"


def _valid(c, token: str | None) -> bool:
    if not token or "." not in token:
        return False
    exp = token.split(".", 1)[0]
    return exp.isdigit() and int(exp) > time.time() and hmac.compare_digest(token, _sign(c, int(exp)))


def is_local(request: Request) -> bool:
    return (request.client.host if request.client else "") in LOCAL


PAGE = """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Дашборд · вход</title><link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="#141619">
<style>
:root {{ --bg:#fafafa; --card:#fff; --text:#2b2b2b; --muted:#8a8a8a; --line:#ececec; --bad:#c94a4a; color-scheme: light; }}
@media (prefers-color-scheme: dark) {{ :root {{ --bg:#141619; --card:#1c1f23; --text:#e3e5e8; --muted:#8e959e; --line:#2b3036; --bad:#e06a6a; color-scheme: dark; }} }}
body {{ margin:0; min-height:100vh; display:grid; place-items:center; background:var(--bg); color:var(--text);
  font:14px/1.5 "Source Code Pro", ui-monospace, monospace; padding:16px; box-sizing:border-box; }}
form {{ background:var(--card); border:1px solid var(--line); border-radius:12px; padding:26px; width:min(340px,100%); box-sizing:border-box; }}
h1 {{ font-size:18px; margin:0 0 4px; }} p {{ color:var(--muted); font-size:12px; margin:0 0 18px; }}
input, button {{ font:inherit; width:100%; box-sizing:border-box; border-radius:8px; padding:10px 12px; }}
input {{ border:1px solid var(--line); background:var(--bg); color:inherit; margin-bottom:12px; }}
button {{ border:0; background:var(--text); color:var(--bg); cursor:pointer; }}
.err {{ color:var(--bad); font-size:12px; margin:-4px 0 12px; }}
</style></head><body>{body}</body></html>"""


def login_page(error: str = "") -> HTMLResponse:
    err = f'<div class="err">{html.escape(error)}</div>' if error else ""
    body = f"""<form method="post" action="/login">
<h1>дашборд</h1><p>вход с другого устройства · sign in from another device</p>
<input type="password" name="password" placeholder="пароль / password" autofocus required autocomplete="current-password">{err}
<button>войти / sign in</button></form>"""
    return HTMLResponse(PAGE.format(body=body), status_code=401 if error else 200)


def disabled_page() -> HTMLResponse:
    body = """<form><h1>доступ закрыт</h1><p>Задайте пароль в настройках дашборда на ноутбуке
(Настройки → доступ с телефона), затем обновите эту страницу.<br><br>
Remote access is off: set a password in the dashboard settings on the laptop.</p></form>"""
    return HTMLResponse(PAGE.format(body=body), status_code=403)


async def middleware(request: Request, call_next):
    if is_local(request):
        return await call_next(request)
    path = request.url.path
    with db.connect() as c:
        has_pw = bool(db.get_settings(c).get("access_password"))
        ok = has_pw and _valid(c, request.cookies.get(COOKIE))
    if ok or (path in PUBLIC and has_pw):
        return await call_next(request)
    if not has_pw:
        return disabled_page() if not path.startswith("/api/") else JSONResponse({"detail": "remote access disabled"}, 403)
    if path.startswith("/api/"):
        return JSONResponse({"detail": "login required"}, 401)
    return RedirectResponse("/login", 303)


async def login(request: Request):
    ip = request.client.host if request.client else "?"
    now = time.time()
    recent = [t for t in _fails.get(ip, []) if now - t < 600]
    if len(recent) >= 5:
        return login_page("Слишком много попыток, подождите 10 минут / too many attempts, wait 10 minutes")
    form = await request.form()
    with db.connect() as c:
        stored = db.get_settings(c).get("access_password", "")
        if stored and check_password(str(form.get("password", "")), stored):
            _fails.pop(ip, None)
            exp = int(now) + SESSION_DAYS * 86400
            r = RedirectResponse("/", 303)
            r.set_cookie(COOKIE, _sign(c, exp), max_age=SESSION_DAYS * 86400, httponly=True, samesite="lax")
            return r
    _fails[ip] = recent + [now]
    await asyncio.sleep(1)
    return login_page("Неверный пароль / wrong password")
