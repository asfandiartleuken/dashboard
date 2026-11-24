"use strict";
// Pomodoro timer. Uses helpers from app.js ($, esc, api, state, parseD, fmtD, plural).
// The timer keeps an absolute end time, so it stays exact in background tabs and survives reloads
// (state in localStorage); several open tabs stay in sync via the storage event.
(() => {
  const MODES = {
    focus: { name: t("фокус"), color: "#c8553d" },
    short: { name: t("перерыв"), color: "#2fb24c" },
    long: { name: t("длинный перерыв"), color: "#2f6db5" },
  };
  const KEYS = ["mode", "running", "endsAt", "remaining", "startedAt", "done", "doneDate", "label", "taskId"];
  const P = {
    cfg: { focus: 25, short: 5, long: 15, every: 4, autostart: false },
    mode: "focus", running: false, endsAt: null, remaining: null, startedAt: null,
    done: 0, doneDate: null, label: "", taskId: null,
  };
  const CIRC = 2 * Math.PI * 118;

  const full = (m = P.mode) => P.cfg[m] * 60;
  const left = () => (P.running ? Math.max(0, (P.endsAt - Date.now()) / 1000) : P.remaining ?? full());
  const mmss = (sec) => { const s = Math.ceil(sec); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
  const todayKey = () => (typeof state !== "undefined" && state.today) || fmtD(new Date());

  function save() {
    try { localStorage.setItem("pomo", JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, P[k]])))); } catch {}
    syncAlarm();
  }

  // The server shows a desktop notification at the end time even when this tab sleeps in the background
  // or is closed. On this computer that replaces the browser's own notification (no duplicates).
  const local = ["127.0.0.1", "localhost", "::1", "[::1]"].includes(location.hostname);
  let alarmAt = null, desktop = false;
  const endMsg = (m) => (m === "focus" ? t("Помидор готов — время отдохнуть") : t("Перерыв окончен — за работу"));
  function syncAlarm() {
    const at = P.running ? P.endsAt : null;
    if (at === alarmAt) return;
    alarmAt = at;
    if (at) api("/api/pomodoro/alarm", { method: "PUT", body: { at, title: t("Помодоро"), body: endMsg(P.mode) } })
      .then((r) => { desktop = !!r.desktop; }).catch(() => { desktop = false; });
    else api("/api/pomodoro/alarm", { method: "DELETE" }).catch(() => {});
  }
  function restore() {
    try { const s = JSON.parse(localStorage.getItem("pomo") || "null"); if (s) for (const k of KEYS) if (k in s) P[k] = s[k]; } catch {}
  }

  // ---------- actions ----------
  function start() {
    if (P.running) return;
    askNotify();
    if (P.remaining == null) P.startedAt = new Date().toISOString();
    P.endsAt = Date.now() + left() * 1000;
    P.running = true;
    save(); render();
  }
  function pause() {
    if (!P.running) return;
    P.remaining = left();
    P.running = false; P.endsAt = null;
    save(); render();
  }
  function reset(mode = P.mode) {
    Object.assign(P, { mode, running: false, endsAt: null, remaining: null, startedAt: null });
    save(); render();
  }
  function next(finished) {
    P.mode = finished === "focus" ? (P.done % P.cfg.every === 0 && P.done > 0 ? "long" : "short") : "focus";
    Object.assign(P, { running: false, endsAt: null, remaining: null, startedAt: null });
  }
  // "Завершить": a focus interval with at least a minute behind it is logged with the time actually spent
  function skip() {
    const spent = full() - left();
    if (P.mode === "focus" && P.startedAt && spent >= 60) { complete(spent / 60); return; }
    next(P.mode); save(); render();
  }

  async function complete(minutes = null) {
    // another tab may already have handled this interval
    try {
      const s = JSON.parse(localStorage.getItem("pomo") || "null");
      if (s && s.startedAt !== P.startedAt) { restore(); render(); return; }
    } catch {}
    const finished = P.mode, startedAt = P.startedAt;
    const early = minutes != null;
    if (!early) minutes = P.cfg.focus;
    if (finished === "focus") {
      if (P.doneDate !== todayKey()) { P.done = 0; P.doneDate = todayKey(); }
      P.done++;
    }
    next(finished);
    save(); render();
    if (!early) alarm(finished);
    if (finished === "focus") {
      try {
        await api("/api/pomodoros", { method: "POST", body: { started: startedAt || new Date().toISOString(), minutes, label: P.label, task_id: P.taskId } });
      } catch (e) { console.error("pomodoro log failed", e); }
      loadStats();
      if (P.taskId && typeof load === "function") load(); // refresh 🍅 counters on tasks
    }
    if (P.cfg.autostart && !early) start();
  }

  // ---------- notification + sound ----------
  function askNotify() {
    try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission(); } catch {}
  }
  function alarm(finished) {
    if (!(local && desktop)) {
      try { if (Notification.permission === "granted") new Notification(t("Помодоро"), { body: endMsg(finished), tag: "pomodoro" }); } catch {}
    }
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.28, 0.56].forEach((t) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = finished === "focus" ? 880 : 660;
        g.gain.setValueAtTime(0.0001, ctx.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.22);
        o.connect(g).connect(ctx.destination);
        o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.25);
      });
      setTimeout(() => ctx.close(), 1500);
    } catch {}
  }

  // ---------- render ----------
  function render() {
    const l = left(), f = full(), m = MODES[P.mode];
    document.documentElement.style.setProperty("--pomo", m.color);
    $("#pomo-time").textContent = mmss(l);
    $("#pomo-sub").textContent = P.label && P.mode === "focus" ? P.label : m.name;
    const prog = $("#pomo-prog");
    prog.style.strokeDasharray = CIRC;
    prog.style.strokeDashoffset = CIRC * (l / f);
    document.querySelectorAll("#pomo-modes button").forEach((b) => b.classList.toggle("on", b.dataset.pmode === P.mode));
    const tg = $("#pomo-toggle");
    tg.textContent = P.running ? t("пауза") : P.remaining != null ? t("продолжить") : t("старт");
    tg.classList.toggle("running", P.running);
    const done = P.doneDate === todayKey() ? P.done : 0;
    const inSet = done % P.cfg.every || (done && P.mode === "long" ? P.cfg.every : 0);
    $("#pomo-dots").innerHTML = Array.from({ length: P.cfg.every }, (_, i) => `<i class="${i < inSet ? "on" : ""}"></i>`).join("");
    const active = P.running || P.remaining != null;
    $("#nav-pomo").textContent = active ? mmss(l) : "";
    document.title = P.running ? `${mmss(l)} · ${m.name}` : t("Дашборд");
  }

  // ---------- stats ----------
  async function loadStats() {
    if ($("#c-pomo-stats").hidden) return;
    const d = await api("/api/pomodoros");
    const mins = d.sessions.reduce((s, x) => s + x.minutes, 0);
    const h = (m) => (m >= 60 ? `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, "0")}m` : `${Math.round(m)}m`);
    $("#pomo-stats-sub").textContent = `${t("всего")} ${d.all_time.count} ${plural(d.all_time.count, "помидор", "помидора", "помидоров")} · ${h(d.all_time.minutes)}`;
    $("#pomo-today").innerHTML = `
      <div><small>${t("сегодня")}</small><b>${d.sessions.length} 🍅</b></div>
      <div><small>${t("фокус сегодня")}</small><b>${h(mins)}</b></div>`;
    const max = Math.max(1, ...d.week.map((w) => w.minutes));
    $("#pomo-week").innerHTML = d.week.map((w) => `<div class="col" data-tip="${parseD(w.date).toLocaleDateString(LOC, { weekday: "short", day: "numeric" })} · ${w.count} 🍅 · ${h(w.minutes)}">
      <span class="num">${w.count || ""}</span>
      <div class="bar ${w.minutes ? "" : "zero"}" style="height:${(w.minutes / max) * 80}%"></div>
      <span class="lbl">${parseD(w.date).toLocaleDateString(LOC, { weekday: "short" })}</span></div>`).join("");
    const hm = (iso) => new Date(iso).toLocaleTimeString(LOC, { hour: "2-digit", minute: "2-digit" });
    $("#pomo-sessions").innerHTML = d.sessions.length ? d.sessions.slice().reverse().map((s) => `<li>
      <span class="meta">${hm(s.started)}</span><span class="grow">${esc(s.label) || `<span class='meta'>${tr("без названия")}</span>`}</span>
      <span class="meta">${Math.round(s.minutes)}m</span>
      <button class="x" data-del-pomo="${s.id}" title="${tr("Удалить")}">×</button></li>`).join("") : `<li class="empty">${t("пока ни одного — жми старт")}</li>`;
  }

  function fillTasks() {
    const tasks = (typeof state !== "undefined" && state.day?.tasks) || [];
    $("#pomo-tasks").innerHTML = tasks.filter((t) => !t.done_on).map((t) => `<option value="${esc(t.title)}">`).join("");
  }

  // ---------- settings ----------
  async function loadCfg() {
    const s = await api("/api/settings");
    const n = (k, d) => Math.max(1, Number(s[k]) || d);
    P.cfg = { focus: n("pomo_focus", 25), short: n("pomo_short", 5), long: n("pomo_long", 15), every: Math.max(2, n("pomo_every", 4)), autostart: s.pomo_autostart === "1" };
    const f = $("#pomo-cfg");
    f.pomo_focus.value = P.cfg.focus; f.pomo_short.value = P.cfg.short; f.pomo_long.value = P.cfg.long;
    f.pomo_every.value = P.cfg.every; f.pomo_autostart.checked = P.cfg.autostart;
  }
  async function saveCfg() {
    const f = $("#pomo-cfg");
    const values = {
      pomo_focus: f.pomo_focus.value || "25", pomo_short: f.pomo_short.value || "5", pomo_long: f.pomo_long.value || "15",
      pomo_every: f.pomo_every.value || "4", pomo_autostart: f.pomo_autostart.checked ? "1" : "0",
    };
    await api("/api/settings", { method: "PUT", body: { values } });
    await loadCfg();
    render();
  }

  // ---------- wiring ----------
  function bind() {
    $("#pomo-toggle").onclick = () => (P.running ? pause() : start());
    $("#pomo-reset").onclick = () => reset();
    $("#pomo-skip").onclick = skip;
    $("#pomo-modes").onclick = (e) => {
      const b = e.target.closest("[data-pmode]");
      if (!b) return;
      if ((P.running || P.remaining != null) && !confirm(t("Сбросить текущий таймер?"))) return;
      reset(b.dataset.pmode);
    };
    const lbl = $("#pomo-label");
    lbl.value = P.label;
    lbl.oninput = () => {
      P.label = lbl.value;
      // typing/choosing an open task's exact title links the session to that task
      const tasks = (typeof state !== "undefined" && state.day?.tasks) || [];
      P.taskId = tasks.find((x) => !x.done_on && x.title === lbl.value.trim())?.id ?? null;
      save(); render();
    };
    lbl.onfocus = fillTasks;
    $("#pomo-cfg").onchange = saveCfg;
    $("#pomo-sessions").onclick = async (e) => {
      const b = e.target.closest("[data-del-pomo]");
      if (!b) return;
      await api(`/api/pomodoros/${b.dataset.delPomo}`, { method: "DELETE" });
      loadStats();
    };
    document.addEventListener("keydown", (e) => {
      if (e.code !== "Space" || location.hash !== "#pomodoro" || e.target.matches("input,textarea,select,button")) return;
      e.preventDefault();
      P.running ? pause() : start();
    });
    window.addEventListener("storage", (e) => { if (e.key === "pomo") { restore(); syncAlarm(); $("#pomo-label").value = P.label; render(); } });
    window.addEventListener("hashchange", () => { if (location.hash === "#pomodoro") { loadStats(); fillTasks(); } });
  }

  // "▶" on a task: switch to the timer, label it with the task and start focusing
  window.pomoForTask = (id, title) => {
    if ((P.running || P.remaining != null) && P.taskId !== id && !confirm(t("Сбросить текущий таймер?"))) return;
    if (P.taskId !== id || P.mode !== "focus") reset("focus");
    Object.assign(P, { label: title, taskId: id });
    $("#pomo-label").value = title;
    location.hash = "#pomodoro";
    start();
  };

  (async function init() {
    restore();
    syncAlarm();
    bind();
    try { await loadCfg(); } catch {}
    render();
    setInterval(() => {
      if (P.running && left() <= 0) complete();
      else if (P.running) render();
    }, 250);
    if (location.hash === "#pomodoro") { loadStats(); setTimeout(fillTasks, 1500); }
  })();
})();
