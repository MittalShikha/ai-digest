"""Generate explainers + quiz with the GitHub Models free tier.

Inside GitHub Actions, the built-in GITHUB_TOKEN (with `permissions: models: read`)
gives free, rate-limited access to a catalog of models — no signup or API key needed.
"""
from __future__ import annotations

import json
import os
import random
import re

import requests

# Add more (url, model-name mapper) pairs here if GitHub publishes another endpoint.
ENDPOINTS = [
    ("https://models.github.ai/inference/chat/completions", lambda m: m),
]


PUBLISHER_Q = re.compile(r"\b(which|what) (outlet|publication|publisher|source|website|site|newspaper|blog)\b"
                         r"|\bwho (published|reported|wrote)\b", re.I)


class EndpointBroken(RuntimeError):
    """The endpoint answered with something that isn't a chat API (try the next endpoint)."""
CATALOG = "https://models.github.ai/catalog/models"
# Tried in order; override with the GH_MODELS env var (comma-separated).
PREFERRED = ["openai/gpt-4.1-mini", "openai/gpt-4o-mini", "openai/gpt-4.1", "openai/gpt-4o",
             "meta/llama-3.3-70b-instruct", "mistral-ai/mistral-medium-2505"]

SYSTEM = """You are an expert AI educator building a daily learning digest.
You receive today's AI news, blog posts, podcast episodes and papers (each with an id),
plus technology terms a keyword scan detected in them.
Return ONLY a JSON object with this exact shape:
{
  "brief": [3 strings: the most important takeaways of the day, one sentence each],
  "terms": [5-6 objects: {"term": str, "category": str, "explainer": str, "item_ids": [ids]}],
  "quiz":  [8 objects: {"type": "mcq"|"tf", "question": str, "options": [str], "answer": int,
                        "explanation": str, "item_id": id or null, "term": str}]
}
Rules:
- terms: pick the AI technologies/concepts most worth learning from today's content (prefer specific
  technical ideas like "Mixture of Experts" over generic words like "AI"). explainer = 3-4 plain-English
  sentences for a curious professional: what it is, how it works, why it matters today. item_ids = ids
  of the items that mention it.
- quiz: 6 "mcq" (exactly 4 options, one correct) and 2 "tf" (options exactly ["True","False"]).
  The quiz exists to teach AI CONCEPTS: trending terms, precise definitions, how they work, why they
  matter, and recognizing which concept is behind a story in today's news.
  NEVER ask about publishers, outlets, authors, dates, prices, company funding amounts, or who said what.
  Every question must test a DIFFERENT concept, and vary the format, e.g.: definition -> term,
  term -> definition, what an acronym stands for, how it works, which problem it solves, which
  concept a headline is about, true/false about a property. Distractors must be plausible
  (related concepts), never joke answers. Add "term": the concept the question tests.
  Avoid these concepts, quizzed in the last few days: {recent}.
  answer = 0-based index of the correct option. explanation = 1-2 sentences teaching the concept.
  item_id = the id of a related item (null if purely conceptual).
- Never invent facts not supported by the items."""


def _token() -> str:
    tok = os.environ.get("GITHUB_TOKEN")
    if not tok:
        raise RuntimeError("GITHUB_TOKEN not set")
    return tok


def _candidates() -> list[str]:
    env = os.environ.get("GH_MODELS")
    prefs = [m.strip() for m in env.split(",")] if env else PREFERRED
    try:
        r = requests.get(CATALOG, timeout=20, headers=_headers())
        r.raise_for_status()
        cat = r.json()
        avail = {m["id"] for m in cat}
        picked = [m for m in prefs if m in avail]
        if not picked:  # catalog changed: take any low-tier chat model
            picked = [m["id"] for m in cat if m.get("rate_limit_tier") == "low"
                      and "text" in (m.get("supported_output_modalities") or ["text"])][:3]
        print(f"  … GitHub Models catalog: {len(avail)} models, trying {picked or prefs}")
        return picked or prefs
    except Exception as e:  # noqa: BLE001
        print(f"  … could not read GitHub Models catalog ({str(e)[:150]}); using defaults")
        return prefs


def _prompt(items: list[dict], detected: list[dict]) -> str:
    lines = []
    for i in items:
        summ = (i.get("summary") or "")[:220]
        lines.append(f"[{i['id']}] ({i['section']}, {i['source']}) {i['title']} — {summ}")
    terms = ", ".join(t["term"] for t in detected[:15]) or "(none)"
    return f"Detected terms: {terms}\n\nToday's items:\n" + "\n".join(lines)


