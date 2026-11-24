"use strict";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = {
  date: null, today: null, day: null, week: null, weekEnd: null,
  year: null, yearData: null,
  month: null, metric: "habits",
  device: (() => { try { return localStorage.getItem("device") || "all"; } catch { return "all"; } })(),
  view: "overview",
  settings: {},
};

const APP_COLORS = ["#2e8b57", "#3a78c2", "#6c63c7", "#9a6bbf", "#c75b95", "#d0803a", "#c9a227", "#3f9c8f", "#7d8b99", "#a3734c", "#5f9a3a", "#b5524e"];
const MONTHS = LANG === "en" ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  : ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const VIEW_METRIC = { activity: "screen", calendar: "habits" };

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = res.statusText;
    try { const j = await res.json(); msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail); } catch {}
    throw new Error(msg);
  }
  return res.json();
}

// ---------- helpers ----------
const parseD = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fmtD = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const addDays = (s, n) => { const d = parseD(s); d.setDate(d.getDate() + n); return fmtD(d); };
const dur = (sec) => {
  if (sec < 60) return `${Math.round(sec)}s`;
  const m = Math.round(sec / 60);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};
const plural = (n, a, b, c) => {
  if (LANG === "en") { const e = EN_PLURAL[a]; return e ? e[n === 1 ? 0 : 1] : a; }
  const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? b : c; };
// hours since the newest phone event (only known when viewing today)
const PHONE_STALE_H = 12;
const phoneAgeH = () => (state.day?.phone_last ? (Date.now() - new Date(state.day.phone_last)) / 36e5 : null);
const ago = (h, bare = false) => {
  const [n, u] = h < 1 ? [Math.max(1, Math.round(h * 60)), LANG === "en" ? "min" : "мин"]
    : h < 48 ? [Math.round(h), LANG === "en" ? "h" : "ч"] : [Math.round(h / 24), LANG === "en" ? "d" : "дн"];
  return bare ? `${n} ${u}` : LANG === "en" ? `${n} ${u} ago` : `${n} ${u} назад`;
};
const sundayOf = (s) => { const d = parseD(s); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return fmtD(d); };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const season = (m) => (m <= 1 || m === 11 ? "❄" : m <= 4 ? "✿" : m <= 7 ? "☀" : "🍂");

// ---------- loading ----------
async function load() {
  const q = state.date ? `?date=${state.date}` : "";
  const day = await api(`/api/day${q}`);
  Object.assign(state, { day, today: day.today, date: day.date });
  const year = Number(day.date.slice(0, 4));
  if (!state.year) state.year = year;
  if (!state.month) state.month = day.date.slice(0, 7);
  if (!state.weekEnd) state.weekEnd = sundayOf(day.date);
  const [week, yearData] = await Promise.all([api(`/api/week?date=${state.weekEnd}&device=${state.device}`), api(`/api/habits/year?year=${state.year}`)]);
  state.week = week; state.yearData = yearData;
  render();
  if (!$("#c-month").hidden) loadMonth();
}

