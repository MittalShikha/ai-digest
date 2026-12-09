# AI Daily Digest: notes for AI coding sessions

A free personal site: daily AI news, blogs, podcasts and papers, plus a learning layer (levelled concept cards and a daily quiz). Live at https://mittalshikha.github.io/ai-digest/. Everything runs at $0: GitHub Actions builds the data, GitHub Pages hosts a static site, and progress lives in the visitor's browser.

## Layout
- `scripts/build_digest.py`: fetch (RSS/Atom, Hacker News Algolia, HF Daily Papers), dedupe and rank, write leads, tag levels and concepts, then build the quiz. Writes `docs/data/*.json`.
- `scripts/llm.py`: quiz and explainers via Gemini (`GEMINI_API_KEY` secret), then GitHub Models; `scripts/fallback.py` is the rule-based backup.
- `sources.yaml`: feeds, limits, per-source `level:`. `scripts/glossary_seed.json`: term list.
- `docs/`: the site (vanilla HTML/CSS/JS, no build step). `app.js` has three tabs: Today, Podcasts, My Learning. `curriculum.json` holds the levelled learning path (Beginner, Intermediate, Proficient).
- `docs/data/` is rewritten by the bot every day; don't commit local test data there (`git checkout docs/data` after offline builds).
- `.github/workflows/daily.yml`: cron `30 2 * * *` (8:00 AM IST), also runs on push to main.

## My Learning page (current design)
- Thin sticky split bar under the tabs: Cards x/N (current level) | Quiz x/8 (today).
- Swipeable concept cards (right = got it, left = later); level dropdown sits inside the top card.
- Swipeable quiz cards below: answer, then swipe for the next one. No buttons; first-time hints fade after 3 swipes.
- Folded sections: all concepts, reading at your level, activity, saved, glossary, backup and sources.
- State: localStorage key `aidigest:v1` (`read, saved, quiz, days, level, learned, swipes, qswipes`).

## Working here
- Test locally: `cd docs && python3 -m http.server 8765`, then Playwright (pre-installed) at phone and desktop sizes.
- Offline build: `python3 tests/make_fixtures.py F && python3 scripts/build_digest.py --offline F`.
- Commit as `Claude <noreply@anthropic.com>`; push to main deploys automatically.
- Don't use third-party readers or other tricks to get around sites that block bots or paywalls. Show only titles, short excerpts and links.

## Roadmap (agreed order)
1. Real AI-written quiz and explainers (Gemini free tier). Needs the `GEMINI_API_KEY` repo secret.
2. Redesign into a finite 5-minute "daily deck" (stories, then a concept, then the quiz, then "done for today") with a fresh visual identity. Wireframe first.
3. Wordle-style shareable daily result, plus spaced repetition tied to concepts that reappear in the news.
4. Make it forkable for any topic, with a "build your own in 10 minutes" README.
5. Publish: launch post with a screen recording, then a build-in-public series.
