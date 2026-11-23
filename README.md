# Дашборд продуктивности

Локальный сайт: задачи, помодоро, привычки (годовые сетки), календарь, экранное время (ноутбук и телефон), погода. Работает только на этом компьютере, в интернет ничего не уходит, кроме запросов погоды (Open-Meteo) и календаря (ваша iCal-ссылка).

Адрес: **http://127.0.0.1:8765**

## Как устроено

```
ActivityWatch (ПК, телефон) ─┐
iCal-ссылка Google Календаря ─┼─> FastAPI (app/) ─> SQLite (data/dashboard.db) ─> static/ (страница)
Open-Meteo (погода)          ─┘        ▲
                  systemd-таймер ──────┘  каждую ночь в 04:05 и раз в час сохраняет экранное время
```

- `app/main.py` — API и раздача страницы
- `app/aw.py` — запросы к ActivityWatch (учитывается только время, когда вы были за компьютером: окна пересекаются с AFK)
- `app/snapshot.py` — сохраняет итоги экранного времени за день в SQLite: `.venv/bin/python -m app.snapshot --days 30`
- `app/ext.py` — календарь и погода
- `data/dashboard.db` — все ваши данные; бэкап = копия этого файла

«День» начинается в 4:00 (меняется в настройках): если лёг в 2 ночи, это ещё вчерашний день.

## Управление

```bash
systemctl --user status dashboard            # сервер
systemctl --user restart dashboard           # после изменения кода
journalctl --user -u dashboard -f            # логи
systemctl --user list-timers dashboard-snapshot.timer
systemctl --user status awatcher            # сбор экранного времени
```

## Экранное время: компьютер (Fedora, GNOME, Wayland) — установлено

- `~/.local/bin/awatcher` (v0.4.0, bundle: сервер ActivityWatch + сборщики окон/AFK), сервис `systemd/awatcher.service`
- нужно включённое расширение GNOME **Focused Window D-Bus** (уже стоит)
- веб-интерфейс ActivityWatch: http://localhost:5600
- `systemctl --user status awatcher` · `journalctl --user -u awatcher -f`
- категории приложений для графика: `CATEGORIES` в `app/aw.py`

## Экранное время: телефон (OnePlus 12)

Цепочка: **ActivityWatch (Android ≥0.14)** пишет `sync.db` в папку → **Syncthing** копирует её в `~/ActivityWatchSync`
→ `scripts/aw_pull_phone.py` раз в 15 минут копирует базу телефона в `~/.local/share/aw-sync-staging` (папку Syncthing не трогаем: aw-sync переименовал бы `test.db`) и запускает **aw-sync**, который импортирует её в локальный сервер (бакет `…android…-synced-from-…`)
→ дашборд показывает его как «телефон».

Компьютер:
- Syncthing: `~/.local/bin/syncthing`, сервис `syncthing.service`, интерфейс http://127.0.0.1:8384, папка `aw-sync` = `~/ActivityWatchSync`
- `.stignore` исключает `/fedora` (данные ПК телефону не нужны: Android пока не умеет их забирать)
- `aw-sync` запускается перед каждым снимком (`dashboard-snapshot.service`, таймер каждые 15 мин)
- диагностика: `aw-sync --port 5600 status`

Телефон:
1. ActivityWatch (Google Play / F-Droid), версия ≥ 0.14 → разрешить «Доступ к истории использования».
2. В боковом меню ActivityWatch → Sync → включить, выбрать папку, например `Внутренняя память/ActivityWatchSync`.
3. Syncthing-Fork (Google Play / F-Droid) → добавить устройство по ID компьютера (QR: http://127.0.0.1:8384 → Действия → Показать ID).
4. На компьютере принять устройство и поделиться папкой `aw-sync`; на телефоне принять папку и указать **ту же** папку `ActivityWatchSync`.
5. OnePlus: Настройки → Приложения → ActivityWatch и Syncthing → Батарея → «Без ограничений», иначе система их усыпит.

## Календарь

Google Календарь → ⚙ настройки календаря → «Интеграция календаря» → **Секретный адрес в формате iCal** → вставить в ⚙ дашборда. Можно несколько ссылок.

## Помодоро

Раздел «Помодоро» (`static/pomodoro.js`): фокус / перерыв / длинный перерыв, длительности и автостарт в самом разделе
(хранятся в таблице `settings`, ключи `pomo_*`). Завершённые помидоры пишутся в таблицу `pomodoros` (засчитываются в «логический» день).
Таймер хранит время окончания в `localStorage`, поэтому переживает перезагрузку и синхронизируется между вкладками.

## Added later

- **Backups**: `dashboard-backup.timer` copies the DB daily to `~/.local/share/dashboard-backups/` and keeps 30 copies.
  To restore: `systemctl --user stop dashboard && cp ~/.local/share/dashboard-backups/dashboard-YYYY-MM-DD.db data/dashboard.db && systemctl --user start dashboard`.
- **Git**: a local repository with no remote.
- **Phone data age**: the top apps card shows "📱 N ago". After 12 h without fresh data, a warning appears.
- **Pomodoro ↔ tasks**: the ▶ button on a task starts the timer for that task. The task then shows 🍅 count and minutes.
- **Screen time limits** (Screen time → limits): daily limits for an app, the phone, the laptop or all screen time.
- **Automatic habits**: ≥ N pomodoros, ≥ N focus minutes, ≥ N tasks done, or screen time ≤ N min (counted after the day ends).
- **Weekly review** (`#review`): averages per day compared with the previous week, plus apps, habits, limits and finished tasks.
- **Repeating tasks**: daily, weekdays, weekly or monthly. Ticking one off creates the next copy; unticking removes it.
- **Keyboard**: `1`–`7` switch sections, `←`/`→` change the day, `T` jumps to today, `N` adds a task, `H` adds a habit, `R` refreshes, `?` opens help.
- **Phone access over Wi-Fi**: the server listens on 0.0.0.0:8765. Other devices must log in (Settings → access from the phone).
  Without a password, remote access is off. The traffic is plain HTTP, so use this only on a trusted home network.
- **Hidden apps** (Settings): service apps such as Syncthing-Fork or ActivityWatch are not counted.
  The ⊘ button in top apps hides an app in one click.
