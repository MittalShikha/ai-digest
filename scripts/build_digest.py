#!/usr/bin/env python3
"""Build the daily AI digest.

Fetches news, blogs, podcasts and papers from free sources (see sources.yaml),
ranks and dedupes them, detects AI technologies mentioned, generates explainers
and a quiz (GitHub Models free tier, or a rule-based fallback), and writes
docs/data/today.json + docs/data/glossary.json for the static site.

Usage:
  python scripts/build_digest.py                 # normal run (used by GitHub Actions)
  python scripts/build_digest.py --no-llm        # force rule-based quiz/explainers
  python scripts/build_digest.py --offline DIR   # read feeds from local fixture files (testing)
"""
from __future__ import annotations

import argparse
import calendar
import hashlib
import html
import json
import os
import random
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qsl, urlencode

import feedparser
import requests
import yaml

sys.path.insert(0, str(Path(__file__).parent))
import llm  # noqa: E402
import fallback  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "docs" / "data"
SEED_PATH = Path(__file__).parent / "glossary_seed.json"
UA = "Mozilla/5.0 (compatible; AIDailyDigest/1.0; personal RSS reader)"
NOW = datetime.now(timezone.utc)

AI_RE = re.compile(
    r"\b(AI|A\.I\.|artificial intelligence|LLMs?|GPT[-\w.]*|ChatGPT|Claude|Gemini|Llama|Mistral|DeepSeek|Qwen|"
    r"OpenAI|Anthropic|DeepMind|Hugging ?Face|machine learning|neural|transformer|diffusion|agents?|agentic|"
    r"chatbots?|copilot|Nvidia|GPUs?|model weights|language models?|deep learning|reasoning model|RAG)\b",
    re.I,
)


# ---------------------------------------------------------------- helpers
def slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def clean_url(url: str) -> str:
    try:
        parts = urlsplit(url)
        q = [(k, v) for k, v in parse_qsl(parts.query) if not k.lower().startswith(("utm_", "ref", "source"))]
        return urlunsplit((parts.scheme, parts.netloc.lower(), parts.path.rstrip("/"), urlencode(q), ""))
    except Exception:
        return url


def item_id(url: str) -> str:
    return hashlib.sha1(clean_url(url).encode()).hexdigest()[:10]


def strip_html(text: str, limit: int = 300) -> str:
    text = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", text or "", flags=re.S | re.I)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    text = re.sub(r"\s+", " ", text).strip()
    # Drop common feed boilerplate
    text = re.sub(r"(The post .* appeared first on .*|Continue reading.*|Read more.*)$", "", text).strip()
    if len(text) > limit:
        text = text[:limit].rsplit(" ", 1)[0].rstrip(",.;:") + "…"
    return text


def parse_date(entry) -> datetime | None:
    for key in ("published_parsed", "updated_parsed", "created_parsed"):
        t = entry.get(key)
        if t:
            return datetime.fromtimestamp(calendar.timegm(t), tz=timezone.utc)
    return None


def parse_duration(raw) -> int | None:
    """itunes:duration -> minutes."""
    if not raw:
        return None
    raw = str(raw).strip()
    try:
        if ":" in raw:
            secs = 0
            for p in raw.split(":"):
                secs = secs * 60 + int(float(p))
        else:
            secs = int(float(raw))
        return max(1, round(secs / 60))
    except ValueError:
        return None


def title_tokens(title: str) -> set[str]:
    stop = {"the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with", "is", "its", "it", "as", "at",
            "by", "from", "new", "this", "that", "be", "are", "how", "why", "what", "says", "after", "will", "can"}
    return {w for w in re.findall(r"[a-z0-9]+", title.lower()) if w not in stop and len(w) > 2}


def similar(a: set, b: set) -> bool:
    if not a or not b:
        return False
    inter = len(a & b)
    return inter >= 3 and inter / min(len(a), len(b)) >= 0.6


# ---------------------------------------------------------------- fetching
class Fetcher:
    def __init__(self, offline_dir: Path | None):
        self.offline_dir = offline_dir
        self.session = requests.Session()
        self.session.headers["User-Agent"] = UA

    def get(self, name: str, url: str, ext: str) -> bytes:
        if self.offline_dir:
            path = self.offline_dir / f"{slug(name)}.{ext}"
            if not path.exists():
                raise FileNotFoundError(f"no fixture {path.name}")
            return path.read_bytes()
        last = None
        for attempt in range(3):
            try:
                r = self.session.get(url, timeout=25)
                r.raise_for_status()
                return r.content
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(2 * (attempt + 1))
        raise last  # type: ignore[misc]


