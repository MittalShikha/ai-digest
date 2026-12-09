# 🧠 AI Daily Digest

A personal, **free** website that collects the day's AI news, blogs, podcasts and research papers in one place. It explains the technologies they mention and gives you a daily quiz to build a long-term learning habit.

- **Today**: about 12 top news stories (deduped and ranked; stories covered by several outlets rank higher), the latest blog posts, podcast episodes with an inline player, and Hugging Face trending papers.
- **My Learning**: one page for learning and progress.
  - A thin bar under the tabs shows your progress in each section: Cards (concepts learned at your level) and Quiz (today's questions answered).
  - **Concept cards**: about 17 per level, each explained for that level and linked to today's news. Swipe right when you understand a card, and left to see it again later. The level switcher (Beginner, Intermediate or Proficient) sits on the card itself.
  - **Daily quiz**: 8 question cards on today's content. Tap an answer to see the explanation, then swipe for the next question.
  - New visitors see a short swipe hint until they've swiped a few times. On a keyboard, the ← and → arrow keys swipe too.
  - Folded sections hold everything else: all concepts, reading at your level, your activity (streak, 4-week calendar, quiz trend, missed topics), saved items, the glossary, and backup/source health.

See [REQUIREMENTS.md](REQUIREMENTS.md) for the full spec.

## How it works (₹0 / $0)

| Piece | Free service |
|-------|--------------|
| Daily refresh at **8:00 AM IST** | GitHub Actions cron (`.github/workflows/daily.yml`) |
| Content | Public RSS/Atom feeds, Hacker News Algolia API, Hugging Face Daily Papers API (`sources.yaml`) |
| Explainers and quiz | **Google Gemini** free tier (one call a day), then **GitHub Models** through the built-in `GITHUB_TOKEN`; falls back to a rule-based generator automatically |
| Hosting | GitHub Pages (static files in `docs/`) |
| Your progress | Your browser's localStorage (no account, no tracking) |

## One-time setup (about 5 minutes)

1. **Create a public GitHub repo** named `ai-digest` and push this folder to it (`main` branch).
   _GitHub Pages and Actions are free for public repos. Only the content digest is public. Your reading progress never leaves your browser._
2. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Optional but recommended, for AI-written quizzes and explainers: create a free Gemini API key at [aistudio.google.com](https://aistudio.google.com/apikey). Then add it under **Settings → Secrets and variables → Actions → New repository secret** with the name `GEMINI_API_KEY`.
4. Go to **Actions → Daily digest → Run workflow** to build the first digest. It takes about 1–2 minutes.
5. Open **`https://<your-username>.github.io/ai-digest/`**. Bookmark it, or use "Add to Home Screen" on your phone.

From then on it refreshes itself every day at 8:00 AM IST. If a run fails, GitHub emails you.

## Customizing

- **Add or remove sources:** edit `sources.yaml`. Any RSS/Atom feed works. Add `ai_filter: true` for general feeds so only AI-related items are kept.
- **Change the refresh time:** edit the `cron` line in `.github/workflows/daily.yml` (it is in UTC; IST = UTC + 5:30).
- **Change the LLM:** set `GEMINI_MODELS` (e.g. `gemini-2.5-flash`) or `GH_MODELS` (e.g. `openai/gpt-4.1-mini`) to a comma-separated list of model IDs. The page footer of the quiz data (`engine` in `today.json`) shows which model wrote today's content.
- **Add glossary terms:** add entries to `scripts/glossary_seed.json`. These drive term detection and the no-LLM fallback.

## Run locally

```bash
pip install -r requirements.txt
```

```bash
python scripts/build_digest.py --no-llm
```

```bash
cd docs && python -m http.server 8000
```

To test without network access: `python tests/make_fixtures.py fixtures && python scripts/build_digest.py --offline fixtures`.

## Storage

The repo stays small (about 4–5 MB of Git history a year):
- `docs/data/today.json` is replaced every day.
- `quiz_history.json` keeps 14 days and `seen.json` keeps 7 days.
- `glossary.json` grows only by new terms, with at most 6 links each.
- `seen.json` records which stories were already shown, so repeats from earlier days drop to the bottom of the ranking.
- Reading progress lives in each visitor's browser, never in the repo.
- Keep binary files (like `docs/og.png`) small and rarely changed, because Git keeps every version.

## Notes

- Only titles, short summaries and links are shown. Full content stays on the publishers' sites.
- One broken feed never breaks the site. It shows as ✗ under **My Learning → Backup & sources**, and the rest carries on.
- GitHub pauses scheduled workflows after 60 days with no repository activity. The daily data commit keeps it active.
