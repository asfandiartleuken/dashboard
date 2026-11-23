"use strict";
// Language + theme. Loaded before app.js. Russian is the source language: t("русский текст")
// returns the English string when LANG is "en". Switching language reloads the page.

// ?lang=en / ?theme=dark in the URL are remembered (handy for bookmarks)
(() => {
  const q = new URLSearchParams(location.search);
  try {
    if (["ru", "en"].includes(q.get("lang"))) localStorage.setItem("lang", q.get("lang"));
    if (["light", "dark", "auto"].includes(q.get("theme"))) localStorage.setItem("theme", q.get("theme"));
  } catch {}
})();
const LANG = (() => { try { return localStorage.getItem("lang") === "en" ? "en" : "ru"; } catch { return "ru"; } })();
const LOC = LANG === "en" ? "en-GB" : "ru-RU";
document.documentElement.lang = LANG;

const EN = {
  // nav / header
  "Обзор": "Overview", "Итоги недели": "Weekly review", "итоги недели": "weekly review",
  "новое": "new", "как на прошлой": "same as last week", "эта неделя ещё не началась": "this week hasn't started yet",
  "сравнение с прошлой неделей": "compared with last week (per-day average)", "прошло дней": "days so far",
  "экранное время / день": "screen time / day", "в среднем": "avg", "день": "day", "задач сделано": "tasks done",
  "добавлено": "added", "отметок": "check-ins", "экранное время по дням": "screen time by day",
  "меньше всего": "least", "больше всего": "most", "топ приложений недели": "top apps this week",
  "дн в норме": "days within limit", "сделано за неделю": "done this week", "пока ничего": "nothing yet", "Календарь": "Calendar", "Задачи": "Tasks", "Экранное время": "Screen time",
  "Привычки": "Habits", "Помодоро": "Pomodoro", "Настройки": "Settings", "Дашборд": "Dashboard",
  "Предыдущий день": "Previous day", "Следующий день": "Next day", "Обновить": "Refresh", "Горячие клавиши (?)": "Keyboard shortcuts (?)", "горячие клавиши": "keyboard shortcuts",
  "разделы": "sections", "предыдущий / следующий день": "previous / next day", "сегодня": "today", "новая задача": "new task",
  "новая привычка": "new habit", "обновить данные": "refresh data", "Пробел": "Space",
  "таймер: старт / пауза (в Помодоро)": "timer: start / pause (in Pomodoro)", "убрать фокус / закрыть окно": "leave a field / close a window",
  "эта справка": "this help",
  "Предыдущая неделя": "Previous week", "Следующая неделя": "Next week",
  "язык": "language", "тема": "theme", "светлая": "light", "тёмная": "dark", "авто": "auto", "как в системе": "follow the system",
  "просмотр": "viewing", "до конца года": "left in the year",
  // screen time / apps
  "экранное время": "screen time", "топ приложений": "top apps", "всё": "all", "💻 ноутбук": "💻 laptop",
  "📱 телефон": "📱 phone", "другое": "other", "эта неделя": "this week", "всего": "total",
  "цвета — как в топе приложений": "colors match top apps", "нет данных": "no data", "лимиты": "limits", "лимит": "limit", "мин/день": "min/day",
  "всё экранное время": "all screen time", "задай дневной лимит ниже": "set a daily limit below",
  "превышено": "over the limit", "всё в норме": "all within limits", "телефон обновлён": "phone updated",
  "За этот день данных нет.": "No data for this day.", "Экранное время за 7 дней": "Screen time for 7 days",
  // weather
  "погода": "weather", "сейчас": "now", "условия": "conditions", "макс": "max", "мин": "min",
  "осадки": "precip", "мм": "mm", "ветер до": "wind up to", "м/с": "m/s", "восход": "sunrise", "закат": "sunset",
  "Укажи город в настройках": "Set your city in settings", "Погода недоступна": "Weather unavailable",
  // habits
  "привычки": "habits", "да": "yes", "нет": "no", "+ новая привычка": "+ new habit",
  "Добавь первую привычку ниже — например «спорт», «чтение», «медитация».": "Add your first habit below — e.g. “workout”, “reading”, “meditation”.",
  "Отметить за": "Mark for", "серия": "streak", "меньше": "less", "больше": "more", "фокуса": "of focus", "мин": "min", "отмечается автоматически": "tracked automatically",
  "как отмечать": "how it is tracked", "вручную": "manual", "авто: ≥ N помидоров": "auto: ≥ N pomodoros",
  "авто: ≥ N мин фокуса": "auto: ≥ N min of focus", "авто: ≥ N задач сделано": "auto: ≥ N tasks done",
  "авто: экранное время ≤ N мин": "auto: screen time ≤ N min", "дн": "d",
  // tasks
  "задачи": "tasks", "+ новая задача": "+ new task", "Срок": "Due date", "открыто": "open", "сделано": "done",
  "сегодня": "today", "Удалить": "Delete", "задач нет": "no tasks", "просрочено": "overdue",
  "предстоящие": "upcoming", "без срока": "no due date", "Повтор": "Repeat", "без повтора": "no repeat", "каждый день": "every day",
  "по будням": "weekdays", "каждую неделю": "every week", "каждый месяц": "every month", "помидоров на задачу": "pomodoros on this task", "Запустить помодоро для задачи": "Start a pomodoro for this task",
  // calendar
  "календарь": "calendar", "событий нет": "no events", "весь день": "all day", "ещё": "more",
  "календарь не подключён — добавь iCal-ссылку в настройках": "calendar not connected — add an iCal link in settings",
  // pomodoro
  "фокус": "focus", "перерыв": "break", "длинный перерыв": "long break", "длинный": "long", "каждые": "every",
  "автостарт": "autostart", "до длинного перерыва": "until the long break", "над чем работаешь?": "what are you working on?",
  "Сбросить": "Reset", "старт": "start", "пауза": "pause", "продолжить": "resume",
  "Завершить (засчитать прошедшее время)": "Finish (log the time spent)", "пробел — старт / пауза": "space — start / pause",
  "статистика": "stats", "последние 7 дней": "last 7 days", "сессии сегодня": "today's sessions",
  "фокус сегодня": "focus today", "без названия": "untitled", "пока ни одного — жми старт": "none yet — press start",
  "Сбросить текущий таймер?": "Reset the current timer?", "Помидор готов — время отдохнуть": "Pomodoro done — take a break",
  "Перерыв окончен — за работу": "Break is over — back to work",
  // settings
  "настройки": "settings", "город (для погоды)": "city (for weather)", "например, Алматы": "e.g. Almaty",
  "начало дня, час": "day starts at (hour)", "до этого часа время считается предыдущим днём": "time before this hour counts as the previous day",
  "ссылки на календари (iCal), по одной в строке": "calendar links (iCal), one per line",
  "Google Календарь → настройки календаря → «Секретный адрес в формате iCal»": "Google Calendar → calendar settings → “Secret address in iCal format”",
  "серверы ActivityWatch, по одному в строке": "ActivityWatch servers, one per line",
  "закрыть": "close", "платформы": "platforms", "авто: Codeforces ≥ N задач": "auto: Codeforces ≥ N solved",
  "авто: LeetCode ≥ N посылок": "auto: LeetCode ≥ N submissions", "акт. дней": "active days",
  "ссылка на профиль — активность подтянется в привычку с тем же названием": "profile link — activity feeds the habit with the same name",
  "привычка теперь отмечается автоматически": "the habit is now tracked automatically", "авто: Stepik ≥ N шагов": "auto: Stepik ≥ N steps", "подключён": "connected",
  "ссылка на профиль — активность подтянется в привычку «Stepik»": "profile link — activity feeds the “Stepik” habit",
  "обновить": "update", "подключить": "connect", "привычка «Stepik» теперь отмечается автоматически": "the “Stepik” habit is now tracked automatically", "скрытые приложения, через запятую": "hidden apps, comma-separated",
  "не учитываются в экранном времени": "not counted as screen time", "скрыть приложение": "hide this app",
  "Скрыть из экранного времени": "Hide from screen time", "доступ с телефона": "access from the phone",
  "пароль меняется только на самом ноутбуке": "the password can only be changed on the laptop itself",
  "включён. Откройте на телефоне (в той же Wi-Fi сети)": "on. Open on the phone (same Wi-Fi network)",
  "выключен — задайте пароль, чтобы открывать дашборд с телефона по Wi-Fi": "off — set a password to open the dashboard from the phone over Wi-Fi",
  "новый пароль": "new password", "пароль (мин. 6 символов)": "password (min. 6 characters)", "сменить": "change",
  "включить": "turn on", "выключить": "turn off", "сохранить": "save", "в архив": "archive", "вернуть": "restore", "удалить": "delete",
  "привычек пока нет": "no habits yet", "Удалить привычку вместе со всей историей отметок?": "Delete this habit together with its whole history?",
};
const EN_PLURAL = { "день": ["day", "days"], "помидор": ["pomodoro", "pomodoros"] };