def fetch_rss(f: Fetcher, src: dict, section: str) -> list[dict]:
    feed = feedparser.parse(f.get(src["name"], src["url"], "xml"))
    if not feed.entries:
        raise ValueError(f"no entries ({feed.get('bozo_exception', 'empty feed')})")
    items = []
    for e in feed.entries[:40]:
        link = e.get("link") or ""
        title = strip_html(e.get("title", ""), 200)
        if not link or not title:
            continue
        raw_summary = e.get("summary") or e.get("description") or ""
        content = ""
        if e.get("content"):
            content = " ".join(c.get("value", "") for c in e["content"])
        summary = strip_html(raw_summary or content)
        if src.get("ai_filter") and not AI_RE.search(f"{title} {summary}"):
            continue
        item = {
            "id": item_id(link),
            "section": section,
            "source": src["name"],
            "title": title,
            "url": link,
            "summary": summary,
            "published": (parse_date(e) or NOW).isoformat(),
        }
        words = len(strip_html(content or raw_summary, 10**7).split())
        if section in ("news", "blogs") and words > 150:
            item["minutes"] = max(1, round(words / 230))
        if section == "podcasts":
            item["minutes"] = parse_duration(e.get("itunes_duration"))
            for enc in e.get("enclosures", []):
                if str(enc.get("type", "")).startswith("audio"):
                    item["audio"] = enc.get("href")
                    break
        items.append(item)
    return items


def fetch_hn(f: Fetcher, src: dict, hours: int) -> list[dict]:
    since = int((NOW - timedelta(hours=hours)).timestamp())
    url = ("https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=500"
           f"&numericFilters=created_at_i>{since},points>={src.get('min_points', 80)}")
    data = json.loads(f.get(src["name"], url, "json"))
    items = []
    for h in data.get("hits", []):
        title = h.get("title") or ""
        if not AI_RE.search(title):
            continue
        hn_link = f"https://news.ycombinator.com/item?id={h['objectID']}"
        link = h.get("url") or hn_link
        items.append({
            "id": item_id(link),
            "section": "news",
            "source": "Hacker News",
            "title": title,
            "url": link,
            "discussion": hn_link,
            "summary": "",
            "comments": h.get("num_comments", 0),
            "published": datetime.fromtimestamp(h["created_at_i"], tz=timezone.utc).isoformat(),
            "points": h.get("points", 0),
        })
    return items


def fetch_hf_papers(f: Fetcher, src: dict) -> list[dict]:
    data = json.loads(f.get(src["name"], src["url"], "json"))
    items = []
    for d in data:
        p = d.get("paper", {})
        pid = p.get("id")
        if not pid:
            continue
        link = f"https://huggingface.co/papers/{pid}"
        items.append({
            "id": item_id(link),
            "section": "papers",
            "source": "Hugging Face Papers",
            "title": strip_html(d.get("title") or p.get("title", ""), 220),
            "url": link,
            "pdf": f"https://arxiv.org/pdf/{pid}",
            "summary": strip_html(p.get("summary", ""), 320),
            "published": d.get("publishedAt") or p.get("publishedAt") or NOW.isoformat(),
            "upvotes": p.get("upvotes", 0),
        })
    return items



# ---------------------------------------------------------------- relevance & leads
KEY_PLAYERS = re.compile(
    r"\b(OpenAI|Anthropic|DeepMind|Gemini|GPT-?\d|ChatGPT|Claude|Llama|Meta AI|Mistral|DeepSeek|Qwen|Nvidia|xAI|Grok|"
    r"Hugging ?Face|Copilot|Apple Intelligence|frontier model|open[- ]weight)\b", re.I)
_SEED_RX: list[re.Pattern] | None = None


def concept_hits(text: str) -> int:
    global _SEED_RX
    if _SEED_RX is None:
        _SEED_RX = [alias_regex(t["term"], t.get("aliases", [])) for t in json.loads(SEED_PATH.read_text())]
    return sum(1 for rx in _SEED_RX if rx.search(text))