function render() {
  const d = state.day;
  const dt = parseD(d.date);
  $("#h-date").textContent = cap(dt.toLocaleDateString(LOC, { weekday: "long", day: "numeric", month: "long" }));
  $("#h-season").textContent = season(dt.getMonth());
  const now = new Date();
  const left = Math.round((new Date(now.getFullYear(), 11, 31) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
  const rel = d.date === d.today ? "" : ` · ${t("просмотр")}: ${dt.toLocaleDateString(LOC)}`;
  $("#h-sub").textContent = LANG === "en"
    ? `${now.getFullYear()} · ${left} ${plural(left, "день")} ${t("до конца года")}${rel}`
    : `${now.getFullYear()} · до конца года ${left} ${plural(left, "день", "дня", "дней")}${rel}`;
  $("#date-short").textContent = dt.toLocaleDateString(LOC, { day: "numeric", month: "short", year: "numeric" }).replace(/\s*г\.$/, "");
  $("#date-input").value = d.date;
  $("#date-input").max = d.today;
  $("#next").disabled = d.date >= d.today;

  const errs = $("#errors");
  const msgs = [...d.errors];
  const age = phoneAgeH();
  if (age != null && age >= PHONE_STALE_H) {
    msgs.push(LANG === "en"
      ? `📱 phone data hasn't updated for ${ago(age)} — check ActivityWatch (Sync) and Syncthing on the phone`
      : `📱 данные с телефона не обновлялись ${ago(age, true)} — проверьте ActivityWatch (Sync) и Syncthing на телефоне`);
  }
  errs.hidden = !msgs.length;
  errs.innerHTML = msgs.map(esc).join("<br>");

  buildColors();
  renderActivity(); renderApps(); renderGoals(); renderHabits(); renderTasks(); renderEvents();
}

// ---------- activity chart (Mon–Sun week, stacked by category) ----------
async function shiftWeek(n) {
  state.weekEnd = addDays(state.weekEnd, 7 * n);
  state.week = await api(`/api/week?date=${state.weekEnd}&device=${state.device}`);
  buildColors();
  renderActivity(); renderApps();
}

const DEVICES = [["all", t("всё")], ["pc", t("💻 ноутбук")], ["phone", t("📱 телефон")]];
const devTabs = () => DEVICES.map(([k, l]) => `<button class="${k === state.device ? "on" : ""}" data-dev="${k}">${l}</button>`).join("");

async function setDevice(dev) {
  state.device = dev;
  try { localStorage.setItem("device", dev); } catch {}
  state.week = await api(`/api/week?date=${state.weekEnd}&device=${dev}`);
  buildColors();
  renderActivity(); renderApps();
  if (!$("#c-month").hidden && state.metric === "screen") loadMonth();
}

let OTHER_COLOR = "#cfd3d8";

// apps of the viewed day for the selected device: [[app, seconds, "pc"|"phone"], ...] sorted desc
function dayApps() {
  const devs = state.day.screen.devices;
  const keys = Object.keys(devs).filter((k) =>
    state.device === "all" || (state.device === "phone" ? k === "phone" : k.startsWith("pc:")));
  const merged = {};
  for (const k of keys) for (const [a, s] of devs[k].apps) {
    const id = `${a}\u0000${k === "phone" ? "phone" : "pc"}`;
    merged[id] = (merged[id] || 0) + s;
  }
  const list = Object.entries(merged).map(([id, s]) => { const [a, k] = id.split("\u0000"); return [a, s, k]; })
    .sort((a, b) => b[1] - a[1]);
  return { list, total: keys.reduce((s, k) => s + devs[k].total, 0) };
}

// one colour per app, shared by the week chart and the top-apps list:
// ranked by time over the shown week (+ the viewed day), top N get palette colours, the rest is "другое"
function buildColors() {
  OTHER_COLOR = getComputedStyle(document.documentElement).getPropertyValue("--other-app").trim() || OTHER_COLOR;
  const tot = {};
  for (const w of state.week) for (const [a, s] of Object.entries(w.apps)) tot[a] = (tot[a] || 0) + s;
  for (const [a, s] of dayApps().list) tot[a] = (tot[a] || 0) + s;
  state.colors = {};
  Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, APP_COLORS.length)
    .forEach(([a], i) => { state.colors[a] = APP_COLORS[i]; });
}
const colorOf = (a) => state.colors[a] || OTHER_COLOR;

function renderActivity() {
  $("#act-dev").innerHTML = devTabs();
  const first = parseD(state.week[0].date), last = parseD(state.week[6].date);
  const fmt = (d, withMonth) => d.toLocaleDateString(LOC, withMonth ? { day: "numeric", month: "short" } : { day: "numeric" });
  const range = first.getMonth() === last.getMonth() ? `${fmt(first)}–${fmt(last, true)}` : `${fmt(first, true)} – ${fmt(last, true)}`;
  const weekTotal = state.week.reduce((s, w) => s + Object.values(w.apps).reduce((a, v) => a + v, 0), 0);
  const thisWeek = state.weekEnd === sundayOf(state.today);
  $("#act-sub").textContent = `${thisWeek ? t("эта неделя") : range} · ${dur(weekTotal)}`;
  $("#act-sub").title = range;
  $("#week-next").disabled = state.weekEnd >= sundayOf(state.today);
  $("#act-legend").innerHTML = `<span>${t("цвета — как в топе приложений")}</span><span><i style="background:${OTHER_COLOR}"></i>${t("другое")}</span>`;
  const week = state.week;
  const totals = week.map((w) => Object.values(w.apps).reduce((s, v) => s + v, 0) / 3600);
  const maxH = Math.max(2, Math.ceil(Math.max(...totals) / 2) * 2);
  const W = 320, H = 230, L = 26, B = 22, T = 6;
  const ch = H - B - T, cw = W - L;
  const slot = cw / 7, bw = slot * 0.62;
  let svg = "";
  for (let i = 0; i <= 4; i++) {
    const v = (maxH / 4) * i, y = T + ch - (v / maxH) * ch;
    svg += `<line class="grid" x1="${L}" x2="${W}" y1="${y}" y2="${y}"/><text x="0" y="${y + 3.5}">${+v.toFixed(1)}h</text>`;
  }
  week.forEach((w, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    if (w.date === state.date) svg += `<rect class="sel-day" x="${L + slot * i + 2}" y="${T}" width="${slot - 4}" height="${ch}" rx="3"/>`;
    const dayTip = `${parseD(w.date).toLocaleDateString(LOC, { weekday: "short", day: "numeric", month: "short" })} · ${t("всего")} ${dur(totals[i] * 3600)}`;
    const clickable = w.date <= state.today;
    // background hit-area first, so the coloured segments on top get their own hover
    if (clickable) svg += `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${ch}" fill="transparent" data-bar="${w.date}" data-tip="${esc(dayTip)}" style="cursor:pointer"/>`;
    let y = T + ch;
    const ranked = Object.entries(w.apps).filter(([a]) => state.colors[a]).sort((a, b) => b[1] - a[1]);
    const other = Object.entries(w.apps).filter(([a]) => !state.colors[a]).reduce((s, [, v]) => s + v, 0);
    for (const [a, sec, c] of [...ranked.map(([a, v]) => [a, v, state.colors[a]]), [t("другое"), other, OTHER_COLOR]]) {
      const h = (sec / 3600 / maxH) * ch;
      if (h <= 0.3) { y -= Math.max(0, h); continue; }
      y -= h;
      svg += `<rect class="seg" x="${x}" y="${y}" width="${bw}" height="${h}" fill="${c}" stroke="var(--card)" stroke-width="0.4"
        data-bar="${w.date}" data-tip="${esc(a)} · ${dur(sec)}" data-tip-color="${c}" style="cursor:pointer"/>`;
    }
    const lbl = parseD(w.date).toLocaleDateString(LOC, { weekday: "short" }) + " " + parseD(w.date).getDate();
    svg += `<text x="${L + slot * i + slot / 2}" y="${H - 5}" text-anchor="middle">${lbl}</text>`;
  });
  $("#act-chart").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t("Экранное время за 7 дней")}">${svg}</svg>`;
}

// ---------- top apps ----------

