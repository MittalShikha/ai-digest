/* AI Daily Digest — static front end. Data: data/today.json, data/glossary.json.
   Personal progress lives in this browser's localStorage only. */
(() => {
  "use strict";

  // ------------------------------------------------------------ storage
  const KEY = "aidigest:v1";
  const blank = () => ({ read: {}, saved: {}, quiz: {}, days: [], level: "beginner", learned: {} });
  let state = blank();
  try { state = Object.assign(blank(), JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (_) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (_) {} };

  const localDate = (d = new Date()) => {
    const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return z.toISOString().slice(0, 10);
  };
  const markActive = () => {
    const t = localDate();
    if (!state.days.includes(t)) { state.days.push(t); state.days.sort(); }
  };

  // ------------------------------------------------------------ utils
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? esc(u) : "#");
  const ago = (iso) => {
    const h = (Date.now() - new Date(iso).getTime()) / 36e5;
    if (!isFinite(h)) return "";
    if (h < 1) return "just now";
    if (h < 24) return `${Math.round(h)}h ago`;
    const d = Math.round(h / 24);
    return d === 1 ? "yesterday" : `${d}d ago`;
  };
  const shiftDay = (iso, n) => { const d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return localDate(d); };

  let today = null;
  let glossary = {};
  let itemsById = {};
  let termsByItem = {};

  // ------------------------------------------------------------ tabs
  const tabs = document.querySelectorAll(".tabs button");
  function showTab(name, push = true) {
    tabs.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    document.querySelectorAll(".tab").forEach((s) => (s.hidden = s.id !== `tab-${name}`));
    if (name === "progress") renderProgress();
    if (push) history.replaceState(null, "", `#${name}`);
    window.scrollTo({ top: 0 });
  }
  tabs.forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

  // ------------------------------------------------------------ streak
  function streak() {
    const set = new Set(state.days);
    let d = localDate();
    if (!set.has(d)) d = shiftDay(d, -1); // today isn't over yet
    let n = 0;
    while (set.has(d)) { n++; d = shiftDay(d, -1); }
    return n;
  }
  function longestStreak() {
    let best = 0, cur = 0, prev = null;
    for (const d of state.days) {
      cur = prev && shiftDay(prev, 1) === d ? cur + 1 : 1;
      best = Math.max(best, cur); prev = d;
    }
    return best;
  }
  function renderHeader() {
    $("#streak b").textContent = streak();
    const done = state.quiz[today?.date];
    $("#quiz-pill").textContent = today && !done?.finished ? today.quiz.length : "";
  }

  // ------------------------------------------------------------ today
  const ICON = {
    save: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    done: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9.5"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><path d="M8 5h3v14H8zM13 5h3v14h-3z"/></svg>',
    chat: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
    pdf: '<svg viewBox="0 0 24 24"><path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  let nowPlaying = null;  // id of the episode in the mini player
  function card(it, rank) {
    const isRead = !!state.read[it.id], isSaved = !!state.saved[it.id];
    const verb = it.section === "podcasts" ? "listened" : "read";
    const meta = [
      `<span class="src">${esc(it.source)}</span>`,
      `<span>${ago(it.published)}</span>`,
      it.minutes ? `<span>${it.minutes} min${it.section === "podcasts" ? "" : " read"}</span>` : "",
      it.also?.length ? `<span title="${esc(it.also.join(", "))}">+${it.also.length} more outlet${it.also.length > 1 ? "s" : ""}</span>` : "",
    ].filter(Boolean).join('<i aria-hidden="true">·</i>');
    const tags = (termsByItem[it.id] || []).slice(0, 2).map((t) =>
      `<button class="tag" data-term="${esc(t)}">${esc(t)}</button>`).join("");
    const links = [
      it.discussion ? `<a class="icon" href="${safeUrl(it.discussion)}" target="_blank" rel="noopener" aria-label="Open the discussion" title="Discussion">${ICON.chat}</a>` : "",
      it.pdf ? `<a class="icon" href="${safeUrl(it.pdf)}" target="_blank" rel="noopener" aria-label="Open the PDF" title="PDF">${ICON.pdf}</a>` : "",
    ].join("");
    const playing = nowPlaying === it.id && !$("#mini audio")?.paused;
    const lead_slot = it.audio
      ? `<button class="playbtn${playing ? " playing" : ""}" data-play="${esc(it.id)}" aria-label="${playing ? "Pause" : "Play"} episode" title="${playing ? "Pause" : "Play"}">${playing ? ICON.pause : ICON.play}</button>`
      : rank ? `<span class="rank">${rank}</span>` : "";
    const lead = it.summary && it.summary.toLowerCase() !== it.title.toLowerCase() ? it.summary : "";
    return `<article class="item${isRead ? " read" : ""}" data-id="${esc(it.id)}">
      ${lead_slot}
      <div class="item-main">
        <div class="item-top"><div class="meta">${meta}</div>${links}
          <button class="icon${isSaved ? " on-save" : ""}" data-save="${esc(it.id)}" aria-label="${isSaved ? "Saved" : "Save for later"}" title="${isSaved ? "Saved" : "Save for later"}">${ICON.save}</button>
          <button class="icon${isRead ? " on-done" : ""}" data-read="${esc(it.id)}" aria-label="Mark ${verb}" title="${isRead ? `Marked ${verb}` : `Mark ${verb}`}">${ICON.done}</button>
        </div>
        <h3><a href="${safeUrl(it.url)}" target="_blank" rel="noopener" data-open="${esc(it.id)}">${esc(it.title)}</a></h3>
        ${lead ? `<p class="sum">${esc(lead)}</p>` : ""}
        ${tags ? `<div class="item-foot">${tags}</div>` : ""}
      </div></article>`;
  }

  const TOP = 5;
  const openMore = new Set();  // keep "Show more" panels open across re-renders
  function section(key, title, list, ranked = false) {
    if (!list?.length) return "";
    const done = list.filter((i) => state.read[i.id]).length;
    const top = list.slice(0, TOP).map((it, k) => card(it, ranked ? k + 1 : 0)).join("");
    const rest = list.slice(TOP);
    const more = rest.length ? `<details class="more" data-more="${key}"${openMore.has(key) ? " open" : ""}>
        <summary><span class="when-closed">Show ${rest.length} more</span><span class="when-open">Show less</span></summary>
        ${rest.map((it) => card(it, 0)).join("")}</details>` : "";
    return `<section class="group"><div class="group-head"><h2>${title}</h2><span class="count">${done}/${list.length} done</span></div>
      <div class="list">${top}${more}</div></section>`;
  }
  document.addEventListener("toggle", (e) => {
    const d = e.target;
    if (d.matches?.("details.more")) d.open ? openMore.add(d.dataset.more) : openMore.delete(d.dataset.more);
  }, true);

  function renderToday() {
    const brief = today.brief?.length
      ? `<div class="brief"><b>Today in 30 seconds</b><ul>${today.brief.map((b) => `<li>${esc(b)}</li>`).join("")}</ul></div>` : "";
    $("#tab-today").innerHTML = (brief + section("news", "Top news", today.news, true)
      + section("blogs", "Blogs", today.blogs) + section("papers", "Research papers", today.papers))
      || `<div class="empty">No items today. Check the source health panel in Progress.</div>`;
    renderPodcasts();
  }

  // One shared mini player at the bottom of the screen, instead of a player in every row
  function togglePlay(id) {
    const it = itemsById[id], audio = $("#mini audio");
    if (!it?.audio) return;
    if (nowPlaying === id) { audio.paused ? audio.play() : audio.pause(); return; }
    nowPlaying = id;
    audio.src = it.audio.startsWith("https://") || it.audio.startsWith("http://") ? it.audio : "";
    $("#mini-title").textContent = it.title;
    $("#mini-src").textContent = it.source;
    $("#mini").hidden = false;
    audio.play().catch(() => {});
  }
  function hookMini() {
    const audio = $("#mini audio");
    ["play", "pause", "ended"].forEach((ev) => audio.addEventListener(ev, renderPodcasts));
  }

  function renderPodcasts() {
    $("#tab-podcasts").innerHTML = section("podcasts", "Latest episodes", today.podcasts)
      || `<div class="empty">No new podcast episodes in the last few days.</div>`;
  }

  function toggleRead(id, force) {
    const it = itemsById[id];
    if (!it) return;
    const on = force ?? !state.read[id];
    if (on) { state.read[id] = { title: it.title, url: it.url, section: it.section, date: localDate() }; markActive(); }
    else delete state.read[id];
    save(); renderToday(); renderHeader();
  }
  function toggleSave(id) {
    const it = itemsById[id];
    if (!it) return;
    if (state.saved[id]) delete state.saved[id];
    else state.saved[id] = { title: it.title, url: it.url, source: it.source, date: localDate() };
    save(); renderToday();
  }

  document.addEventListener("click", (e) => {
    const sum = e.target.closest(".sum");
    if (sum) { sum.classList.toggle("open"); return; }
    const play = e.target.closest("[data-play]");
    if (play) { togglePlay(play.dataset.play); return; }
    if (e.target.closest("#mini-close")) { const a = $("#mini audio"); a.pause(); a.removeAttribute("src"); nowPlaying = null; $("#mini").hidden = true; renderPodcasts(); return; }
    const t = e.target.closest("[data-read],[data-save],[data-term],[data-open]");
    if (!t) return;
    if (t.dataset.read) toggleRead(t.dataset.read);
    else if (t.dataset.save) toggleSave(t.dataset.save);
    else if (t.dataset.term) { showTab("learn"); focusTerm(t.dataset.term); }
    else if (t.dataset.open && !state.read[t.dataset.open]) setTimeout(() => toggleRead(t.dataset.open, true), 300);
  });

  // ------------------------------------------------------------ learn
  // ------------------------------------------------------------ learn: levelled learning path
  let curriculum = null;
  const conceptItems = {};  // concept -> today's items that mention it
  const LEVEL_IDS = ["beginner", "intermediate", "proficient"];
  const levelOf = (id) => curriculum.levels.find((l) => l.id === id) || curriculum.levels[0];
  const conceptsOf = (lvl) => lvl.modules.flatMap((m) => m.concepts);

  function conceptRow(c, open) {
    const learned = !!state.learned[c.term];
    const refs = (conceptItems[c.term] || []).slice(0, 3).map((i) =>
      `<li><a href="${safeUrl(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="muted">· ${esc(i.source)}</span></li>`).join("");
    return `<details class="concept${learned ? " learned" : ""}" data-concept="${esc(c.term)}"${open ? " open" : ""}>
      <summary><span class="check" aria-hidden="true">${ICON.done}</span><span class="cname">${esc(c.term)}</span>
        ${conceptItems[c.term]?.length ? `<span class="innews" title="Mentioned in today's content">in today's news</span>` : ""}</summary>
      <div class="cbody"><p>${esc(c.explainer)}</p><p class="why"><b>Why it matters:</b> ${esc(c.why)}</p>
        ${refs ? `<p class="reflabel">In today's reading</p><ul>${refs}</ul>` : ""}
        <button class="btn${learned ? " ghost" : ""}" data-learn="${esc(c.term)}">${learned ? "Mark as not learned" : "✓ Mark as learned"}</button></div>
    </details>`;
  }

  function renderLearn() {
    const el = $("#tab-learn");
    if (!curriculum) { el.innerHTML = `<div class="empty">Loading your learning path…</div>`; return; }
    const lvl = levelOf(state.level);
    const all = conceptsOf(lvl);
    const done = all.filter((c) => state.learned[c.term]).length;
    const pct = Math.round((100 * done) / all.length);
    const idx = LEVEL_IDS.indexOf(lvl.id);
    const nextLvl = curriculum.levels[idx + 1];
    const next = all.find((c) => !state.learned[c.term]);

    // Level switcher: a compact button that opens a menu explaining each level
    const levelMenu = `<details class="lvlmenu">
      <summary aria-label="Change level"><span class="lvlnum">${idx + 1}</span>${esc(lvl.name)}<span class="chev" aria-hidden="true"></span></summary>
      <div class="lvlpanel" role="menu">
        <p class="lvlhint">Choose the level that fits you. You can switch anytime; progress in every level is kept.</p>
        ${curriculum.levels.map((l, i) => {
          const cs = conceptsOf(l), d = cs.filter((c) => state.learned[c.term]).length;
          return `<button role="menuitemradio" aria-checked="${l.id === lvl.id}" class="lvlopt" data-level="${l.id}">
            <span class="lvlnum">${i + 1}</span>
            <span class="lvltext"><b>${esc(l.name)}${l.id === lvl.id ? ' <em>Current</em>' : ""}</b><small>${esc(l.audience || l.goal)}</small></span>
            <span class="lvlprog">${d}/${cs.length}</span></button>`;
        }).join("")}
      </div></details>`;

    // Greeting that tells you where you stand today
    const hr = new Date().getHours();
    const hello = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
    const learnedToday = all.filter((c) => state.learned[c.term] === localDate()).length;
    const inNewsTodo = all.filter((c) => !state.learned[c.term] && conceptItems[c.term]?.length).length;
    const st = streak();
    const status = [
      done === 0
        ? `You're starting the <b>${esc(lvl.name)}</b> path: ${all.length} concepts, one at a time.`
        : done === all.length
          ? `You've learned all ${all.length} <b>${esc(lvl.name)}</b> concepts.`
          : `You've learned <b>${done} of ${all.length}</b> ${esc(lvl.name)} concepts${learnedToday ? `, ${learnedToday} of them today` : ""}.`,
      inNewsTodo ? `${inNewsTodo} concept${inNewsTodo > 1 ? "s" : ""} still ahead on your path ${inNewsTodo > 1 ? "are" : "is"} in today's news.` : "",
    ].filter(Boolean).join(" ");
    const nudge = pct >= 80 && nextLvl
      ? `<div class="nudge"><span>🎉 You've learned ${pct}% of ${esc(lvl.name)}. Ready for ${esc(nextLvl.name)}?</span>
         <button class="btn" data-level="${nextLvl.id}">Move up to ${esc(nextLvl.name)}</button></div>`
      : pct === 100 ? `<div class="nudge"><span>🏆 You've completed the whole learning path. Keep up with the daily quiz!</span></div>` : "";
    const path = lvl.modules.map((m, k) => {
      const md = m.concepts.filter((c) => state.learned[c.term]).length;
      return `<div class="module"><div class="mhead"><span>Module ${k + 1} · ${esc(m.title)}</span><span class="count">${md}/${m.concepts.length}</span></div>
        <div class="list">${m.concepts.map((c) => conceptRow(c, false)).join("")}</div></div>`;
    }).join("");
    const reading = [...(today.news || []), ...(today.blogs || []), ...(today.podcasts || []), ...(today.papers || [])]
      .filter((i) => i.level === lvl.id);

    const terms = today.terms.map((t) => {
      const refs = (t.item_ids || []).map((id) => itemsById[id]).filter(Boolean)
        .map((i) => `<li><a href="${safeUrl(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="muted">· ${esc(i.source)}</span></li>`).join("");
      return `<div class="term" data-termcard="${esc(t.term.toLowerCase())}">
        <div class="cat">${esc(t.category)}</div><h3>${esc(t.term)}</h3><p>${esc(t.explainer)}</p>
        ${refs ? `<ul>${refs}</ul>` : ""}</div>`;
    }).join("");

    const nextMod = next ? lvl.modules.findIndex((m) => m.concepts.includes(next)) : -1;
    el.innerHTML = `<section class="hero">
        <div class="hero-top"><h2>${hello} 👋</h2>${levelMenu}</div>
        ${st ? `<span class="streakchip">🔥 ${st}-day streak</span>` : ""}
        <p class="status">${status}</p>
        <div class="prog"><div class="pbar"><span style="width:${pct}%"></span></div><span class="count">${pct}%</span></div>
        ${nudge}</section>
      ${next ? `<div class="group"><div class="group-head"><h2>Your next concept</h2></div>
        <p class="nexthint">Concept ${all.indexOf(next) + 1} of ${all.length} · Module ${nextMod + 1}: ${esc(lvl.modules[nextMod].title)}${conceptItems[next.term]?.length ? ` · <span class="innews">in today's news</span>` : ""}<br>
        Read it, then mark it as learned to move on to the next one.</p>
        <div class="list upnext">${conceptRow(next, true)}</div></div>` : ""}
      <div class="group"><div class="group-head"><h2>Your learning path</h2><span class="count">${esc(lvl.name)}</span></div>${path}</div>
      ${section("reading-" + lvl.id, `Reading at your level`, reading)
        || `<div class="group"><div class="group-head"><h2>Reading at your level</h2></div><p class="muted">No ${esc(lvl.name.toLowerCase())} items today. Check back tomorrow, or try another level.</p></div>`}
      <div class="group"><div class="group-head"><h2>Concepts in today's content</h2></div><div class="cards">${terms}</div></div>
      <details class="group glossary-box"><summary><h2>Glossary</h2><span class="count">${Object.keys(glossary).length} terms seen so far</span></summary>
        <input class="search" id="gl-search" type="search" placeholder="Search terms…" aria-label="Search glossary">
        <div class="cards" id="gl-list" style="margin-top:10px"></div></details>`;
    renderGlossary("");
    $("#gl-search").addEventListener("input", (e) => renderGlossary(e.target.value));
  }

  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.lvlmenu[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    const lv = e.target.closest("[data-level]");
    if (lv) { state.level = lv.dataset.level; save(); renderLearn(); $("#tab-learn").scrollIntoView({ block: "start" }); window.scrollTo({ top: 0 }); return; }
    const ln = e.target.closest("[data-learn]");
    if (ln) {
      const term = ln.dataset.learn;
      const fromNext = !!ln.closest(".upnext");
      if (state.learned[term]) delete state.learned[term]; else { state.learned[term] = localDate(); markActive(); }
      save(); renderLearn(); renderHeader();
      if (fromNext) $(".upnext")?.closest(".group")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  function renderGlossary(q) {
    q = q.trim().toLowerCase();
    const list = Object.values(glossary)
      .filter((g) => !q || g.term.toLowerCase().includes(q) || (g.definition || "").toLowerCase().includes(q))
      .sort((a, b) => (b.last_seen || "").localeCompare(a.last_seen || "") || a.term.localeCompare(b.term));
    $("#gl-list").innerHTML = list.map((g) => `<details class="gl">
      <summary>${esc(g.term)} <small>· ${esc(g.category)} · seen ${g.count}× · last ${esc(g.last_seen)}</small></summary>
      <p>${esc(g.definition)}</p>
      ${g.recent?.length ? `<ul>${g.recent.map((r) => `<li><a href="${safeUrl(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a> <span class="muted">${esc(r.date)}</span></li>`).join("")}</ul>` : ""}
      </details>`).join("") || `<p class="muted">No matching terms.</p>`;
  }
  function focusTerm(name) {
    const key = name.toLowerCase();
    let el = document.querySelector(`[data-termcard="${CSS.escape(key)}"]`);
    if (!el) {
      const box = $(".glossary-box"); if (box) box.open = true;
      $("#gl-search").value = name; renderGlossary(name);
      el = $("#gl-list details"); if (el) el.open = true;
    }
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
  }

  // ------------------------------------------------------------ quiz
  function quizState() {
    return state.quiz[today.date] ||= { answers: [], finished: false, score: 0, total: today.quiz.length, wrongTerms: [] };
  }
  function renderQuiz() {
    const el = $("#tab-quiz");
    const qs = quizState();
    const qHtml = today.quiz.map((q, i) => {
      const a = qs.answers[i];
      const answered = a !== undefined && a !== null;
      const opts = q.options.map((o, j) => {
        let cls = "opt";
        if (answered && j === q.answer) cls += " correct";
        else if (answered && j === a) cls += " wrong";
        return `<button class="${cls}" data-q="${i}" data-a="${j}" ${answered ? "disabled" : ""}>${esc(o)}</button>`;
      }).join("");
      const src = q.item_id && itemsById[q.item_id];
      const exp = answered ? `<div class="explain"><b class="${a === q.answer ? "ok" : "no"}">${a === q.answer ? "Correct!" : "Not quite."}</b>
        ${esc(q.explanation)} ${src ? `<a href="${safeUrl(src.url)}" target="_blank" rel="noopener">Source →</a>` : ""}</div>` : "";
      return `<div class="q"><div class="num">Question ${i + 1} of ${today.quiz.length}${q.type === "tf" ? " · true / false" : ""}</div>
        <h3>${esc(q.question)}</h3><div class="opts">${opts}</div>${exp}</div>`;
    }).join("");
    const score = qs.finished
      ? `<div class="score"><div class="big">${qs.score}/${qs.total}</div>
         <p>${qs.score === qs.total ? "Perfect score! 🎉" : qs.score / qs.total >= .6 ? "Nice work — keep the streak going." : "Good practice. Review the Learn tab and try again tomorrow."}</p>
         <button class="btn ghost" id="retake">Practice again (first score is kept)</button></div>` : "";
    el.innerHTML = `<h2>🧩 Daily quiz <span class="count">${esc(today.date)} · ${esc(today.engine)}</span></h2>
      ${score}<div class="cards" style="margin-top:10px">${qHtml}</div>`;
    $("#retake")?.addEventListener("click", () => { qs.practice = true; qs.answers = []; save(); renderQuiz(); });
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-q]");
    if (!b || b.disabled) return;
    const qs = quizState(), i = +b.dataset.q, a = +b.dataset.a;
    qs.answers[i] = a;
    if (!qs.practice) {
      const q = today.quiz[i];
      if (a !== q.answer) {
        const text = (q.question + " " + q.options.join(" ")).toLowerCase();
        today.terms.forEach((t) => { if (text.includes(t.term.toLowerCase()) && !qs.wrongTerms.includes(t.term)) qs.wrongTerms.push(t.term); });
      }
      if (today.quiz.every((_, k) => qs.answers[k] !== undefined && qs.answers[k] !== null)) {
        qs.finished = true;
        qs.score = today.quiz.filter((q, k) => qs.answers[k] === q.answer).length;
        qs.total = today.quiz.length;
        markActive();
      }
    }
    save(); renderQuiz(); renderHeader();
    if (qs.finished && !qs.practice) $("#tab-quiz .score")?.scrollIntoView({ behavior: "smooth" });
  });

  // ------------------------------------------------------------ progress
  function renderProgress() {
    if (!today) return;
    const el = $("#tab-progress");
    const reads = Object.values(state.read);
    const weekAgo = shiftDay(localDate(), -6);
    const thisWeek = reads.filter((r) => r.date >= weekAgo).length;
    const quizzes = Object.entries(state.quiz).filter(([, q]) => q.finished).sort(([a], [b]) => a.localeCompare(b));
    const totalQ = quizzes.reduce((s, [, q]) => s + q.total, 0);
    const right = quizzes.reduce((s, [, q]) => s + q.score, 0);
    const acc = totalQ ? Math.round((100 * right) / totalQ) + "%" : "–";

    // last 28 days calendar, aligned so each row is a week ending today
    const days = new Set(state.days), t = localDate();
    const cal = Array.from({ length: 28 }, (_, i) => {
      const d = shiftDay(t, i - 27);
      return `<div class="${days.has(d) ? "on" : ""}${d === t ? " today" : ""}" title="${d}"></div>`;
    }).join("");

    const last = quizzes.slice(-14);
    const bars = last.length ? `<div class="bars">${last.map(([d, q]) =>
      `<div class="bar" style="height:${Math.max(3, (100 * q.score) / q.total)}%" title="${d}: ${q.score}/${q.total}"><span>${d.slice(8)}</span></div>`).join("")}</div>`
      : `<p class="muted">Finish a daily quiz to see your accuracy trend.</p>`;

    const weak = {};
    quizzes.forEach(([, q]) => (q.wrongTerms || []).forEach((w) => (weak[w] = (weak[w] || 0) + 1)));
    const weakList = Object.entries(weak).sort((a, b) => b[1] - a[1]).slice(0, 8);

    const saved = Object.entries(state.saved).sort(([, a], [, b]) => b.date.localeCompare(a.date));
    const health = today.sources || [];
    const bad = health.filter((h) => !h.ok);

    el.innerHTML = `<h2>📈 Your habit</h2>
      <div class="stats">
        <div class="stat"><div class="v">🔥 ${streak()}</div><div class="l">current streak</div></div>
        <div class="stat"><div class="v">${longestStreak()}</div><div class="l">longest streak</div></div>
        <div class="stat"><div class="v">${thisWeek}</div><div class="l">read / listened this week</div></div>
        <div class="stat"><div class="v">${acc}</div><div class="l">quiz accuracy (${quizzes.length} quizzes)</div></div>
      </div>
      <h2>🗓️ Last 4 weeks</h2><div class="cal">${cal}</div>
      <h2>🎯 Quiz scores</h2>${bars}
      <h2>🔁 Review these topics</h2>
      ${weakList.length ? `<div class="row">${weakList.map(([w, n]) => `<button class="tag" data-term="${esc(w)}">${esc(w)} · missed ${n}×</button>`).join("")}</div>`
        : `<p class="muted">Topics you miss in quizzes will show up here.</p>`}
      <h2>★ Saved for later <span class="count">${saved.length}</span></h2>
      ${saved.length ? `<ul class="list">${saved.map(([id, s]) => `<li><a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>
        <span class="muted">· ${esc(s.source)}</span> <button class="act" data-unsave="${esc(id)}">remove</button></li>`).join("")}</ul>`
        : `<p class="muted">Tap ☆ Save on any card to keep it here.</p>`}
      <h2>💾 Your data</h2>
      <p class="muted" style="margin-top:0">Progress is stored only in this browser. Export it to back it up or move it to another device.</p>
      <div class="tools"><button class="btn ghost" id="export">Export progress</button>
        <label class="btn ghost">Import progress<input type="file" id="import" accept="application/json" hidden></label></div>
      <h2>🩺 Source health <span class="count">${health.length - bad.length}/${health.length} OK · updated ${esc(ago(today.generated_at))}</span></h2>
      <ul class="health">${health.map((h) => `<li class="${h.ok ? "" : "bad"}" title="${esc(h.error || "")}">${h.ok ? "✓" : "✗"} ${esc(h.name)} <span class="muted">${h.ok ? h.count : esc((h.error || "").slice(0, 40))}</span></li>`).join("")}</ul>`;

    el.querySelectorAll("[data-unsave]").forEach((b) => b.addEventListener("click", () => {
      delete state.saved[b.dataset.unsave]; save(); renderProgress(); renderToday();
    }));
    $("#export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 1)], { type: "application/json" });
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `ai-digest-progress-${localDate()}.json` });
      a.click(); URL.revokeObjectURL(a.href);
    });
    $("#import").addEventListener("change", async (e) => {
      try {
        const incoming = JSON.parse(await e.target.files[0].text());
        // merge rather than overwrite
        state.read = { ...incoming.read, ...state.read };
        state.saved = { ...incoming.saved, ...state.saved };
        state.quiz = { ...incoming.quiz, ...state.quiz };
        state.days = [...new Set([...(incoming.days || []), ...state.days])].sort();
        state.learned = { ...incoming.learned, ...state.learned };
        save(); renderAll(); alert("Progress imported and merged.");
      } catch (err) { alert("That file doesn't look like an AI Digest export."); }
    });
  }

  // ------------------------------------------------------------ boot
  function renderAll() {
    renderToday(); renderLearn(); renderQuiz(); renderHeader();
    if (!$("#tab-progress").hidden) renderProgress();
  }

  async function load() {
    const gh = location.hostname.match(/^([\w-]+)\.github\.io$/);
    if (gh) $("#repo-link").href = `https://github.com/${gh[1]}/${location.pathname.split("/")[1] || ""}`;
    try {
      const v = Date.now().toString().slice(0, -5); // cache-bust roughly every 100 s
      const [t, g] = await Promise.all([
        fetch(`data/today.json?v=${v}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }),
        fetch(`data/glossary.json?v=${v}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch(`curriculum.json?v=${v}`).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]).then(([t, g, c]) => { curriculum = c; return [t, g]; });
      today = t; glossary = g;
    } catch (e) {
      $("#updated").textContent = "No digest yet";
      $("#tab-today").innerHTML = `<div class="empty">The first daily digest hasn't been built yet.<br>
        Run the “Daily digest” workflow in GitHub Actions (or wait for 8:00 AM IST).</div>`;
      return;
    }
    for (const sec of ["news", "blogs", "podcasts", "papers"]) (today[sec] ||= []).forEach((i) => (itemsById[i.id] = i));
    today.terms.forEach((t) => (t.item_ids || []).forEach((id) => (termsByItem[id] ||= []).push(t.term)));
    Object.values(itemsById).forEach((i) => (i.concepts || []).forEach((c) => (conceptItems[c] ||= []).push(i)));
    const when = new Date(today.generated_at);
    $("#updated").textContent = `${when.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} · updated ${ago(today.generated_at)}`;
    renderAll();
    const hash = location.hash.slice(1);
    if (["today", "podcasts", "learn", "quiz", "progress"].includes(hash)) showTab(hash, false);
  }
  hookMini();
  load();
})();
