#!/usr/bin/python3
"""Desktop window for the dashboard (GTK 4 + WebKitGTK, system Python).

Starts dashboard.service if the server is not running. Closing the window does not stop the server,
so the Pomodoro notification still arrives.
"""
import json
import os
import subprocess
import urllib.request
from pathlib import Path

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
gi.require_version("WebKit", "6.0")
from gi.repository import Adw, Gio, GLib, Gtk, WebKit  # noqa: E402

APP_ID = "io.github.asfandiartleuken.Dashboard"
URL = f"http://127.0.0.1:{os.environ.get('PORT', '8765')}/"
DATA = Path(GLib.get_user_data_dir()) / "dashboard-app"
CACHE = Path(GLib.get_user_cache_dir()) / "dashboard-app"
STATE = DATA / "window.json"
WAIT_SECONDS = 15


def server_up() -> bool:
    try:
        with urllib.request.urlopen(URL + "manifest.webmanifest", timeout=1) as r:
            return r.status == 200
    except OSError:
        return False


def load_state() -> dict:
    try:
        s = json.loads(STATE.read_text())
        return {"w": int(s["w"]), "h": int(s["h"]), "max": bool(s["max"]), "zoom": float(s["zoom"])}
    except (OSError, ValueError, KeyError, TypeError):
        return {"w": 1280, "h": 860, "max": False, "zoom": 1.0}


class App(Adw.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID)
        self.win = None

    def do_startup(self):
        Adw.Application.do_startup(self)
        for name, keys, fn in (
            ("reload", ["<Ctrl>r", "F5"], self.connect_server),
            ("zoom-in", ["<Ctrl>plus", "<Ctrl>equal"], lambda: self.zoom(0.1)),
            ("zoom-out", ["<Ctrl>minus"], lambda: self.zoom(-0.1)),
            ("zoom-reset", ["<Ctrl>0"], lambda: self.web.set_zoom_level(1.0)),
            ("close", ["<Ctrl>w", "<Ctrl>q"], lambda: self.win.close()),
        ):
            action = Gio.SimpleAction.new(name, None)
            action.connect("activate", lambda _a, _p, fn=fn: fn())
            self.add_action(action)
            self.set_accels_for_action(f"app.{name}", keys)

    def do_activate(self):
        if self.win:  # second launch: focus the window that is already open
            self.win.present()
            return
        state = load_state()
        DATA.mkdir(parents=True, exist_ok=True)
        session = WebKit.NetworkSession.new(str(DATA), str(CACHE))  # keeps localStorage: theme, language, timer
        self.web = WebKit.WebView(network_session=session, vexpand=True)
        self.web.set_zoom_level(state["zoom"])
        self.web.connect("decide-policy", self.on_policy)
        self.web.connect("load-failed", self.on_load_failed)

        retry = Gtk.Button(label="Повторить", halign=Gtk.Align.CENTER, action_name="app.reload")
        retry.add_css_class("pill")
        self.error = Adw.StatusPage(
            icon_name="network-offline-symbolic", title="Сервер дашборда не отвечает",
            description="Логи: journalctl --user -u dashboard", child=retry)
        self.stack = Gtk.Stack()
        self.stack.add_named(Adw.Spinner(), "loading")
        self.stack.add_named(self.web, "web")
        self.stack.add_named(self.error, "error")

        view = Adw.ToolbarView(content=self.stack)
        view.add_top_bar(Adw.HeaderBar())
        self.win = Adw.ApplicationWindow(
            application=self, title="Дашборд", content=view,
            default_width=state["w"], default_height=state["h"], maximized=state["max"])
        self.win.connect("close-request", self.on_close)
        self.win.present()
        self.connect_server()

    def connect_server(self):
        self.stack.set_visible_child_name("loading")
        if server_up():
            self.show_page()
            return
        try:
            subprocess.Popen(["systemctl", "--user", "start", "dashboard.service"])
        except OSError:
            pass
        self.tries = WAIT_SECONDS * 2
        GLib.timeout_add(500, self.poll)

    def poll(self) -> bool:
        if server_up():
            self.show_page()
            return GLib.SOURCE_REMOVE
        self.tries -= 1
        if self.tries > 0:
            return GLib.SOURCE_CONTINUE
        self.stack.set_visible_child_name("error")
        return GLib.SOURCE_REMOVE

    def show_page(self):
        self.stack.set_visible_child_name("web")
        if self.web.get_uri():
            self.web.reload()
        else:
            self.web.load_uri(URL)
        self.web.grab_focus()

    def zoom(self, step: float):
        self.web.set_zoom_level(min(3.0, max(0.5, self.web.get_zoom_level() + step)))

    def on_load_failed(self, _web, _event, _uri, error) -> bool:
        if error.matches(WebKit.NetworkError.quark(), WebKit.NetworkError.CANCELLED):
            return False  # a reload interrupted the previous load
        self.stack.set_visible_child_name("error")
        return True

    def on_policy(self, _web, decision, kind) -> bool:
        """Links that lead outside the dashboard open in the default browser."""
        if kind == WebKit.PolicyDecisionType.RESPONSE:
            return False
        uri = decision.get_navigation_action().get_request().get_uri()
        if uri.startswith((URL, "about:")):
            return False
        decision.ignore()
        if uri.startswith(("http://", "https://", "mailto:")):
            Gtk.UriLauncher.new(uri).launch(self.win, None, None)
        return True

    def on_close(self, win) -> bool:
        w, h = win.get_default_size()
        try:
            STATE.write_text(json.dumps(
                {"w": w, "h": h, "max": win.is_maximized(), "zoom": self.web.get_zoom_level()}))
        except OSError:
            pass
        return False


if __name__ == "__main__":
    GLib.set_prgname(APP_ID)
    GLib.set_application_name("Дашборд")
    App().run(None)