def relevance(it: dict) -> float:
    """How central the item is to AI: key labs/models in the title, AI concepts mentioned, AI in the headline."""
    text = f"{it['title']} {it.get('summary', '')}"
    score = 2.0 if KEY_PLAYERS.search(it["title"]) else 0.0
    score += min(concept_hits(text), 3)
    if not AI_RE.search(it["title"]):
        score -= 2  # AI only mentioned in passing
    return score


META_DESC = re.compile(
    r'<meta[^>]+(?:property|name)=["\'](?:og:description|description|twitter:description)["\'][^>]*>', re.I)
CONTENT_ATTR = re.compile(r'content=["\']([^"\']{40,})["\']', re.I)
PARA = re.compile(r"<p[^>]*>(.*?)</p>", re.I | re.S)


def make_lead(text: str, limit: int = 210) -> str:
    """1-2 complete sentences, about two lines: enough context to skip the article if you want."""
    text = re.sub(r"\s+", " ", text or "").strip()
    if len(text) <= limit:
        return text
    cut = text[:limit]
    end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
    if end >= 90:
        return cut[: end + 1]
    return cut.rsplit(" ", 1)[0].rstrip(",.;:—-") + "…"


def weak_lead(it: dict) -> bool:
    summ = it.get("summary", "")
    return (len(summ) < 90 or summ.lower().startswith(it["title"].lower()[:40])
            or bool(GENERIC_DESC.search(summ)) or bool(NAV_JUNK.search(summ)))


GENERIC_DESC = re.compile(r"^(a (blog )?post by|read (more|the latest)|subscribe|sign (in|up)|welcome to)", re.I)
NAV_JUNK = re.compile(r"\b(Ctrl ?K|cookie|sign in|log in|subscribe|newsletter|all rights reserved)\b"
                      r"|Previous message|Next message|Messages sorted by|\b\S+ at [\w-]+\.(com|org|net|io)\b", re.I)


def good_text(txt: str) -> bool:
    return (len(txt) >= 80 and len(txt.split()) >= 12 and "." in txt
            and not GENERIC_DESC.search(txt) and not NAV_JUNK.search(txt))


def best_text(page: str) -> str:
    """Pick the most informative lead from a page: its description, else its first real paragraph.
    A description shorter than ~90 characters loses to a fuller first paragraph."""
    candidates = []
    for tag in META_DESC.findall(page):
        m = CONTENT_ATTR.search(tag)
        if m and good_text(strip_html(m.group(1), 600)):
            candidates.append(strip_html(m.group(1), 600))
            break
    start = min([i for i in (page.find("<article"), page.find("<h1")) if i >= 0], default=0)
    body = page[start:]
    paras = PARA.findall(body)
    if not paras:  # plain-text pages such as mailing-list archives (<pre>)
        paras = re.split(r"\n\s*\n", re.sub(r"<(script|style)[^>]*>.*?</\1>", "", body, flags=re.S | re.I))
    for p in paras:
        txt = strip_html(p, 600)
        if good_text(txt):
            candidates.append(txt)
            break
    full = [c for c in candidates if len(c) >= 90]
    return full[0] if full else max(candidates, key=len, default="")


def fetch_description(session: requests.Session, url: str) -> str:
    r = session.get(url, timeout=10)
    r.raise_for_status()
    return best_text(r.text[:400_000])


def hn_fallback(session: requests.Session, it: dict) -> str:
    """For Hacker News links whose page gives no text: the post's own text or the top comment."""
    m = re.search(r"id=(\d+)", it.get("discussion", ""))
    if not m:
        return ""
    data = session.get(f"https://hn.algolia.com/api/v1/items/{m.group(1)}", timeout=10).json()
    if data.get("text"):
        return strip_html(data["text"], 600)
    for c in data.get("children", []):
        txt = strip_html(c.get("text") or "", 600)
        if len(txt) >= 60:
            return "From the discussion: " + txt
    return ""


FINAL_LEAD = {
    "news": "No preview was available from {source}. Open the story for the full details.",
    "blogs": "No preview was available from {source}. Open the post to read it.",
    "podcasts": "New episode from {source}. Open it for the show notes.",
    "papers": "New paper trending on Hugging Face. Open it for the abstract.",
}