const t = (s) => (LANG === "en" && EN[s]) || s;
const tr = t; // alias for scopes where `t` is a local variable

// translate the static markup once (text nodes, placeholders, titles)
function translatePage() {
  if (LANG !== "en") return;
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode());) {
    const k = n.nodeValue.trim();
    if (k && EN[k]) n.nodeValue = n.nodeValue.replace(k, EN[k]);
  }
  for (const a of ["placeholder", "title"]) {
    document.querySelectorAll(`[${a}]`).forEach((el) => { const v = el.getAttribute(a); if (EN[v]) el.setAttribute(a, EN[v]); });
  }
  document.title = t("Дашборд");
}

// ---------- theme ----------
const getTheme = () => { try { return localStorage.getItem("theme") || "auto"; } catch { return "auto"; } };
function setTheme(th) {
  try { localStorage.setItem("theme", th); } catch {}
  if (th === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = th;
  renderPrefs();
  document.dispatchEvent(new Event("themechange"));
}
// apply immediately (this script is in <head>), so there is no light flash
(() => { const th = getTheme(); if (th !== "auto") document.documentElement.dataset.theme = th; })();
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
  if (getTheme() === "auto") document.dispatchEvent(new Event("themechange"));
});

function setLang(l) {
  if (l === LANG) return;
  try { localStorage.setItem("lang", l); } catch {}
  location.reload();
}

