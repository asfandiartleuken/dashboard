# Productivity dashboard

A self-hosted personal dashboard for one person on one Linux machine. It brings together tasks, a Pomodoro timer, habits with yearly grids, your calendar, laptop and phone screen time, and the weather. The interface is available in Russian and English.

Everything runs locally. All data stays in one SQLite file on your machine. Only two kinds of request go out: weather from Open-Meteo and your calendar's iCal link. Codeforces, LeetCode and Stepik are fetched only if you connect them.

## Features

- **Tasks**: due dates, repeating tasks (daily, weekdays, weekly, monthly), and a ▶ button that starts a Pomodoro for the task.
- **Pomodoro**: focus, short break and long break, with adjustable lengths and autostart. When the timer ends you get a desktop notification and a sound, even if the tab is in the background or closed. Statistics are kept per day and per week.
- **Habits**: GitHub-style yearly grids. Habits can also be filled in automatically: ≥ N pomodoros, ≥ N focus minutes, ≥ N tasks done, screen time ≤ N minutes, or activity on Codeforces, LeetCode or Stepik.
- **Screen time**: laptop and phone time from [ActivityWatch](https://activitywatch.net), grouped by app and category. You can set daily limits and hide apps you don't want counted.
- **Calendar**: one or more iCal links, for example the secret address of a Google Calendar.
- **Weekly review**: daily averages compared with the previous week, plus habits, limits and finished tasks.
- **Logical day**: the day starts at 4:00 by default, so going to bed at 2 a.m. still counts as the previous day.
- **Keyboard**: `1`–`7` switch sections, `←`/`→` change the day, `T` goes to today, `N` adds a task, `H` adds a habit, `Space` starts or pauses the timer, `?` opens help.
- **Phone access over Wi-Fi**: other devices on the LAN have to log in with a password.

## How it works

```
ActivityWatch (laptop, phone) ─┐
iCal calendar links            ─┼─> FastAPI (app/) ─> SQLite (data/dashboard.db) ─> static/ (plain JS page)
Open-Meteo, coding platforms   ─┘        ▲
               systemd timers ───────────┘  screen-time snapshots every 15 min, daily DB backup
```

| Path | What it does |
|---|---|
| `app/main.py` | API and static file serving |
| `app/aw.py` | ActivityWatch queries. Only active time counts: window events are intersected with AFK. App categories are in `CATEGORIES`. |
| `app/snapshot.py` | Saves daily screen-time totals to SQLite: `.venv/bin/python -m app.snapshot --days 30` |
| `app/ext.py` | Calendar and weather |
| `app/coding.py` | Daily activity from Codeforces, LeetCode and Stepik (public data, no login) |
| `app/auth.py` | Password login for devices other than localhost |
| `static/` | The page: `app.js`, `pomodoro.js`, `review.js`, `i18n.js` |
| `desktop/` | Desktop app window and its installer |
| `scripts/` | Phone data import and DB backup |
| `systemd/` | User units for the server, snapshots, backups, ActivityWatch and Syncthing |

## Requirements

- Linux with systemd. It was developed on Fedora with GNOME on Wayland.
- Python 3.11 or newer.
- Optional: ActivityWatch for screen time, and `notify-send` (libnotify) for timer notifications.

## Install

```bash
git clone https://github.com/asfandiartleuken/dashboard.git ~/dashboard
cd ~/dashboard
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
./run.sh            # http://127.0.0.1:8765
```

To run it in the background as a user service:

```bash
mkdir -p ~/.config/systemd/user
cp systemd/dashboard*.service systemd/dashboard*.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now dashboard dashboard-snapshot.timer dashboard-backup.timer
```

The units expect the repository at `~/dashboard`. If you put it somewhere else, edit the paths in the units. `dashboard.service` listens on `0.0.0.0` so that the phone can reach it. To keep the dashboard on this machine only, remove the `HOST` line.

### Desktop app

To open the dashboard as a regular app with its own window and icon instead of a browser tab:

```bash
./desktop/install.sh            # --remove to undo
```

Then find "Dashboard" in the applications menu. It needs the system packages `python3-gobject`, `gtk4`, `libadwaita` (1.6+) and `webkitgtk6.0`. The app starts `dashboard.service` if it isn't running. `Ctrl` `+`/`-` zooms, `Ctrl+R` reloads.

Useful commands:

```bash
systemctl --user restart dashboard          # after changing the code
journalctl --user -u dashboard -f           # logs
systemctl --user list-timers 'dashboard*'
```

The data lives in `data/dashboard.db`. A backup is just a copy of that file. `dashboard-backup.timer` copies it every day to `~/.local/share/dashboard-backups/` and keeps 30 copies.

## Screen time: laptop

Run any ActivityWatch server on port 5600. On GNOME Wayland, [awatcher](https://github.com/2e3s/awatcher) works well. It bundles the server with window and AFK watchers, and needs the GNOME extension **Focused Window D-Bus**. `systemd/awatcher.service` expects the binary at `~/.local/bin/awatcher`.

## Screen time: Android phone

The chain works like this. **ActivityWatch for Android** (≥ 0.14) writes its database to a sync folder. **Syncthing** copies that folder to `~/ActivityWatchSync`. Every 15 minutes, `scripts/aw_pull_phone.py` copies the phone database to a staging folder and runs **aw-sync**, which imports it into the local ActivityWatch server. The dashboard then shows it as "phone".

1. On the phone, install ActivityWatch and allow usage access. Turn on Sync in its menu and choose a folder, for example `ActivityWatchSync`.
2. Install Syncthing on both devices. Share that folder between them, and on the laptop set its path to `~/ActivityWatchSync`. You can change the folder paths with the `AW_PHONE_SYNC_DIR` and `AW_STAGING_DIR` environment variables.
3. Put the `aw-sync` binary from ActivityWatch at `~/.local/bin/aw-sync`.
4. Turn off battery optimisation for ActivityWatch and Syncthing on the phone. Otherwise Android will put them to sleep.

## Calendar

In Google Calendar, open the calendar's settings, then *Integrate calendar*, and copy the **Secret address in iCal format**. Paste it into the dashboard settings (⚙). You can add several links.

## Security

- Without a password set in settings, the dashboard refuses every request that doesn't come from localhost.
- With a password, other devices log in and get a signed session cookie. The traffic is plain HTTP, so use this only on a trusted home network, or put it behind a reverse proxy with TLS.
- Secret settings, such as the password hash and the session key, are never sent to the page.

## License

MIT, see [LICENSE](LICENSE).