function renderApps() {
  $("#apps-tabs").innerHTML = devTabs();
  const { list, total } = dayApps();
  const apps = list.slice(0, 12);
  if (!apps.length) {
    $("#apps-sub").textContent = t("нет данных");
    $("#apps-bar").innerHTML = "";
    $("#apps").innerHTML = `<li class="hint">${t("За этот день данных нет.")}</li>`;
    return;
  }
  const age = phoneAgeH();
  $("#apps-sub").textContent = `${t("всего")} ${dur(total)}` + (age != null && state.device !== "pc" ? ` · 📱 ${ago(age)}` : "");
  $("#apps-sub").title = age != null ? `${t("телефон обновлён")}: ${new Date(state.day.phone_last).toLocaleString(LOC)}` : "";
  $("#apps-bar").innerHTML = apps.map(([a, s]) =>
    `<i style="width:${(s / total * 100).toFixed(2)}%;background:${colorOf(a)}" data-tip="${esc(a)} · ${dur(s)}" data-tip-color="${colorOf(a)}"></i>`).join("");
  const showDev = state.device === "all";
  $("#apps").innerHTML = apps.map(([a, s, k]) => `<li>
    <i class="sq" style="background:${colorOf(a)}"></i>
    <button class="x hide-app" data-hide-app="${esc(a)}" title="${t("скрыть приложение")}">⊘</button>
    <span class="name" title="${esc(a)}">${esc(a)}${showDev ? ` <span class="dev">${k === "phone" ? "📱" : "💻"}</span>` : ""}</span>
    ${(() => { const g = goalForApp(a); return g ? `<span class="val ${s > g.limit_min * 60 ? "over" : ""}" title="${t("лимит")} ${dur(g.limit_min * 60)}">${dur(s)} <small>/ ${dur(g.limit_min * 60)}</small></span>` : `<span class="val">${dur(s)}</span>`; })()}</li>`).join("");
}

// ---------- screen time goals (daily limits) ----------
const goalName = (tg) => tg === "all" ? t("всё экранное время") : tg === "phone" ? t("📱 телефон") : tg === "pc" ? t("💻 ноутбук") : tg.slice(4);
const goalForApp = (a) => (state.day.goals || []).find((g) => g.target === `app:${a}`);

function renderGoals() {
  const goals = state.day.goals || [];
  const over = goals.filter((g) => g.used > g.limit_min * 60).length;
  $("#goals-sub").textContent = !goals.length ? t("задай дневной лимит ниже")
    : over ? `${t("превышено")}: ${over} / ${goals.length}` : `${t("всё в норме")} ✓`;
  $("#goals").innerHTML = goals.map((g) => {
    const lim = g.limit_min * 60, pct = Math.min(100, (g.used / lim) * 100), bad = g.used > lim;
    const color = g.target.startsWith("app:") ? colorOf(g.target.slice(4)) : "var(--c-browsing)";
    const dots = g.days.map((x) => `<i class="${x.ok == null ? "" : x.ok ? "ok" : "bad"}" title="${parseD(x.date).toLocaleDateString(LOC, { weekday: "short", day: "numeric" })}${x.used != null ? " · " + dur(x.used) : ""}"></i>`).join("");
    return `<li>
      <div class="goal-top"><i class="sq" style="background:${color}"></i><span class="grow">${esc(goalName(g.target))}</span>
        <span class="val ${bad ? "over" : ""}">${dur(g.used)} / ${dur(lim)}</span>
        <button class="x" data-del-goal="${g.id}" title="${t("Удалить")}">×</button></div>
      <div class="gbar"><i class="${bad ? "over" : ""}" style="width:${pct}%"></i></div>
      <div class="gdays" title="${t("последние 7 дней")}">${dots}</div></li>`;
  }).join("");
  const apps = [...new Set([...dayApps().list.map(([a]) => a), ...Object.keys(state.colors)])].slice(0, 30);
  const keep = $("#goal-target").value;
  $("#goal-target").innerHTML = [["all", goalName("all")], ["phone", goalName("phone")], ["pc", goalName("pc")]]
    .concat(apps.map((a) => [`app:${a}`, a])).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("");
  if (keep) $("#goal-target").value = keep;
}

// ---------- weather ----------
async function loadWeather() {
  try {
    const w = await api("/api/weather");
    if (!w.configured) {
      $("#wx-title").textContent = t("погода");
      $("#wx").innerHTML = `<span class="hint">${t("Укажи город в настройках")}</span>`;
      return;
    }
    $("#wx-title").textContent = `${t("погода")} · ${((LANG === "en" && w.city_en) || w.city || "").split(",")[0].toLowerCase()}`;
    if (w.error) { $("#wx").innerHTML = `<span class="hint">${t("Погода недоступна")}</span>`; return; }
    const d0 = w.days[0];
    const cell = (l, v) => `<div><small>${l}</small><b>${v}</b></div>`;
    $("#wx").innerHTML = [
      cell(t("сейчас"), `${w.icon} ${w.temp}°C`),
      cell(t("условия"), esc(((LANG === "en" && w.text_en) || w.text).toLowerCase())),
      cell(t("макс"), `${d0.max}°C`),
      cell(t("мин"), `${d0.min}°C`),
      cell(t("осадки"), `${w.precip_mm ?? 0} ${t("мм")}`),
      cell(t("ветер до"), `${w.wind_max} ${t("м/с")}`),
      cell(t("восход"), w.sunrise),
      cell(t("закат"), w.sunset),
    ].join("");
  } catch { $("#wx").innerHTML = `<span class="hint">${t("Погода недоступна")}</span>`; }
}

// ---------- habits: one year grid per habit ----------
const autoRule = (h) => {
  const v = h.auto_value;
  switch (h.auto_kind) {
    case "pomos": return LANG === "en" ? `≥ ${v} pomodoros` : `≥ ${v} 🍅`;
    case "focus_min": return `≥ ${dur(v * 60)} ${t("фокуса")}`;
    case "tasks": return LANG === "en" ? `≥ ${v} tasks done` : `≥ ${v} ${plural(v, "задача", "задачи", "задач")}`;
    case "screen_max": return `${goalName(h.auto_target || "all")} ≤ ${dur(v * 60)}`;
    case "stepik": return LANG === "en" ? `Stepik ≥ ${v} step${v === 1 ? "" : "s"}` : `Stepik ≥ ${v} ${plural(v, "шаг", "шага", "шагов")}`;
    case "codeforces": return LANG === "en" ? `Codeforces ≥ ${v} solved` : `Codeforces ≥ ${v} ${plural(v, "задача", "задачи", "задач")}`;
    case "leetcode": return LANG === "en" ? `LeetCode ≥ ${v} submission${v === 1 ? "" : "s"}` : `LeetCode ≥ ${v} ${plural(v, "посылка", "посылки", "посылок")}`;
    default: return "";
  }
};

