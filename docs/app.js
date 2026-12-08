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
    if (name === "quiz" || name === "progress") name = "learn"; // old links
    tabs.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
    document.querySelectorAll(".tab").forEach((s) => (s.hidden = s.id !== `tab-${name}`));
    if (name === "learn") renderLearn();
    $("#lr-bar").hidden = name !== "learn";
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
    // a dot on My Learning while today's quiz is still to do
    const todo = today && !state.quiz[today.date]?.finished;
    $("#quiz-pill").classList.toggle("dot", !!todo);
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

  // ------------------------------------------------------------ my learning: cards, quiz and progress on one page
  let curriculum = null;
  const conceptItems = {};  // concept -> today's items that mention it
  const LEVEL_IDS = ["beginner", "intermediate", "proficient"];
  const levelOf = (id) => curriculum.levels.find((l) => l.id === id) || curriculum.levels[0];
  const conceptsOf = (lvl) => lvl.modules.flatMap((m) => m.concepts);
  const moduleOf = (lvl, c) => lvl.modules.findIndex((m) => m.concepts.includes(c));
  let later = [];       // concepts swiped left during this visit go to the back of the deck
  let undoTerm = null;  // last concept swiped right, so it can be undone
  let quizPos = null;   // index of the quiz question on screen

  function quizStats() {
    const quizzes = Object.entries(state.quiz).filter(([, q]) => q.finished).sort(([a], [b]) => a.localeCompare(b));
    const total = quizzes.reduce((s, [, q]) => s + q.total, 0);
    const right = quizzes.reduce((s, [, q]) => s + q.score, 0);
    return { quizzes, acc: total ? Math.round((100 * right) / total) + "%" : "–" };
  }

  function conceptRow(c) {
    const learned = !!state.learned[c.term];
    const refs = (conceptItems[c.term] || []).slice(0, 3).map((i) =>
      `<li><a href="${safeUrl(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="muted">· ${esc(i.source)}</span></li>`).join("");
    return `<details class="concept${learned ? " learned" : ""}" data-concept="${esc(c.term)}">
      <summary><span class="check" aria-hidden="true">${ICON.done}</span><span class="cname">${esc(c.term)}</span>
        ${conceptItems[c.term]?.length ? `<span class="innews" title="Mentioned in today's content">in today's news</span>` : ""}</summary>
      <div class="cbody"><p>${esc(c.explainer)}</p><p class="why"><b>Why it matters:</b> ${esc(c.why)}</p>
        ${refs ? `<p class="reflabel">In today's reading</p><ul>${refs}</ul>` : ""}
        <button class="btn${learned ? " ghost" : ""}" data-learn="${esc(c.term)}">${learned ? "Mark as not learned" : "✓ Mark as learned"}</button></div>
    </details>`;
  }

  function renderLearn() {
    const el = $("#tab-learn");
    if (!curriculum || !today) { el.innerHTML = `<div class="empty">Loading your learning path…</div>`; return; }
    el.innerHTML = `<section class="lr-sec" id="cards"></section>
      <section class="lr-sec" id="quiz"></section>
      <div id="lr-more"></div>`;
    renderDeck(); renderQuizBox(); renderMore(); renderBar();
  }

  // ---- thin sticky bar under the tabs: one segment per section
  function renderBar() {
    const bar = $("#lr-bar"); if (!bar || !curriculum || !today) return;
    const lvl = levelOf(state.level), all = conceptsOf(lvl), done = all.filter((c) => state.learned[c.term]).length;
    const qs = state.quiz[today.date], n = today.quiz.length;
    const answered = qs ? today.quiz.filter((_, k) => answeredQ(qs, k)).length : 0;
    const seg = (id, label, v, total, ok) => `<button class="seg${ok ? " ok" : ""}" data-jump="${id}" aria-label="${label}: ${v} of ${total}">
      <span class="sl">${label} <b>${v}/${total}</b></span><span class="sbar"><i style="width:${Math.round((100 * v) / total)}%"></i></span></button>`;
    bar.innerHTML = seg("cards", "Cards", done, all.length, done === all.length) + seg("quiz", "Quiz", answered, n, !!qs?.finished && answered === n);
  }

  function levelMenu() {
    const lvl = levelOf(state.level), idx = LEVEL_IDS.indexOf(lvl.id);
    return `<details class="lvlmenu">
      <summary aria-label="Change level"><span class="lvlnum">${idx + 1}</span>${esc(lvl.name)}<span class="chev" aria-hidden="true"></span></summary>
      <div class="lvlpanel" role="menu">
        <p class="lvlhint">Pick the level that fits you. Progress in every level is kept.</p>
        ${curriculum.levels.map((l, i) => {
          const cs = conceptsOf(l), d = cs.filter((c) => state.learned[c.term]).length;
          return `<button role="menuitemradio" aria-checked="${l.id === lvl.id}" class="lvlopt" data-level="${l.id}">
            <span class="lvlnum">${i + 1}</span>
            <span class="lvltext"><b>${esc(l.name)}${l.id === lvl.id ? ' <em>Current</em>' : ""}</b><small>${esc(l.audience || l.goal)}</small></span>
            <span class="lvlprog">${d}/${cs.length}</span></button>`;
        }).join("")}
      </div></details>`;
  }

  // ---- swipeable concept cards
  function deckOf(lvl) {
    const todo = conceptsOf(lvl).filter((c) => !state.learned[c.term]);
    const back = later.map((t) => todo.find((c) => c.term === t)).filter(Boolean);
    return [...todo.filter((c) => !later.includes(c.term)), ...back];
  }
  function cardHtml(c, lvl, k, hint) {
    const m = moduleOf(lvl, c), refs = conceptItems[c.term] || [];
    return `<article class="scard${hint ? " hint" : ""}" data-deck="cards" data-card="${esc(c.term)}" style="--k:${k}"${k ? ' aria-hidden="true"' : ""}>
      <span class="stamp yes" aria-hidden="true">GOT IT</span><span class="stamp no" aria-hidden="true">LATER</span>
      <div class="scard-top">${k ? `<span class="mchip">${esc(lvl.name)}</span>` : levelMenu()}
        <span class="mchip">Module ${m + 1} · ${esc(lvl.modules[m].title)}</span></div>
      ${refs.length ? `<span class="innews">in today's news</span>` : ""}
      <h3>${esc(c.term)}</h3>
      <p class="ex">${esc(c.explainer)}</p>
      <div class="why"><b>Why it matters</b>${esc(c.why)}</div>
      ${refs.length ? `<div class="refs"><b>Spotted today</b>${refs.slice(0, 2).map((i) =>
        `<a href="${safeUrl(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a>`).join("")}</div>` : ""}
    </article>`;
  }
  const NEW_USER_SWIPES = 3; // show the swipe hint until someone has swiped this many times
  function renderDeck() {
    const lvl = levelOf(state.level), all = conceptsOf(lvl), deck = deckOf(lvl);
    const nextLvl = curriculum.levels[LEVEL_IDS.indexOf(lvl.id) + 1];
    const pct = Math.round((100 * (all.length - deck.length)) / all.length);
    const isNew = (state.swipes || 0) < NEW_USER_SWIPES;
    const head = `<div class="group-head"><h2>Concept cards</h2>${deck.length && isNew
      ? `<span class="swipehint" aria-hidden="true"><span class="l">← Later</span><span class="hand">👆</span><span class="r">Got it →</span></span>` : ""}</div>`;
    const undo = undoTerm ? `<button class="undo" data-undo>↶ Undo “${esc(undoTerm)}”</button>` : "";
    if (!deck.length) {
      $("#cards").innerHTML = `${head}<div class="deck-done"><div class="scard-top">${levelMenu()}</div><div class="big">🏆</div><h3>${esc(lvl.name)} complete</h3>
        <p class="muted">You've learned all ${all.length} concepts at this level.</p>
        ${nextLvl ? `<button class="btn" data-level="${nextLvl.id}">Start ${esc(nextLvl.name)} →</button>`
          : `<p class="muted">That's the whole path. The daily quiz keeps it fresh.</p>`}
        <div class="under">${undo}</div></div>`;
      return;
    }
    const stack = deck.slice(0, 3).map((c, k) => cardHtml(c, lvl, k, isNew && k === 0)).reverse().join("");
    $("#cards").innerHTML = `${head}
      <div class="deck">${stack}</div>
      <div class="under">${undo}</div>
      ${pct >= 80 && nextLvl ? `<div class="nudge"><span>🎉 ${pct}% of ${esc(lvl.name)} done. Ready for more?</span>
        <button class="btn ghost" data-level="${nextLvl.id}">Try ${esc(nextLvl.name)}</button></div>` : ""}`;
  }

  // ---- swipe engine shared by the concept cards and the quiz
  const topOf = (deck) => $(`.scard[data-deck="${deck}"]:not([aria-hidden])`);
  function setCardPos(card, dx) {
    card.style.transform = dx ? `translateX(${dx}px) rotate(${dx / 18}deg)` : "";
    card.style.setProperty("--yes", Math.max(0, Math.min(1, dx / 90)));
    card.style.setProperty("--no", Math.max(0, Math.min(1, -dx / 90)));
  }
  const canSwipe = (card) => card.dataset.deck === "cards" || card.dataset.ready === "1";
  function flyOut(card, dir) {
    if (card.classList.contains("fly")) return;
    if (!canSwipe(card)) { card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake"); return; }
    card.classList.remove("dragging", "hint", "nudge-next");
    card.classList.add("fly");
    setCardPos(card, dir * (window.innerWidth * 0.9 + 200));
    setTimeout(() => (card.dataset.deck === "cards" ? commitSwipe(card.dataset.card, dir) : nextQuestion()), 260);
  }
  function commitSwipe(term, dir) {
    later = later.filter((t) => t !== term);
    if (dir > 0) { state.learned[term] = localDate(); markActive(); undoTerm = term; }
    else { later.push(term); undoTerm = null; }
    state.swipes = (state.swipes || 0) + 1;
    save(); renderDeck(); renderBar(); refreshMore(); renderHeader();
  }

  let drag = null;
  document.addEventListener("pointerdown", (e) => {
    const card = e.target.closest(".scard:not([aria-hidden])");
    if (!card || card.classList.contains("fly") || e.button > 0) return;
    if (e.target.closest("a, button:not(:disabled), summary, .lvlpanel")) return;
    drag = { card, x: e.clientX, y: e.clientY, dx: 0, id: e.pointerId, live: false };
  });
  document.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.live) {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { drag = null; return; } // a scroll, not a swipe
      if (Math.abs(dx) < 6) return;
      drag.live = true; drag.card.classList.remove("hint", "nudge-next"); drag.card.classList.add("dragging");
      try { drag.card.setPointerCapture(e.pointerId); } catch (_) {}
    }
    // an unanswered quiz card only budges a little
    drag.dx = canSwipe(drag.card) ? dx : dx * 0.15;
    setCardPos(drag.card, drag.dx);
  });
  const endDrag = () => {
    if (!drag) return;
    const { card, dx, live } = drag; drag = null;
    if (!live) return;
    if (Math.abs(dx) > 90 && canSwipe(card)) flyOut(card, Math.sign(dx));
    else {
      card.classList.remove("dragging"); setCardPos(card, 0);
      if (!canSwipe(card)) { card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake"); }
    }
  };
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);
  // Arrow keys swipe whichever stack is nearest the middle of the screen
  document.addEventListener("keydown", (e) => {
    if ($("#tab-learn").hidden || e.target.closest?.("input,textarea,select,summary")) return;
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const mid = innerHeight / 2;
    const c = [topOf("cards"), topOf("quiz")].filter(Boolean)
      .sort((a, b) => Math.abs(a.getBoundingClientRect().top + a.offsetHeight / 2 - mid) - Math.abs(b.getBoundingClientRect().top + b.offsetHeight / 2 - mid))[0];
    if (!c) return;
    e.preventDefault(); flyOut(c, e.key === "ArrowRight" ? 1 : -1);
  });

  // ---- daily quiz: a stack of question cards; answer, then swipe for the next
  function quizState() {
    return state.quiz[today.date] ||= { answers: [], finished: false, score: 0, total: today.quiz.length, wrongTerms: [] };
  }
  const answeredQ = (qs, k) => qs.answers[k] !== undefined && qs.answers[k] !== null;
  function nextQuestion() {
    const qs = quizState(), n = today.quiz.length;
    let k = quizPos + 1;
    while (k < n && answeredQ(qs, k)) k++;
    if (k >= n) { const first = today.quiz.findIndex((_, j) => !answeredQ(qs, j)); k = first < 0 ? n : first; }
    quizPos = k;
    state.qswipes = (state.qswipes || 0) + 1; save();
    renderQuizBox(); renderBar();
    if ($("#quiz").getBoundingClientRect().top < 0) $("#quiz").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function renderQuizBox(justAnswered = false) {
    const el = $("#quiz"), qs = quizState(), n = today.quiz.length;
    if (quizPos === null) { quizPos = today.quiz.findIndex((_, k) => !answeredQ(qs, k)); if (quizPos < 0) quizPos = n; }
    const head = (hint) => `<div class="group-head"><h2>Daily quiz</h2>${hint || ""}</div>`;
    if (quizPos >= n) {
      const round = today.quiz.filter((q, k) => qs.answers[k] === q.answer).length;
      const missed = [...new Set(today.quiz.filter((q, k) => answeredQ(qs, k) && qs.answers[k] !== q.answer).map((q) => q.term).filter(Boolean))];
      el.innerHTML = `${head()}<div class="score"><div class="big">${round}/${n}</div>
        <p>${round === n ? "Perfect score! 🎉" : round / n >= .6 ? "Nice work. See you tomorrow for a new one." : "Good practice. A new quiz arrives tomorrow."}</p>
        ${qs.practice ? `<p class="muted">First try today: ${qs.score}/${qs.total} (that one counts for your stats)</p>` : ""}
        ${missed.length ? `<p class="lbl">Brush up on</p><div class="row center">${missed.map((t) => `<button class="tag" data-term="${esc(t)}">↺ ${esc(t)}</button>`).join("")}</div>` : ""}
        <button class="btn ghost" data-retake>Practice again</button></div>`;
      return;
    }
    const q = today.quiz[quizPos], a = qs.answers[quizPos], done = answeredQ(qs, quizPos);
    const opts = q.options.map((o, j) => {
      let cls = "opt";
      if (done && j === q.answer) cls += " correct";
      else if (done && j === a) cls += " wrong";
      return `<button class="${cls}" data-q="${quizPos}" data-a="${j}" ${done ? "disabled" : ""}>${esc(o)}</button>`;
    }).join("");
    const src = q.item_id && itemsById[q.item_id];
    const last = today.quiz.every((_, k) => k === quizPos || answeredQ(qs, k));
    const left = today.quiz.filter((_, k) => k !== quizPos && !answeredQ(qs, k)).length;
    const shells = Array.from({ length: Math.min(2, left + 1) }, (_, i) => i + 1).reverse()
      .map((k) => `<div class="scard shell" style="--k:${k}" aria-hidden="true"></div>`).join("");
    const isNew = (state.qswipes || 0) < NEW_USER_SWIPES;
    const hint = done && isNew ? `<span class="swipehint one" aria-hidden="true"><span class="hand">👆</span><span class="r">Swipe for ${last ? "score" : "next"} →</span></span>` : "";
    el.innerHTML = `${head(hint)}<div class="deck">${shells}
      <article class="scard qcard${done && justAnswered ? " nudge-next" : ""}" data-deck="quiz" data-ready="${done ? 1 : 0}" style="--k:0">
        <span class="stamp yes" aria-hidden="true">${last ? "SCORE" : "NEXT"}</span><span class="stamp no" aria-hidden="true">${last ? "SCORE" : "NEXT"}</span>
        <div class="num">Question ${quizPos + 1} of ${n}${q.type === "tf" ? " · true or false" : ""}</div>
        <h3>${esc(q.question)}</h3><div class="opts">${opts}</div>
        ${done ? `<div class="explain"><b class="${a === q.answer ? "ok" : "no"}">${a === q.answer ? "Correct!" : "Not quite."}</b>
          ${esc(q.explanation)} ${src ? `<a href="${safeUrl(src.url)}" target="_blank" rel="noopener">Source →</a>` : ""}</div>` : ""}
      </article></div>`;
  }

  // ---- everything else, folded away until needed
  function renderPath() {
    const box = $("#lr-path"); if (!box) return;
    const lvl = levelOf(state.level);
    box.innerHTML = lvl.modules.map((m, k) => {
      const md = m.concepts.filter((c) => state.learned[c.term]).length;
      return `<div class="module"><div class="mhead"><span>Module ${k + 1} · ${esc(m.title)}</span><span class="count">${md}/${m.concepts.length}</span></div>
        <div class="list">${m.concepts.map((c) => conceptRow(c)).join("")}</div></div>`;
    }).join("");
    const all = conceptsOf(lvl);
    const c = $("#lr-path-count"); if (c) c.textContent = `${all.filter((x) => state.learned[x.term]).length}/${all.length}`;
  }

  function renderMore() {
    const lvl = levelOf(state.level);
    const reading = [...today.news, ...today.blogs, ...today.podcasts, ...today.papers].filter((i) => i.level === lvl.id);
    const { quizzes, acc } = quizStats();
    const weekAgo = shiftDay(localDate(), -6);
    const thisWeek = Object.values(state.read).filter((r) => r.date >= weekAgo).length;
    const days = new Set(state.days), t = localDate();
    const cal = Array.from({ length: 28 }, (_, i) => {
      const d = shiftDay(t, i - 27);
      return `<div class="${days.has(d) ? "on" : ""}${d === t ? " today" : ""}" title="${d}"></div>`;
    }).join("");
    const last = quizzes.slice(-14);
    const bars = last.length ? `<div class="bars">${last.map(([d, q]) =>
      `<div class="bar" style="height:${Math.max(3, (100 * q.score) / q.total)}%" title="${d}: ${q.score}/${q.total}"><span>${d.slice(8)}</span></div>`).join("")}</div>` : "";
    const weak = {};
    quizzes.forEach(([, q]) => (q.wrongTerms || []).forEach((w) => (weak[w] = (weak[w] || 0) + 1)));
    const weakList = Object.entries(weak).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const saved = Object.entries(state.saved).sort(([, a], [, b]) => b.date.localeCompare(a.date));
    const health = today.sources || [], bad = health.filter((h) => !h.ok);
    const chev = `<span class="chev" aria-hidden="true"></span>`;

    $("#lr-more").innerHTML = `
      <details class="fold"><summary><span>📚 All ${esc(lvl.name)} concepts</span><span class="count" id="lr-path-count"></span>${chev}</summary>
        <div id="lr-path" class="fold-body"></div></details>
      <details class="fold"><summary><span>📖 Today's reading at your level</span><span class="count">${reading.length}</span>${chev}</summary>
        <div class="fold-body">${section("reading-" + lvl.id, "Reading", reading)
          || `<p class="muted">No ${esc(lvl.name.toLowerCase())} items today. Check back tomorrow, or try another level.</p>`}</div></details>
      <details class="fold"><summary><span>📈 Your activity</span><span class="count">🔥 ${streak()} · best ${longestStreak()}</span>${chev}</summary>
        <div class="fold-body">
          <div class="minis"><div><b>${thisWeek}</b><span>read this week</span></div><div><b>${acc}</b><span>quiz accuracy</span></div>
            <div><b>${Object.keys(state.learned).length}</b><span>concepts learned</span></div></div>
          <div class="activity"><div><p class="lbl">Last 4 weeks</p><div class="cal">${cal}</div></div>
            ${bars ? `<div class="grow"><p class="lbl">Quiz scores</p>${bars}</div>` : ""}</div>
          ${weakList.length ? `<p class="lbl">Missed in quizzes</p><div class="row">${weakList.map(([w, k]) =>
            `<button class="tag" data-term="${esc(w)}">${esc(w)} · ${k}×</button>`).join("")}</div>` : ""}
        </div></details>
      <details class="fold"><summary><span>★ Saved for later</span><span class="count">${saved.length}</span>${chev}</summary>
        <div class="fold-body">${saved.length ? `<ul class="saved">${saved.map(([id, s]) => `<li><a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>
          <span class="muted">· ${esc(s.source)}</span> <button class="act" data-unsave="${esc(id)}">remove</button></li>`).join("")}</ul>`
          : `<p class="muted">Tap the bookmark on any story to keep it here.</p>`}</div></details>
      <details class="fold glossary-box"><summary><span>🔤 Glossary</span><span class="count">${Object.keys(glossary).length}</span>${chev}</summary>
        <div class="fold-body"><input class="search" id="gl-search" type="search" placeholder="Search terms…" aria-label="Search glossary">
        <div class="cards" id="gl-list" style="margin-top:10px"></div></div></details>
      <details class="fold"><summary><span>⚙️ Backup &amp; sources</span><span class="count">${health.length - bad.length}/${health.length} sources OK</span>${chev}</summary>
        <div class="fold-body"><p class="muted" style="margin-top:0">Your progress lives only in this browser. Export it to keep a copy or move it to another device.</p>
          <div class="tools"><button class="btn ghost" id="export">Export progress</button>
            <label class="btn ghost">Import progress<input type="file" id="import" accept="application/json" hidden></label></div>
          <p class="lbl">Sources · updated ${esc(ago(today.generated_at))}</p>
          <ul class="health">${health.map((h) => `<li class="${h.ok ? "" : "bad"}" title="${esc(h.error || "")}">${h.ok ? "✓" : "✗"} ${esc(h.name)} <span class="muted">${h.ok ? h.count : esc((h.error || "").slice(0, 40))}</span></li>`).join("")}</ul>
        </div></details>`;

    renderPath();
    renderGlossary("");
    $("#gl-search").addEventListener("input", (e) => renderGlossary(e.target.value));
    $("#lr-more").querySelectorAll("[data-unsave]").forEach((b) => b.addEventListener("click", () => {
      delete state.saved[b.dataset.unsave]; save(); refreshMore(); renderToday();
    }));
    $("#export").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 1)], { type: "application/json" });
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `ai-digest-progress-${localDate()}.json` });
      a.click(); URL.revokeObjectURL(a.href);
    });
    $("#import").addEventListener("change", async (e) => {
      try {
        const incoming = JSON.parse(await e.target.files[0].text());
        state.read = { ...incoming.read, ...state.read };
        state.saved = { ...incoming.saved, ...state.saved };
        state.quiz = { ...incoming.quiz, ...state.quiz };
        state.days = [...new Set([...(incoming.days || []), ...state.days])].sort();
        state.learned = { ...incoming.learned, ...state.learned };
        save(); renderAll(); alert("Progress imported and merged.");
      } catch (err) { alert("That file doesn't look like an AI Digest export."); }
    });
  }

  // re-render the folded sections but keep the ones you opened open
  function refreshMore() {
    const folds = [...document.querySelectorAll("#lr-more > .fold")];
    const open = folds.map((d) => d.open);
    const rows = [...document.querySelectorAll("#lr-path details[open]")].map((d) => d.dataset.concept);
    const q = $("#gl-search")?.value || "";
    renderMore();
    document.querySelectorAll("#lr-more > .fold").forEach((d, i) => (d.open = !!open[i]));
    document.querySelectorAll("#lr-path [data-concept]").forEach((d) => { if (rows.includes(d.dataset.concept)) d.open = true; });
    if (q) { $("#gl-search").value = q; renderGlossary(q); }
  }

  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.lvlmenu[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; });
    const lv = e.target.closest("[data-level]");
    if (lv) { state.level = lv.dataset.level; later = []; undoTerm = null; save(); renderLearn(); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
    const jump = e.target.closest("[data-jump]");
    if (jump) {
      if ($("#tab-learn").hidden) showTab("learn");
      document.getElementById(jump.dataset.jump)?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (e.target.closest("[data-undo]")) {
      if (undoTerm) { delete state.learned[undoTerm]; undoTerm = null; save(); renderDeck(); renderBar(); refreshMore(); }
      return;
    }
    const ln = e.target.closest("[data-learn]");
    if (ln) {
      const term = ln.dataset.learn;
      if (state.learned[term]) delete state.learned[term]; else { state.learned[term] = localDate(); markActive(); }
      save(); refreshMore(); renderDeck(); renderBar(); renderHeader();
      const row = [...document.querySelectorAll("#lr-path [data-concept]")].find((d) => d.dataset.concept === term);
      if (row) row.open = true;
      return;
    }
    const b = e.target.closest("[data-q]");
    if (b && !b.disabled) {
      const qs = quizState(), i = +b.dataset.q, a = +b.dataset.a;
      qs.answers[i] = a;
      if (!qs.practice) {
        const q = today.quiz[i];
        if (a !== q.answer && q.term && !qs.wrongTerms.includes(q.term)) qs.wrongTerms.push(q.term);
        if (today.quiz.every((_, k) => answeredQ(qs, k))) {
          qs.finished = true;
          qs.score = today.quiz.filter((q, k) => qs.answers[k] === q.answer).length;
          qs.total = today.quiz.length;
          markActive();
        }
      }
      save(); renderQuizBox(true); renderBar(); renderHeader();
      if (qs.finished && !qs.practice) refreshMore();
      return;
    }
    if (e.target.closest("[data-retake]")) {
      const qs = quizState(); qs.practice = true; qs.answers = []; quizPos = 0; save(); renderQuizBox(); renderBar();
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
  // Open a term: the concept in your path if it's there, otherwise its glossary entry.
  function focusTerm(name) {
    const key = name.toLowerCase();
    let el = [...document.querySelectorAll("#lr-path [data-concept]")].find((d) => d.dataset.concept.toLowerCase() === key);
    if (el) { el.closest("details.fold").open = true; el.open = true; }
    else {
      const box = $(".glossary-box"); if (box) box.open = true;
      $("#gl-search").value = name; renderGlossary(name);
      el = $("#gl-list details"); if (el) el.open = true;
    }
    if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash"); }
  }

  // ------------------------------------------------------------ boot
  function renderAll() {
    renderToday(); renderLearn(); renderHeader();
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
    if (hash === "quiz") $("#quiz")?.scrollIntoView();
  }
  hookMini();
  load();
})();