def enrich_leads(items: list[dict], session: requests.Session) -> None:
    from concurrent.futures import ThreadPoolExecutor
    todo = [i for i in items if weak_lead(i) and "news.ycombinator.com" not in i["url"]]

    def work(it):
        try:
            desc = fetch_description(session, it["url"])
            if desc and len(desc) > len(it.get("summary", "")):
                it["summary"] = desc
        except Exception:  # noqa: BLE001
            pass
        if not it.get("summary") and it["source"] == "Hacker News":
            try:
                it["summary"] = hn_fallback(session, it)
            except Exception:  # noqa: BLE001
                pass

    with ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(work, todo))
    print(f"  … enriched leads: {sum(not weak_lead(i) for i in todo)}/{len(todo)} weak summaries improved")
    for it in items:
        summ = it.get("summary", "")
        if it["title"] in summ:  # some pages repeat the headline inside the description
            summ = summ.split(it["title"], 1)[1].strip(" -:—|")
        it["summary"] = make_lead(summ) or FINAL_LEAD[it["section"]].format(source=it["source"])


# ---------------------------------------------------------------- learning levels
LEVELS = ["beginner", "intermediate", "proficient"]
DEFAULT_LEVEL = {"news": 0, "blogs": 1, "podcasts": 1, "papers": 2}
CURRICULUM_PATH = ROOT / "docs" / "curriculum.json"


def tag_levels(items: list[dict]) -> None:
    """Tag each item with the curriculum concepts it mentions and a difficulty level.
    Level = the source's usual level, raised by at most one step if the item mentions harder concepts."""
    cur = json.loads(CURRICULUM_PATH.read_text())
    concepts = [(alias_regex(k["term"], k.get("aliases", [])), k["term"], li)
                for li, lvl in enumerate(cur["levels"]) for m in lvl["modules"] for k in m["concepts"]
                if not k.get("generic")]
    for it in items:
        text = f"{it['title']} {it.get('summary', '')}"
        hits = [(term, li) for rx, term, li in concepts if rx.search(text)]
        src = LEVELS.index(it["_src_level"]) if it.get("_src_level") in LEVELS else DEFAULT_LEVEL[it["section"]]
        conc = max((li for _, li in hits), default=None)
        level = src if conc is None else max(src, min(conc, src + 1))
        it["level"] = LEVELS[level]
        it["concepts"] = [t for t, _ in hits][:6]
        it.pop("_src_level", None)


# ---------------------------------------------------------------- repeats across days
SEEN_DAYS = 7
REPEAT_PENALTY = 8.0   # enough to push a repeat below fresh stories, not enough to hide a huge one
SEEN: dict = {}        # item id -> {"date": first shown, "title": ...}; loaded in main()


def load_seen(path: Path) -> dict:
    data = json.loads(path.read_text()) if path.exists() else {}
    cutoff = (NOW.date() - timedelta(days=SEEN_DAYS)).isoformat()
    return {k: v for k, v in data.items() if v.get("date", "") >= cutoff}


def is_repeat(it: dict) -> bool:
    """Shown on an earlier day: same link, or a headline that is nearly the same."""
    today = NOW.date().isoformat()
    prev = SEEN.get(it["id"])
    if prev and prev["date"] < today:
        return True
    toks = title_tokens(it["title"])
    return any(v["date"] < today and similar(toks, title_tokens(v["title"])) for v in SEEN.values())


def remember(items: list[dict], path: Path) -> None:
    today = NOW.date().isoformat()
    for it in items:
        SEEN.setdefault(it["id"], {"date": today, "title": it["title"]})
    path.write_text(json.dumps(dict(sorted(SEEN.items(), key=lambda kv: kv[1]["date"])), ensure_ascii=False, indent=0))


# ---------------------------------------------------------------- ranking
def age_hours(item) -> float:
    try:
        dt = datetime.fromisoformat(item["published"].replace("Z", "+00:00"))
    except ValueError:
        return 0
    return max(0.0, (NOW - dt).total_seconds() / 3600)


def dedupe(items: list[dict]) -> list[dict]:
    seen, out = set(), []
    for it in items:
        key = clean_url(it["url"])
        if key in seen:
            continue
        seen.add(key)
        out.append(it)
    return out


