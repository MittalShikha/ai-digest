# AI Daily Digest — Requirements (Draft v0.1)

_Status: **v1.0, approved** (decisions recorded in section 10)._

## 1. Purpose

One personal website that brings together the AI content I want each day, so I don't have to visit many apps and sites. It should help me build a long-term learning habit by:

1. keeping me current with **top AI news**,
2. pointing me to **podcasts, blogs and research** worth my time,
3. **testing what I learned** with quizzes and short explainers on the technologies that appear in that content.

## 2. Hard constraints

| # | Constraint | What it means for the design |
|---|-----------|-------------------------------|
| C1 | **No cost at all** | Free hosting, free content sources (public RSS/Atom feeds and free public APIs), no paid APIs, no paid database, no paid domain. |
| C2 | **Fetches content on its own every day** | A scheduled job runs once a day at a fixed time, gets new content, and republishes the site. I don't have to do anything. |

## 3. Proposed architecture (all free)

```
 ┌───────────────────────────┐   daily cron    ┌─────────────────────────────┐
 │ GitHub Actions (free)     │ ─────────────▶ │ fetch script (Python)       │
 │  - scheduled workflow     │                │  - read RSS/Atom + APIs     │
 └───────────────────────────┘                │  - dedupe, rank, tag        │
                                              │  - build explainers + quiz  │
                                              │  - write data/*.json        │
                                              └──────────────┬──────────────┘
                                                             │ commit
                                                             ▼
                                              ┌─────────────────────────────┐
                                              │ GitHub Pages (free hosting) │
                                              │ static HTML/CSS/JS site     │
                                              │ reads data/*.json           │
                                              └─────────────────────────────┘
   Your progress (read items, quiz scores, streak) → saved in your browser (localStorage)
```

- **No server and no database.** The site is static files. All the work happens in the daily job.
- **Hosting:** GitHub Pages, at `https://<your-username>.github.io/ai-digest/`.
- **Scheduler:** GitHub Actions `schedule:` cron, plus a "Run now" button for manual refreshes.

## 4. Content sources (free and open)

The source list lives in one config file (`sources.yaml`), so I can add or remove sources without changing code.

| Section | Example sources (RSS/Atom or free API) |
|---------|------------------------------------------|
| **Top news** | MIT Technology Review (AI), The Verge (AI), TechCrunch (AI), VentureBeat (AI), Ars Technica (AI), Hacker News (Algolia API, filtered to AI stories with a minimum number of points) |
| **Blogs** (labs and practitioners) | OpenAI, Google DeepMind, Google Research, Hugging Face, Meta AI, Microsoft Research, BAIR, Simon Willison, Lilian Weng, Sebastian Raschka, The Gradient |
| **Podcasts** | Latent Space, Practical AI, TWIML AI, Last Week in AI, Lex Fridman, Dwarkesh Podcast, Hard Fork (links to the episode and audio; the audio file is not hosted on the site) |
| **Research** (optional) | Hugging Face Daily Papers, arXiv cs.AI / cs.CL / cs.LG (top N only) |

Rules:
- Only title, short summary, source, date and link are shown. Full articles stay on the original site, which respects copyright.
- Items are deduplicated across sources (by URL and similar titles).
- News is ranked by recency, plus a boost when several sources cover the same story.
- If a source fails, it is skipped and logged, and the rest of the build carries on.

## 5. Functional requirements

### 5.1 Today page (home)
- **FR-1** Show today's digest: about 10 top news stories, about 5 blog posts, about 3 podcast episodes, and optionally about 5 papers.
- **FR-2** Each card shows the title, source, date, a 1–2 line summary, the estimated read or listen time, and tags (e.g. "LLM", "agents", "robotics").
- **FR-3** I can mark an item as **read/listened** and **bookmark** it.
- **FR-4** Show the "last updated" time of the most recent refresh.

### 5.2 Learn: technology explainers
- **FR-5** Pull the key AI technologies and terms that appear in that day's content (e.g. "Mixture of Experts", "RAG", "diffusion model").
- **FR-6** For each term, show a **short explainer** (3–5 sentences), links to the items that mention it, and a link to learn more.
- **FR-7** Keep a growing **glossary** of every term seen so far, with search.