function renderHabits() {
  const y = state.year;
  $("#year-label").textContent = y;
  $("#year-next").disabled = y >= Number(state.today.slice(0, 4));
  const habits = state.yearData.habits;
  const dayInfo = Object.fromEntries(state.day.habits.map((h) => [h.id, h]));
  if (!habits.length) {
    $("#habit-grids").innerHTML = `<p class="hint">${t("Добавь первую привычку ниже — например «спорт», «чтение», «медитация».")}</p>`;
    return;
  }
  const jan1 = new Date(y, 0, 1);
  const lead = (jan1.getDay() + 6) % 7;
  const nDays = Math.round((new Date(y + 1, 0, 1) - jan1) / 864e5);
  const weeks = Math.ceil((lead + nDays) / 7);
  const months = MONTHS.map((m, i) => {
    const idx = lead + Math.round((new Date(y, i, 1) - jan1) / 864e5);
    return `<span style="grid-column:${Math.floor(idx / 7) + 1} / span 4">${m}</span>`;
  }).join("");
  const dows = (LANG === "en" ? ["Mon", "", "Wed", "", "Fri", "", ""] : ["пн", "", "ср", "", "пт", "", ""]).map((d) => `<span>${d}</span>`).join("");

  $("#habit-grids").innerHTML = habits.map((h) => {
    const done = new Set(h.dates);
    const lv = h.levels; // Stepik: steps per day → 4 shades like on the profile
    // thresholds for the 4 shades differ per platform (Codeforces problems are "bigger" than Stepik steps)
    const th = { codeforces: [2, 3, 5], leetcode: [2, 4, 8] }[h.auto_kind] || [3, 6, 10];
    const shade = (n) => (n >= th[2] ? 4 : n >= th[1] ? 3 : n >= th[0] ? 2 : 1);
    const unit = (n) => ({ codeforces: LANG === "en" ? "solved" : plural(n, "задача", "задачи", "задач"),
      leetcode: LANG === "en" ? "submissions" : plural(n, "посылка", "посылки", "посылок") }[h.auto_kind]
      || (LANG === "en" ? "steps" : plural(n, "шаг", "шага", "шагов")));
    const info = dayInfo[h.id] || {};
    let cells = "<i class='pad'></i>".repeat(lead);
    for (let i = 0; i < nDays; i++) {
      const ds = fmtD(new Date(y, 0, 1 + i));
      const n = lv?.[ds] || 0;
      const cls = ds > state.today ? "fut" : done.has(ds) ? (lv && n ? `on l${shade(n)}` : "on") : lv && n ? `l${shade(n)}` : "";
      cells += `<i class="${cls}${ds === state.date ? " sel" : ""}" ${ds > state.today || h.auto_kind ? "" : `data-hd="${h.id}|${ds}"`} title="${ds}${lv ? ` · ${n} ${unit(n)}` : ""}"></i>`;
    }
    return `<div class="habit">
      <div class="habit-name">
        ${h.auto_kind
          ? `<button class="auto ${info.done ? "on" : ""}" disabled title="${t("отмечается автоматически")}: ${esc(autoRule(h))}">${info.done ? "✓" : ""}</button>`
          : `<button class="${info.done ? "on" : ""}" data-habit="${h.id}" title="${t("Отметить за")} ${state.date}">${info.done ? "✓" : ""}</button>`}
        <span class="hn-text">
          <span class="hn-title">${esc(h.emoji)} ${esc(h.name)}</span>
          <span class="hn-meta">${(() => {
            const total = h.dates.filter((d) => d <= state.today).length;
            const days = LANG === "en" ? `${total} day${total === 1 ? "" : "s"} in ${y}` : `${total} ${plural(total, "день", "дня", "дней")} за ${y}`;
            return info.streak > 1 ? `${days} · ${t("серия")} ${info.streak}` : days;
          })()}</span>
        </span>
      </div>
      <div class="yr"><div class="yr-inner" style="--weeks:${weeks}">
        <div class="yr-months">${months}</div>
        <div class="yr-dows">${dows}</div>
        <div class="yr-cells">${cells}</div>
      </div></div>
    </div>`;
  }).join("");
  // legend: an intensity scale when a platform habit is shown, otherwise yes/no
  const anyLevels = habits.some((h) => h.levels);
  $("#c-habits .habit-foot .legend").innerHTML = anyLevels
    ? `<span class="scale">${t("меньше")} <i style="background:var(--no)"></i><i style="background:var(--g1)"></i><i style="background:var(--g2)"></i><i style="background:var(--g3)"></i><i style="background:var(--g4)"></i> ${t("больше")}</span>`
    : `<span><i class="sw on"></i>${t("да")}</span><span><i class="sw"></i>${t("нет")}</span>`;
  // on narrow screens the grid scrolls: show the most recent months
  document.querySelectorAll(".yr").forEach((el) => { el.scrollLeft = el.scrollWidth; });
}

