#!/usr/bin/env bash
# Add the dashboard to the applications menu (./desktop/install.sh --remove to undo)
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
id=io.github.asfandiartleuken.Dashboard
data="${XDG_DATA_HOME:-$HOME/.local/share}"
entry="$data/applications/$id.desktop"
icon="$data/icons/hicolor/scalable/apps/$id.svg"

if [[ "${1:-}" == "--remove" ]]; then
  rm -f "$entry" "$icon"
  echo "Removed"
  exit
fi

/usr/bin/python3 -c 'import gi
for n, v in (("Gtk", "4.0"), ("Adw", "1"), ("WebKit", "6.0")): gi.require_version(n, v)' || {
  echo "Missing libraries. Fedora: sudo dnf install python3-gobject gtk4 libadwaita webkitgtk6.0" >&2
  exit 1
}

mkdir -p "$(dirname "$entry")" "$(dirname "$icon")"
cp "$root/static/icon.svg" "$icon"
cat > "$entry" <<EOF
[Desktop Entry]
Type=Application
Name=Dashboard
Name[ru]=Дашборд
Comment=Tasks, Pomodoro, habits and screen time
Comment[ru]=Задачи, помодоро, привычки и экранное время
Exec=/usr/bin/python3 "$root/desktop/dashboard_app.py"
Icon=$id
Terminal=false
Categories=Office;
Keywords=dashboard;pomodoro;tasks;habits;дашборд;помодоро;задачи;привычки;
StartupNotify=true
StartupWMClass=$id
EOF
update-desktop-database "$(dirname "$entry")" 2>/dev/null || true
echo "Installed: $entry"