def _headers() -> dict:
    return {"Authorization": f"Bearer {_token()}", "Content-Type": "application/json",
            "Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}


def _call(endpoint: str, model: str, user: str, system: str = SYSTEM) -> dict:
    body = {
        "model": model,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "temperature": 0.4,
        "max_tokens": 3500,
        "response_format": {"type": "json_object"},
    }
    try:
        r = requests.post(endpoint, json=body, timeout=120, headers=_headers())
    except requests.ConnectionError as e:
        raise EndpointBroken(f"cannot connect: {str(e)[:150]}") from e
    if r.status_code == 400 and "response_format" in r.text:
        body.pop("response_format")
        r = requests.post(endpoint, json=body, timeout=120, headers=_headers())
    if not r.ok:
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:200]}")
    try:
        text = r.json()["choices"][0]["message"]["content"] or ""
    except (ValueError, KeyError, IndexError) as e:
        raise EndpointBroken(f"unexpected response ({r.status_code}, {r.headers.get('content-type')}, "
                             f"server={r.headers.get('server')}): {r.text[:200]!r}") from e
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    m = re.search(r"\{.*\}", text, re.S)
    try:
        return json.loads(m.group(0) if m else text)
    except ValueError as e:
        raise RuntimeError(f"model reply was not JSON: {text[:200]!r}") from e


def _validate(data: dict, ids: set[str]) -> dict:
    terms = []
    for t in data.get("terms", [])[:6]:
        if isinstance(t, dict) and t.get("term") and t.get("explainer"):
            terms.append({"term": str(t["term"]).strip(), "category": str(t.get("category") or "General"),
                          "explainer": str(t["explainer"]).strip(),
                          "item_ids": [i for i in t.get("item_ids", []) if i in ids]})
    quiz = []
    for q in data.get("quiz", []):
        try:
            opts = [str(o) for o in q["options"]]
            ans = int(q["answer"])
            if not q.get("question") or not 0 <= ans < len(opts):
                continue
            if q.get("type") == "tf" or len(opts) == 2:
                qtype, correct = "tf", opts[ans]
                opts = ["True", "False"]
                ans = 0 if correct.lower().startswith("t") else 1
            elif len(opts) == 4:
                qtype, correct = "mcq", opts[ans]
                random.shuffle(opts)  # models tend to put the answer first
                ans = opts.index(correct)
            else:
                continue
            if PUBLISHER_Q.search(str(q["question"])):
                continue
            concept = str(q.get("term") or "").strip()
            if concept and concept.lower() in {x["term"].lower() for x in quiz if x.get("term")}:
                continue
            quiz.append({"term": concept or None, "type": qtype, "question": str(q["question"]).strip(), "options": opts, "answer": ans,
                         "explanation": str(q.get("explanation") or "").strip(),
                         "item_id": q.get("item_id") if q.get("item_id") in ids else None})
        except (KeyError, ValueError, TypeError):
            continue
    if len(terms) < 3 or len(quiz) < 5:
        raise ValueError(f"model output too thin ({len(terms)} terms, {len(quiz)} questions)")
    brief = [str(b).strip() for b in data.get("brief", []) if str(b).strip()][:3]
    return {"brief": brief, "terms": terms, "quiz": quiz[:8]}


def generate(items: list[dict], detected: list[dict], recent: list[str] | None = None) -> tuple[dict, str]:
    # Keep the prompt within the free tier's per-request token limit
    trimmed = items[:32]
    user = _prompt(trimmed, detected)
    ids = {i["id"] for i in items}
    errors = []
    models = _candidates()
    for endpoint, name_for in ENDPOINTS:
        for model in models:
            try:
                print(f"  … asking {endpoint.split('/')[2]} ({name_for(model)})")
                return _validate(_call(endpoint, name_for(model), user, SYSTEM.replace("{recent}", ", ".join(recent or []) or "none")), ids), name_for(model)
            except EndpointBroken as e:
                errors.append(f"{endpoint.split('/')[2]}: {str(e)[:300]}")
                print(f"    ✗ endpoint not usable: {str(e)[:300]}")
                break  # same answer for every model, try the next endpoint
            except Exception as e:  # noqa: BLE001
                errors.append(f"{model}: {str(e)[:300]}")
                print(f"    ✗ {model}: {str(e)[:300]}")
    raise RuntimeError("; ".join(errors))