// ---------- tasks ----------
const REPEAT_NAMES = { daily: "каждый день", weekdays: "по будням", weekly: "каждую неделю", monthly: "каждый месяц" };
function renderTasks() {
  const { tasks, date } = state.day;
  const open = tasks.filter((t) => !t.done_on).length, done = tasks.length - open;
  $("#tasks-sub").textContent = `${open} ${t("открыто")} · ${done} ${t("сделано")}`;
  const big = state.view === "tasks";
  const item = (t) => {
    let badge = "";
    if (t.due && !t.done_on) {
      const lbl = t.due === date ? tr("сегодня") : parseD(t.due).toLocaleDateString(LOC, { day: "numeric", month: "short" });
      badge = `<span class="badge ${t.due < date ? "over" : ""}">${lbl}</span>`;
    }
    const pomo = t.pomos ? `<span class="pomo-badge" title="${tr("помидоров на задачу")}: ${t.pomos} · ${dur(t.pomo_min * 60)}">🍅 ${t.pomos}${big ? ` · ${dur(t.pomo_min * 60)}` : ""}</span>` : "";
    const play = t.done_on ? "" : `<button class="play" data-pomo-task="${t.id}" title="${tr("Запустить помодоро для задачи")}">▶</button>`;
    return `<li class="${t.done_on ? "done" : ""}">
      <input type="checkbox" data-task="${t.id}" ${t.done_on ? "checked" : ""}>
      <span class="grow">${esc(t.title)}${t.repeat ? ` <span class="rep" title="${tr(REPEAT_NAMES[t.repeat])}">↻</span>` : ""}</span>${pomo}${badge}${play}
      <button class="x" data-del-task="${t.id}" title="${tr("Удалить")}">×</button></li>`;
  };
  if (!tasks.length) { $("#tasks").innerHTML = `<li class="empty">${t("задач нет")}</li>`; return; }
  if (!big) { $("#tasks").innerHTML = tasks.map(item).join(""); return; }
  const groups = [
    [t("просрочено"), (t) => !t.done_on && t.due && t.due < date],
    [t("сегодня"), (t) => !t.done_on && t.due === date],
    [t("предстоящие"), (t) => !t.done_on && t.due && t.due > date],
    [t("без срока"), (t) => !t.done_on && !t.due],
    [t("сделано"), (t) => !!t.done_on],
  ];
  $("#tasks").innerHTML = groups.map(([name, f]) => {
    const g = tasks.filter(f);
    return g.length ? `<li class="group">${name} <span>${g.length}</span></li>` + g.map(item).join("") : "";
  }).join("");
}

// ---------- calendar events ----------
function renderEvents() {
  const { events, date } = state.day;
  $("#events-sub").textContent = parseD(date).toLocaleDateString(LOC, { day: "numeric", month: "long" });
  if (!events.length) {
    $("#events").innerHTML = `<li class="empty">${state.settings.ics_urls ? tr("событий нет") : tr("календарь не подключён — добавь iCal-ссылку в настройках")}</li>`;
    return;
  }
  const t = (s) => new Date(s).toLocaleTimeString(LOC, { hour: "2-digit", minute: "2-digit" });
  $("#events").innerHTML = events.map((e) => `<li>
    <span class="ev-time">${e.all_day ? tr("весь день") : `${t(e.start)}${e.end ? "–" + t(e.end) : ""}`}</span>
    <span class="grow">${esc(e.title)}${e.location ? `<div class="meta">${esc(e.location)}</div>` : ""}</span></li>`).join("");
}