def rank_news(items: list[dict], window_h: int, limit: int) -> list[dict]:
    items = [i for i in dedupe(items) if age_hours(i) <= window_h]
    # Cluster stories covered by several outlets
    clusters: list[list[dict]] = []
    for it in items:
        toks = title_tokens(it["title"])
        it["_toks"] = toks
        for c in clusters:
            if similar(toks, c[0]["_toks"]):
                c.append(it)
                break
        else:
            clusters.append([it])
    scored = []
    for c in clusters:
        # Representative: prefer a non-HN article with a summary
        rep = sorted(c, key=lambda i: (i["source"] == "Hacker News", -len(i.get("summary", ""))))[0]
        rep = dict(rep)
        rep["also"] = sorted({i["source"] for i in c if i["source"] != rep["source"]})
        hn = max((i.get("points", 0) for i in c), default=0)
        if hn and rep["source"] != "Hacker News":
            rep["discussion"] = next((i.get("discussion") for i in c if i.get("discussion")), None)
        score = (10 * 0.5 ** (age_hours(rep) / 18) + 3 * (len({i["source"] for i in c}) - 1)
                 + min(hn, 1000) / 150 + relevance(rep) - REPEAT_PENALTY * is_repeat(rep))
        scored.append((score, rep))
    scored.sort(key=lambda x: -x[0])
    return pick_diverse([s[1] for s in scored], limit, per_source=3)


def rank_recent(items: list[dict], window_days: int, limit: int, per_source: int, key=None) -> list[dict]:
    items = [i for i in dedupe(items) if age_hours(i) <= window_days * 24]
    base = key or (lambda i: -(6 * 0.5 ** (age_hours(i) / 96) + relevance(i)))
    # Repeats from earlier days sort after everything fresh
    items.sort(key=lambda i: (is_repeat(i), base(i)))
    return pick_diverse(items, limit, per_source)


def pick_diverse(items: list[dict], limit: int, per_source: int) -> list[dict]:
    counts: dict[str, int] = {}
    out = []
    for it in items:
        if counts.get(it["source"], 0) >= per_source:
            continue
        counts[it["source"]] = counts.get(it["source"], 0) + 1
        it.pop("_toks", None)
        out.append(it)
        if len(out) >= limit:
            break
    return out


# ---------------------------------------------------------------- glossary
def alias_regex(term: str, aliases: list[str]) -> re.Pattern:
    parts = []
    for a in [term, *aliases]:
        esc = re.escape(a).replace(r"\ ", r"[\s-]")
        # Short ALL-CAPS acronyms are matched case-sensitively to avoid false hits ("RAG" vs "rag")
        parts.append(f"(?-i:{esc})" if a.isupper() and len(a) <= 5 else esc)
    return re.compile(r"(?<![\w-])(?:" + "|".join(parts) + r")(?![\w-])", re.I)


def detect_terms(items: list[dict], seed: list[dict]) -> list[dict]:
    found = []
    for s in seed:
        rx = alias_regex(s["term"], s.get("aliases", []))
        hits = [i["id"] for i in items if rx.search(f"{i['title']} {i.get('summary', '')}")]
        if hits:
            found.append({**s, "item_ids": hits, "mentions": len(hits)})
    # Very generic terms are less interesting to learn about
    generic = {"Large Language Model", "Generative AI", "Neural Network", "Token", "Inference"}
    found.sort(key=lambda t: (t["term"] in generic, -t["mentions"]))
    return found


def update_glossary(glossary: dict, terms: list[dict], items_by_id: dict) -> dict:
    today = NOW.date().isoformat()
    for t in terms:
        key = t["term"].lower()
        g = glossary.get(key) or {"term": t["term"], "category": t.get("category", "General"),
                                  "definition": t["explainer"], "first_seen": today, "count": 0, "recent": []}
        g["last_seen"] = today
        g["count"] = g.get("count", 0) + 1
        if not g.get("definition"):
            g["definition"] = t["explainer"]
        recent = [{"title": items_by_id[i]["title"], "url": items_by_id[i]["url"], "date": today}
                  for i in t.get("item_ids", []) if i in items_by_id]
        existing = {r["url"] for r in g["recent"]}
        g["recent"] = ([r for r in recent if r["url"] not in existing] + g["recent"])[:6]
        glossary[key] = g
    return dict(sorted(glossary.items()))


