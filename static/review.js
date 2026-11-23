"use strict";
// Weekly review ("Итоги недели"): plain numbers for a Mon–Sun week compared with the week before.
// Uses helpers from app.js ($, esc, api, state, parseD, fmtD, addDays, dur, colorOf, goalName) and i18n.js (t, LANG, LOC).
(() => {
  let anchor = null; // any date inside the shown week

  // per-day averages make a partial (current) week comparable with a full one
  const avg = (w, v) => (w.days ? v / w.days : 0);

  // ▲/▼ with colour: `goodUp` = an increase is good (focus, tasks), otherwise a decrease is good (screen time)
  function delta(cur, prev, goodUp, fmt = (x) => `${Math.round(Math.abs(x))}%`) {
    if (!prev) return cur ? `<span class="dlt">${t("новое")}</span>` : "";
    const pct = ((cur - prev) / prev) * 100;
    if (Math.abs(pct) < 1) return `<span class="dlt">= ${t("как на прошлой")}</span>`;
    const good = goodUp ? pct > 0 : pct < 0;
    return `<span class="dlt ${good ? "good" : "bad"}">${pct > 0 ? "▲" : "▼"} ${fmt(pct)}</span>`;
  }

  const tile = (label, value, sub, d) => `<div class="rv-tile"><small>${label}</small><b>${value}</b>${d || ""}<span class="rv-tsub">${sub}</span></div>`;

  function habitPct(w) {
    const total = (w.habits || []).length * w.days;
    return total ? (w.habits.reduce((s, h) => s + h.done, 0) / total) * 100 : null;
  }

  function render(r) {
    const w = r.week, p = r.prev;
    const s = parseD(w.start), e = parseD(w.end);
    const f = (d, m) => d.toLocaleDateString(LOC, m ? { day: "numeric", month: "short" } : { day: "numeric" });
    $("#rv-label").textContent = s.getMonth() === e.getMonth() ? `${f(s)}–${f(e, true)}` : `${f(s, true)} – ${f(e, true)}`;
    $("#rv-next").disabled = w.end >= r.today;
    const partial = w.days < 7;
    $("#rv-sub").textContent = !w.days ? t("эта неделя ещё не началась")
      : `${t("сравнение с прошлой неделей")}${partial ? ` · ${t("прошло дней")}: ${w.days} / 7` : ""}`;
    if (!w.days) { $("#review").innerHTML = ""; return; }

    const hp = habitPct(w), hpPrev = p.days ? habitPct(p) : null;
    const tiles = [
      tile(t("экранное время / день"), dur(avg(w, w.screen.total)),
        `${t("всего")} ${dur(w.screen.total)} · 💻 ${dur(w.screen.pc)} · 📱 ${dur(w.screen.phone)}`,
        p.days ? delta(avg(w, w.screen.total), avg(p, p.screen.total), false) : ""),
      tile(t("фокус"), dur(w.focus.minutes * 60),
        `${w.focus.count} 🍅 · ${t("в среднем")} ${dur(avg(w, w.focus.minutes * 60))} / ${t("день")}`,
        p.days ? delta(avg(w, w.focus.minutes), avg(p, p.focus.minutes), true) : ""),
      tile(t("задач сделано"), w.tasks.done, `${t("добавлено")}: ${w.tasks.created}`,
        p.days ? delta(avg(w, w.tasks.done), avg(p, p.tasks.done), true) : ""),
      tile(t("привычки"), hp == null ? "—" : `${Math.round(hp)}%`,
        (() => { const n = (w.habits || []).reduce((a, h) => a + h.done, 0); return LANG === "en" ? `${n} check-in${n === 1 ? "" : "s"}` : `${n} ${plural(n, "отметка", "отметки", "отметок")}`; })(),
        hp != null && hpPrev != null ? delta(hp, hpPrev, true) : ""),
    ].join("");

    // screen time per day
    const days = Array.from({ length: 7 }, (_, i) => addDays(w.start, i));
    const max = Math.max(1, ...Object.values(w.screen_days));
    const bars = days.map((d) => {
      const v = w.screen_days[d], fut = d > r.today;
      const lbl = parseD(d).toLocaleDateString(LOC, { weekday: "short" }).replace(".", "");
      return `<div class="col" data-tip="${esc(parseD(d).toLocaleDateString(LOC, { weekday: "long", day: "numeric", month: "short" }))}${v ? " · " + dur(v) : ""}">
        <span class="num">${v ? dur(v) : ""}</span>
        <div class="bar ${v ? "" : "zero"} ${fut ? "fut" : ""}" style="height:${((v || 0) / max) * 80}%"></div>
        <span class="lbl">${lbl}</span></div>`;
    }).join("");
    const dayVals = days.filter((d) => w.screen_days[d] != null);
    const best = dayVals.length > 1 ? dayVals.reduce((a, b) => (w.screen_days[a] <= w.screen_days[b] ? a : b)) : null;
    const worst = dayVals.length > 1 ? dayVals.reduce((a, b) => (w.screen_days[a] >= w.screen_days[b] ? a : b)) : null;
    const dname = (d) => parseD(d).toLocaleDateString(LOC, { weekday: "long" });

    // apps with change vs previous week (per-day average)
    const apps = w.apps.map((a) => `<li><i class="sq" style="background:${colorOf(a.app)}"></i>
      <span class="name">${esc(a.app)}</span>${p.days ? delta(avg(w, a.seconds), a.prev ? avg(p, a.prev) : 0, false) : ""}
      <span class="val">${dur(a.seconds)}</span></li>`).join("");

    const dows = days.map((d) => parseD(d).toLocaleDateString(LOC, { weekday: "short" }).replace(".", ""));
    const habits = (w.habits || []).map((h) => `<tr><td class="hn">${esc(h.emoji)} ${esc(h.name)}</td>
      ${h.days.map((x) => `<td><i class="hd ${x == null ? "fut" : x ? "on" : ""}"></i></td>`).join("")}
      <td class="val">${h.done}/${w.days}</td></tr>`).join("");

    const goals = (w.goals || []).map((g) => `<li><span class="grow">${esc(goalName(g.target))} ≤ ${dur(g.limit_min * 60)}</span>
      <span class="val ${g.ok < g.days ? "over" : ""}">${g.ok}/${g.days} ${t("дн в норме")}</span></li>`).join("");

    const done = w.tasks.titles.map((x) => `<li>✓ ${esc(x)}</li>`).join("");

    $("#review").innerHTML = `
      <div class="rv-tiles">${tiles}</div>
      <div class="rv-grid">
        <div>
          <h3 class="mini">${t("экранное время по дням")}</h3>
          <div class="pbars rv-bars">${bars}</div>
          ${best ? `<p class="rv-note">${t("меньше всего")}: <b>${dname(best)}</b> (${dur(w.screen_days[best])}) · ${t("больше всего")}: <b>${dname(worst)}</b> (${dur(w.screen_days[worst])})</p>` : ""}
        </div>
        <div>
          <h3 class="mini">${t("топ приложений недели")}</h3>
          <ul class="apps rv-apps">${apps || `<li class="empty">${t("нет данных")}</li>`}</ul>
        </div>
        <div>
          <h3 class="mini">${t("привычки")}</h3>
          ${habits ? `<table class="rv-hab"><tr><td></td>${dows.map((d) => `<th>${d}</th>`).join("")}<td></td></tr>${habits}</table>` : `<p class="empty">${t("привычек пока нет")}</p>`}
          ${goals ? `<h3 class="mini">${t("лимиты")}</h3><ul class="list rv-goals">${goals}</ul>` : ""}
        </div>
        <div>
          <h3 class="mini">${t("сделано за неделю")}</h3>
          <ul class="list rv-done">${done || `<li class="empty">${t("пока ничего")}</li>`}</ul>
        </div>
      </div>`;
  }

  async function loadReview() {
    if ($("#c-review").hidden) return;
    if (!anchor) anchor = state.date || null;
    const r = await api(`/api/review${anchor ? `?date=${anchor}` : ""}`);
    if (!state.colors) state.colors = {};
    render(r);
  }
  window.loadReview = loadReview;

  $("#rv-prev").onclick = () => { anchor = addDays(anchor || state.today, -7); loadReview(); };
  $("#rv-next").onclick = () => { anchor = addDays(anchor || state.today, 7); loadReview(); };
  if (location.hash === "#review") setTimeout(loadReview, 800);
})();