// ---------- month heatmap ----------
async function loadMonth() {
  const m = await api(`/api/month?month=${state.month}`);
  const [y, mo] = state.month.split("-").map(Number);
  const first = new Date(y, mo - 1, 1);
  $("#month-label").textContent = first.toLocaleDateString(LOC, { month: "long", year: "numeric" }).replace(/\s*г\.$/, "");
  $("#month-metric").value = state.metric;
  const daysIn = new Date(y, mo, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const val = (x) => {
    if (!x) return null;
    if (state.metric === "habits") return m.habits_total ? (x.habits || 0) / m.habits_total : null;
    return (state.device === "phone" ? 0 : x.pc || 0) + (state.device === "pc" ? 0 : x.phone || 0) || null;
  };
  const label = (v) => !v ? "" : state.metric === "habits" ? Math.round(v * 100) + "%" : dur(v);
  const vals = Object.values(m.days).map(val).filter((v) => v != null);
  const max = state.metric === "habits" ? 1 : Math.max(1, ...vals);
  const color = state.metric === "habits" ? "var(--yes)" : "var(--c-browsing)";
  const big = state.view === "calendar";
  const t = (s) => new Date(s).toLocaleTimeString(LOC, { hour: "2-digit", minute: "2-digit" });
  const evHtml = (ds) => {
    const evs = (m.events || {})[ds] || [];
    const shown = evs.slice(0, 4);
    return shown.map((e) => e.all_day || e.start.slice(0, 10) !== ds
      ? `<div class="ev allday" title="${esc(e.title)}">${esc(e.title)}</div>`
      : `<div class="ev" title="${t(e.start)} ${esc(e.title)}"><b>${t(e.start)}</b>${esc(e.title)}</div>`).join("")
      + (evs.length > shown.length ? `<div class="more">+ ${tr("ещё")} ${evs.length - shown.length}</div>` : "");
  };
  $("#month").classList.toggle("big", big);

  // Monday 2024-01-01 .. Sunday 2024-01-07, named in the UI language
  const dowNames = [1, 2, 3, 4, 5, 6, 7].map((i) => new Date(2024, 0, i).toLocaleDateString(LOC, { weekday: big ? "long" : "short" }).replace(".", ""));
  let cells = dowNames.map((d) => `<div class="dow">${d}</div>`).join("") + "<div class='blank'></div>".repeat(lead);
  for (let d = 1; d <= daysIn; d++) {
    const ds = `${state.month}-${String(d).padStart(2, "0")}`;
    const v = val(m.days[ds]);
    const fut = ds > state.today;
    const pct = !v ? 0 : Math.round((big ? 6 : 15) + (big ? 22 : 70) * Math.min(1, v / max));
    const bg = !v ? (big ? "background:var(--card)" : "") : `background:color-mix(in srgb, ${color} ${pct}%, ${big ? "var(--card)" : "var(--future)"})`;
    const cls = `day ${ds === state.date ? "sel" : ""} ${ds === state.today ? "today" : ""} ${fut && !big ? "fut" : ""}`;
    cells += big
      ? `<div class="${cls}" data-day="${ds}" style="${bg}"><div class="day-top"><span class="n">${d}</span><span class="v">${label(v)}</span></div>${evHtml(ds)}</div>`
      : `<div class="${cls}" ${fut ? "" : `data-day="${ds}"`} style="${bg}"><span class="n">${d}</span><span class="v">${label(v)}</span></div>`;
  }
  const trail = (7 - ((lead + daysIn) % 7)) % 7;
  if (big) cells += "<div class='blank'></div>".repeat(trail);
  $("#month").innerHTML = cells;
}

// ---------- views ----------
function applyView() {
  const v = (location.hash.slice(1) || "overview");
  state.view = ["overview", "review", "calendar", "tasks", "pomodoro", "activity", "habits"].includes(v) ? v : "overview";
  for (const v of ["overview", "review", "calendar", "tasks", "pomodoro", "habits"]) $("#board").classList.toggle(v, state.view === v);
  document.querySelectorAll("#board .card").forEach((c) => { c.hidden = !c.dataset.v.split(" ").includes(state.view); });
  document.querySelectorAll("#nav a[data-view]").forEach((a) => a.classList.toggle("on", a.dataset.view === state.view));
  if (VIEW_METRIC[state.view]) state.metric = VIEW_METRIC[state.view];
  if (state.day) renderTasks();
  if (state.day && !$("#c-month").hidden) loadMonth();
  if (state.view === "review") window.loadReview?.();
}

// ---------- settings ----------
async function openSettings() {
  const s = await api("/api/settings");
  state.settings = s;
  const f = $("#settings-form");
  f.city.value = s.city;
  f.day_start_hour.value = s.day_start_hour;
  f.ics_urls.value = s.ics_urls.split(",").filter(Boolean).join("\n");
  f.aw_urls.value = s.aw_urls.split(",").filter(Boolean).join("\n");
  f.hidden_apps.value = (s.hidden_apps || "").split(",").filter(Boolean).join(", ");
  $("#settings-error").textContent = "";
  await renderHabitAdmin();
  await renderAccess();
  await renderPlatforms();
  $("#settings").showModal();
}

const PLATFORMS = {
  stepik: { name: "Stepik", ph: "https://stepik.org/users/123456" },
  codeforces: { name: "Codeforces", ph: "https://codeforces.com/profile/handle" },
  leetcode: { name: "LeetCode", ph: "https://leetcode.com/u/username/" },
};

async function renderPlatforms() {
  const ps = await api("/api/platforms");
  $("#platforms").innerHTML = `<small>${t("ссылка на профиль — активность подтянется в привычку с тем же названием")}</small>` +
    Object.entries(PLATFORMS).map(([k, m]) => {
      const p = ps[k] || {};
      return `<div class="pf">
        <span class="pf-name">${m.name}</span>
        <input data-pf-input="${k}" placeholder="${m.ph}" value="${esc(p.url || "")}">
        <button type="button" class="ghost" data-pf-save="${k}">${p.user ? t("обновить") : t("подключить")}</button>
        ${p.user ? `<span class="pf-ok" title="${esc(p.url)}">✓ ${esc(p.name || p.user)} · ${p.days} ${t("акт. дней")}</span>` : ""}
      </div>`;
    }).join("");
}

async function savePlatform(k) {
  try {
    const r = await api(`/api/platforms/${k}`, { method: "PUT", body: { user: $(`[data-pf-input="${k}"]`).value } });
    $("#settings-error").textContent = r.converted ? `${PLATFORMS[k].name}: ${t("привычка теперь отмечается автоматически")}` : "";
    await renderPlatforms(); await renderHabitAdmin(); load();
  } catch (err) { $("#settings-error").textContent = err.message; }
}

async function renderAccess() {
  const a = await api("/api/access");
  const box = $("#access");
  if (!a.local) { box.innerHTML = `<small>${t("пароль меняется только на самом ноутбуке")}</small>`; return; }
  box.innerHTML = `
    <small>${a.has_password
      ? `${t("включён. Откройте на телефоне (в той же Wi-Fi сети)")}: ${a.urls.map((u) => `<b>${esc(u)}</b>`).join(", ") || "—"}`
      : t("выключен — задайте пароль, чтобы открывать дашборд с телефона по Wi-Fi")}</small>
    <div class="row">
      <input type="password" id="access-pw" placeholder="${a.has_password ? t("новый пароль") : t("пароль (мин. 6 символов)")}" autocomplete="new-password">
      <button type="button" class="ghost" id="access-save">${a.has_password ? t("сменить") : t("включить")}</button>
      ${a.has_password ? `<button type="button" class="ghost" id="access-off" style="color:var(--bad)">${t("выключить")}</button>` : ""}
    </div>`;
  const set = async (password) => {
    try { await api("/api/access", { method: "PUT", body: { password } }); $("#settings-error").textContent = ""; renderAccess(); }
    catch (err) { $("#settings-error").textContent = err.message; }
  };
  $("#access-save").onclick = () => set($("#access-pw").value);
  if ($("#access-off")) $("#access-off").onclick = () => set("");
}

async function renderHabitAdmin() {
  const hs = await api("/api/habits");
  $("#habit-admin").innerHTML = hs.length ? hs.map((h) => `<li>
    <span class="grow" style="${h.archived ? "color:var(--faint)" : ""}">${esc(h.emoji)} ${esc(h.name)}</span>
    <button type="button" class="ghost" data-archive="${h.id}" data-val="${h.archived ? 0 : 1}">${h.archived ? t("вернуть") : t("в архив")}</button>
    <button type="button" class="ghost" data-del-habit="${h.id}" style="color:var(--bad)">${t("удалить")}</button></li>`).join("")
    : `<li class="empty">${t("привычек пока нет")}</li>`;
}

async function saveSettings(e) {
  e.preventDefault();
  const f = $("#settings-form");
  const lines = (v) => v.split("\n").map((x) => x.trim()).filter(Boolean).join(",");
  const body = { values: { day_start_hour: f.day_start_hour.value || "4", ics_urls: lines(f.ics_urls.value), aw_urls: lines(f.aw_urls.value), hidden_apps: f.hidden_apps.value } };
  if (f.city.value.trim() !== (state.settings.city || "")) body.city = f.city.value;
  try {
    state.settings = await api("/api/settings", { method: "PUT", body });
    $("#settings").close();
    loadWeather(); load();
  } catch (err) {
    $("#settings-error").textContent = err.message;
  }
}

// ---------- events ----------
function goto(ds, keepWeek = false) {
  state.date = ds;
  if (!keepWeek) state.weekEnd = null;
  state.year = Number(ds.slice(0, 4));
  state.month = ds.slice(0, 7);
  load();
}

function bind() {
  window.addEventListener("hashchange", applyView);
  $("#prev").onclick = () => goto(addDays(state.date, -1));
  $("#next").onclick = () => goto(addDays(state.date, 1));
  $("#date-input").onchange = (e) => e.target.value && goto(e.target.value);
  // the ⌨ button is drawn by i18n.js (and redrawn on theme change), so listen on the container
  $("#prefs").addEventListener("click", (e) => { if (e.target.closest("#keys-btn")) showKeys(); });
  $("#refresh").onclick = () => { load(); loadWeather(); };
  $("#settings-btn").onclick = (e) => { e.preventDefault(); openSettings(); };
  $("#settings-save").onclick = saveSettings;

  $("#week-prev").onclick = () => shiftWeek(-1);
  $("#week-next").onclick = () => shiftWeek(1);
  $("#year-prev").onclick = () => { state.year--; load(); };
  $("#year-next").onclick = () => { state.year++; load(); };
  const shiftMonth = (n) => { const d = parseD(state.month + "-01"); d.setMonth(d.getMonth() + n); state.month = fmtD(d).slice(0, 7); loadMonth(); };
  $("#month-prev").onclick = () => shiftMonth(-1);
  $("#month-next").onclick = () => shiftMonth(1);
  $("#month-metric").onchange = (e) => { state.metric = e.target.value; loadMonth(); };

  const formJSON = (f) => Object.fromEntries(new FormData(f));
  $("#task-form").onsubmit = async (e) => {
    e.preventDefault(); const v = formJSON(e.target);
    await api("/api/tasks", { method: "POST", body: { title: v.title, due: v.due || null, repeat: v.repeat || null } });
    e.target.reset(); load();
  };
  $("#task-form").due.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#task-form").requestSubmit(); } });
  $("#goal-form").onsubmit = async (e) => {
    e.preventDefault(); const v = formJSON(e.target);
    await api("/api/goals", { method: "POST", body: { target: v.target, limit_min: Number(v.limit) } });
    e.target.limit.value = ""; load();
  };
  $("#habit-form").onsubmit = async (e) => {
    e.preventDefault(); const v = formJSON(e.target);
    const body = { name: v.name };
    if (v.auto_kind) {
      if (!Number(v.auto_value)) { e.target.auto_value.focus(); return; }
      Object.assign(body, { auto_kind: v.auto_kind, auto_value: Number(v.auto_value), auto_target: v.auto_kind === "screen_max" ? v.auto_target : null });
    }
    try { await api("/api/habits", { method: "POST", body }); } catch (err) { alert(err.message); return; }
    e.target.reset(); syncHabitForm(); load();
  };
  const syncHabitForm = () => {
    const k = $("#habit-kind").value;
    $("#habit-value").hidden = !k;
    $("#habit-value").placeholder = k === "screen_max" || k === "focus_min" ? t("мин") : "N";
    $("#habit-target").hidden = k !== "screen_max";
    if (k === "screen_max") $("#habit-target").innerHTML = $("#goal-target").innerHTML;
  };
  $("#habit-kind").onchange = syncHabitForm;
  // forms with several fields don't submit on Enter by themselves — do it explicitly
  for (const sel of ["#habit-form [name=name]", "#habit-value", "#task-form [name=title]", "#goal-form [name=limit]"]) {
    $(sel).addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      const f = e.target.form;
      if (f.reportValidity()) f.requestSubmit();
    });
  }

  document.addEventListener("click", async (e) => {
    const pfb = e.target.closest("[data-pf-save]");
    if (pfb) { savePlatform(pfb.dataset.pfSave); return; }
    const ha = e.target.closest("[data-hide-app]");
    if (ha) {
      const app = ha.dataset.hideApp;
      if (!confirm(`${t("Скрыть из экранного времени")}: ${app}?`)) return;
      const s = await api("/api/settings");
      const list = [...(s.hidden_apps || "").split(",").filter(Boolean), app].join(",");
      state.settings = await api("/api/settings", { method: "PUT", body: { values: { hidden_apps: list } } });
      load();
      return;
    }
    const pt = e.target.closest("[data-pomo-task]");
    if (pt) {
      const task = state.day.tasks.find((x) => String(x.id) === pt.dataset.pomoTask);
      if (task) window.pomoForTask?.(task.id, task.title);
      return;
    }
    const t = e.target.closest("[data-habit],[data-hd],[data-bar],[data-dev],[data-del-task],[data-del-goal],[data-tab],[data-day],[data-archive],[data-del-habit]");
    if (!t) return;
    const ds = t.dataset;
    if (ds.habit) await api(`/api/habits/${ds.habit}/toggle`, { method: "POST", body: { date: state.date } });
    else if (ds.hd) { const [id, d] = ds.hd.split("|"); await api(`/api/habits/${id}/toggle`, { method: "POST", body: { date: d } }); }
    else if (ds.delGoal) await api(`/api/goals/${ds.delGoal}`, { method: "DELETE" });
    else if (ds.delTask) await api(`/api/tasks/${ds.delTask}`, { method: "DELETE" });
    else if (ds.dev) { setDevice(ds.dev); return; }
    else if (ds.bar) { goto(ds.bar, true); return; }
    else if (ds.day) { goto(ds.day); return; }
    else if (ds.archive) { await api(`/api/habits/${ds.archive}`, { method: "PATCH", body: { archived: ds.val === "1" } }); await renderHabitAdmin(); }
    else if (ds.delHabit) {
      if (!confirm(tr("Удалить привычку вместе со всей историей отметок?"))) return;
      await api(`/api/habits/${ds.delHabit}`, { method: "DELETE" }); await renderHabitAdmin();
    }
    load();
  });

  document.addEventListener("change", async (e) => {
    const id = e.target.dataset.task;
    if (!id) return;
    await api(`/api/tasks/${id}`, { method: "PATCH", body: { done: e.target.checked, date: state.date } });
    load();
  });
}