# ---------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--offline", type=Path, help="read feeds from fixture files in this directory")
    ap.add_argument("--no-llm", action="store_true", help="skip GitHub Models, use rule-based fallback")
    ap.add_argument("--seed", type=int, default=None)
    args = ap.parse_args()
    random.seed(args.seed if args.seed is not None else NOW.date().toordinal())

    cfg = yaml.safe_load((ROOT / "sources.yaml").read_text())
    st = cfg.get("settings", {})
    fetcher = Fetcher(args.offline)
    raw: dict[str, list[dict]] = {"news": [], "blogs": [], "podcasts": [], "papers": []}
    health = []

    for section in raw:
        for src in cfg.get(section, []) or []:
            try:
                if src["type"] == "rss":
                    got = fetch_rss(fetcher, src, section)
                elif src["type"] == "hn":
                    got = fetch_hn(fetcher, src, st.get("news_window_hours", 36))
                elif src["type"] == "hf_papers":
                    got = fetch_hf_papers(fetcher, src)
                else:
                    raise ValueError(f"unknown type {src['type']}")
                for it in got:
                    it["_src_level"] = src.get("level")
                raw[section].extend(got)
                health.append({"name": src["name"], "section": section, "ok": True, "count": len(got)})
                print(f"  ✓ {section:8} {src['name']}: {len(got)} items")
            except Exception as e:  # noqa: BLE001
                msg = f"{type(e).__name__}: {e}"[:160]
                health.append({"name": src["name"], "section": section, "ok": False, "count": 0, "error": msg})
                print(f"  ✗ {section:8} {src['name']}: {msg}")

    global SEEN
    seen_path = DATA_DIR / "seen.json"
    SEEN = load_seen(seen_path)
    digest = {
        "news": rank_news(raw["news"], st.get("news_window_hours", 36), st.get("news_limit", 12)),
        "blogs": rank_recent(raw["blogs"], st.get("blog_window_days", 10), st.get("blog_limit", 6), 2),
        "podcasts": rank_recent(raw["podcasts"], st.get("podcast_window_days", 10), st.get("podcast_limit", 4), 2),
        "papers": rank_recent(raw["papers"], st.get("paper_window_days", 3), st.get("paper_limit", 5), 99,
                              key=lambda i: -i.get("upvotes", 0)),
    }
    all_items = [i for sec in digest.values() for i in sec]
    if not args.offline:
        enrich_leads(all_items, fetcher.session)
    else:
        for it in all_items:
            it["summary"] = make_lead(it.get("summary", "")) or FINAL_LEAD[it["section"]].format(source=it["source"])
    tag_levels(all_items)
    if not args.offline:
        remember(all_items, seen_path)
    items_by_id = {i["id"]: i for i in all_items}

    if not all_items:
        print("No items fetched at all — keeping previous data untouched.")
        return 1

    seed = json.loads(SEED_PATH.read_text())
    detected = detect_terms(all_items, seed)

    gloss_path = DATA_DIR / "glossary.json"
    glossary = json.loads(gloss_path.read_text()) if gloss_path.exists() else {}

    hist_path = DATA_DIR / "quiz_history.json"
    history = json.loads(hist_path.read_text()) if hist_path.exists() else {}
    cutoff = (NOW.date() - timedelta(days=4)).isoformat()
    today_iso = NOW.date().isoformat()
    recent = {t for d, ts in history.items() if cutoff <= d < today_iso for t in ts}

    result = None
    engine = "rule-based"
    if not args.no_llm and not args.offline and os.environ.get("GITHUB_TOKEN"):
        try:
            result, model = llm.generate(all_items, detected, sorted(recent))
            engine = f"GitHub Models · {model}"
        except Exception as e:  # noqa: BLE001
            print(f"  ! LLM generation failed, using fallback: {e}")
    if result is None:
        result = fallback.generate(all_items, detected, seed, glossary, recent)

    terms = result["terms"]
    glossary = update_glossary(glossary, terms, items_by_id)

    out = {
        "generated_at": NOW.isoformat(timespec="seconds"),
        "date": NOW.date().isoformat(),
        "engine": engine,
        "brief": result.get("brief", []),
        **digest,
        "terms": terms,
        "quiz": result["quiz"],
        "sources": health,
    }
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "today.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    gloss_path.write_text(json.dumps(glossary, ensure_ascii=False, indent=1))
    history[today_iso] = [q["term"] for q in out["quiz"] if q.get("term")]
    keep = (NOW.date() - timedelta(days=14)).isoformat()
    hist_path.write_text(json.dumps({d: t for d, t in sorted(history.items()) if d >= keep}, indent=1))
    ok = sum(h["ok"] for h in health)
    print(f"Done: {len(all_items)} items, {len(terms)} terms, {len(out['quiz'])} quiz questions, "
          f"{ok}/{len(health)} sources OK, engine={engine}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