### 5.3 Quiz
- **FR-8** A **daily quiz** of 5–10 questions based on that day's content and explainers. Formats: multiple choice and true/false.
- **FR-9** Instant feedback with the correct answer, a short explanation, and a link to the source item.
- **FR-10** Keep quiz history and scores over time.

### 5.4 Habit and progress
- **FR-11** A **daily streak**: the day counts once I read at least one item or finish the quiz.
- **FR-12** A simple stats page: items read per week, quiz accuracy over time, and topics I'm weak on.
- ~~**FR-13** Archive of previous days~~ — out of scope for v1 (only the glossary and your quiz history persist).

### 5.5 Automation
- **FR-14** The site refreshes automatically once a day at a set time (time zone to be confirmed).
- **FR-15** It can also be refreshed by hand from GitHub ("Run workflow").
- **FR-16** If a daily run fails, GitHub emails me (built into Actions).

## 6. Non-functional requirements

- **NFR-1 Cost:** ₹0 / $0 per month, running indefinitely.
- **NFR-2 Mobile-first:** works well on a phone. Light and dark mode.
- **NFR-3 Fast:** loads in under 2 seconds. No heavy frameworks.
- **NFR-4 Maintainable:** sources are set in config, the code is small and readable, and there is a README with setup steps.
- **NFR-5 Privacy:** no tracking or analytics. Progress stays on my device unless I choose otherwise.
- **NFR-6 Reliable:** one broken feed never breaks the site. The last good data is kept.

## 7. Out of scope (v1)
- User accounts or multiple users
- Push or email notifications (could come in v2)
- Hosting podcast audio or full article text
- Paid AI APIs

## 8. Main technical decision: how are explainers and quizzes made for free?

Good quizzes and explainers need some language understanding. The free options:

| Option | Quality | Setup | Notes |
|--------|---------|-------|-------|
| **A. GitHub Models (free tier)** — free LLM access from inside GitHub Actions, using the built-in token | ★★★★ | None beyond GitHub | Free rate limits are well above one run a day. Recommended. |
| **B. Google Gemini API free tier** | ★★★★ | Create a free API key and save it as a repo secret | Good fallback. Free-tier terms can change. |
| **C. No AI (rule-based)** — terms matched against a curated AI glossary, definitions from the Wikipedia API, template quizzes | ★★ | None | Fully open with no API at all, but the questions are more mechanical. |

Proposal: **A as the main option, with C as an automatic fallback**, so the site still works if the free LLM tier is unavailable.

## 9. Open questions for you

1. **Quiz/explainer generation:** OK with option A (+ C fallback), or do you prefer B or C?
2. **Refresh time and time zone:** e.g. 6:30 AM IST?
3. **Hosting account:** Do you have a GitHub account, or are you willing to create one (free)? Which repo name should I use?
4. **Devices:** Do you need progress and streaks to sync between phone and laptop, or is per-device fine for v1?
5. **Research papers section:** include it, or keep it to news, blogs and podcasts?
6. **Sources:** any must-have or must-avoid sources beyond section 4?

## 10. Decisions (confirmed 2026-12-01)

| Question | Decision |
|----------|----------|
| Quiz/explainer engine | **GitHub Models free tier** (built-in `GITHUB_TOKEN`), with **automatic rule-based fallback** (curated glossary + template quizzes) |
| Refresh time | **8:00 AM IST** daily (= `30 2 * * *` UTC cron) |
| Hosting | **GitHub Pages**, deployed by the same GitHub Actions workflow |
| Research papers | **Included** (Hugging Face Daily Papers) |
| Cross-device sync | **Not in v1**. Progress is kept per device in the browser |
| Archive | **Not in v1**. Today's digest only; the glossary builds up over time |

Note: GitHub turns off scheduled workflows after 60 days with no repository activity. The daily data commit counts as activity, so the schedule stays on.