// ---------- keyboard shortcuts ----------
const VIEWS = ["overview", "review", "calendar", "tasks", "activity", "habits", "pomodoro"];
const KEYS_HELP = [
  ["1 … 7", "разделы"], ["← / →", "предыдущий / следующий день"], ["T", "сегодня"],
  ["N", "новая задача"], ["H", "новая привычка"], ["R", "обновить данные"],
  ["Пробел", "таймер: старт / пауза (в Помодоро)"], ["Esc", "убрать фокус / закрыть окно"], ["?", "эта справка"],
];

function showKeys() {
  let d = $("#keys");
  if (!d) {
    d = document.createElement("dialog");
    d.id = "keys";
    d.innerHTML = `<form method="dialog"><h2>${t("горячие клавиши")}</h2>
      <table class="keys">${KEYS_HELP.map(([k, v]) => `<tr><td><kbd>${t(k)}</kbd></td><td>${t(v)}</td></tr>`).join("")}</table>
      <div class="row end"><button>ok</button></div></form>`;
    document.body.append(d);
  }
  d.showModal();
}

function bindKeys() {
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && document.activeElement?.matches("input,textarea,select")) { document.activeElement.blur(); return; }
    if (e.target.matches?.("input,textarea,select") || document.querySelector("dialog[open]")) return;
    const k = e.key.toLowerCase();
    // Russian layout: the same physical keys (т = n, р = h, е = t, к = r)
    const key = { "т": "n", "р": "h", "е": "t", "к": "r", ",": "?" }[k] || k;
    if (/^[1-7]$/.test(key)) { location.hash = "#" + VIEWS[Number(key) - 1]; }
    else if (key === "arrowleft") goto(addDays(state.date, -1));
    else if (key === "arrowright") { if (state.date < state.today) goto(addDays(state.date, 1)); }
    else if (key === "t") goto(state.today);
    else if (key === "r") { load(); loadWeather(); }
    else if (key === "n" || key === "h") {
      const [view, sel] = key === "n" ? ["tasks", "#task-form [name=title]"] : ["habits", "#habit-form [name=name]"];
      const card = $(sel).closest(".card");
      if (card.hidden) location.hash = "#" + view;
      setTimeout(() => $(sel).focus(), 30);
    } else if (key === "?" || (key === "/" && e.shiftKey)) showKeys();
    else return;
    e.preventDefault();
  });
}