function renderPrefs() {
  const box = document.getElementById("prefs");
  if (!box) return;
  const th = getTheme();
  const b = (attr, val, label, on, title = "") => `<button class="${on ? "on" : ""}" ${attr}="${val}" title="${title}">${label}</button>`;
  box.innerHTML = `
    <div class="prefs-row"><div class="seg" title="${t("язык")}">${b("data-lang", "ru", "RU", LANG === "ru")}${b("data-lang", "en", "EN", LANG === "en")}</div><button class="link" id="keys-btn" title="${t("Горячие клавиши (?)")}">⌨</button></div>
    <div class="seg" title="${t("тема")}">${b("data-theme-set", "light", "☀", th === "light", t("светлая"))}${b("data-theme-set", "dark", "☾", th === "dark", t("тёмная"))}${b("data-theme-set", "auto", t("авто"), th === "auto", t("как в системе"))}</div>`;
}

document.addEventListener("DOMContentLoaded", () => {
  translatePage();
  renderPrefs();
  document.getElementById("prefs")?.addEventListener("click", (e) => {
    const x = e.target.closest("[data-lang],[data-theme-set]");
    if (!x) return;
    if (x.dataset.lang) setLang(x.dataset.lang);
    else setTheme(x.dataset.themeSet);
  });
});