// ---------- cursor tooltip ----------
function bindTooltip() {
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  document.body.append(tip);
  const show = (e) => {
    const t = e.target.closest?.("[data-tip]");
    if (!t) { tip.hidden = true; return; }
    const c = t.dataset.tipColor;
    tip.innerHTML = (c ? `<i style="background:${c}"></i>` : "") + esc(t.dataset.tip);
    tip.hidden = false;
    const pad = 14, r = tip.getBoundingClientRect();
    let x = e.clientX + pad, y = e.clientY + pad;
    if (x + r.width > innerWidth - 4) x = e.clientX - r.width - pad;
    if (y + r.height > innerHeight - 4) y = e.clientY - r.height - pad;
    tip.style.left = x + "px"; tip.style.top = y + "px";
  };
  document.addEventListener("mousemove", show);
  document.addEventListener("mouseleave", () => { tip.hidden = true; });
  document.addEventListener("scroll", () => { tip.hidden = true; }, true);
}

document.addEventListener("themechange", () => { if (state.day) { buildColors(); renderActivity(); renderApps(); } });

function tick() {
  $("#clock").textContent = new Date().toLocaleTimeString(LOC, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// ---------- boot ----------
(async function main() {
  bind();
  bindKeys();
  bindTooltip();
  applyView();
  tick(); setInterval(tick, 1000);
  state.settings = await api("/api/settings").catch(() => ({}));
  await load();
  loadWeather(); setInterval(loadWeather, 15 * 60_000);
  setInterval(() => {
    const busy = document.activeElement.matches("input,textarea,select") || $("#settings").open;
    if (state.date === state.today && !busy) load();
  }, 5 * 60_000);
  watchVersion();
})();

// A tab left open across an update would keep running the old code (e.g. a timer without the server alarm).
// Reload when the frontend changes, unless the user is typing; timer state lives in localStorage and survives.
async function watchVersion() {
  const get = () => api("/api/version").then((r) => r.v).catch(() => null);
  const first = await get();
  if (first == null) return;
  const check = async () => {
    const v = await get();
    const busy = document.activeElement.matches("input,textarea,select") || $("#settings").open;
    if (v != null && v !== first && !busy) location.reload();
  };
  setInterval(check, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}
