"""Rule-based explainers + quiz, used when GitHub Models is unavailable.

Needs no API. Explainers come from the curated glossary (glossary_seed.json). The quiz
only tests AI concepts (terms, definitions, acronyms, and spotting concepts in today's
stories). Every question covers a different concept, question formats rotate, and
concepts asked in the last few days are avoided so the learning keeps moving.
"""
from __future__ import annotations

import random
import re

GENERIC = {"Large Language Model", "Generative AI", "Neural Network", "Token", "Inference"}
QUIZ_SIZE = 8


def first_sentence(text: str) -> str:
    m = re.match(r"(.+?[.!?])(\s|$)", text)
    return (m.group(1) if m else text).strip()


def mask(text: str, term: dict) -> str:
    """Hide the term (and its aliases) so the question doesn't give the answer away."""
    for a in sorted([term["term"], *term.get("aliases", [])], key=len, reverse=True):
        text = re.sub(rf"(?<![\w-]){re.escape(a)}(?![\w-])", "this", text, flags=re.I)
    text = re.sub(r"^this(\s*\([^)]*\))?\s*:\s*", "", text)  # "AGI: a hypothetical…" -> "a hypothetical…"
    return text[:1].upper() + text[1:]


def acronym(term: dict) -> str | None:
    """Short all-caps alias such as RAG, MoE, LoRA, RLHF (when the term itself is the long form)."""
    if " " not in term["term"]:
        return None
    for a in term.get("aliases", []):
        if 2 <= len(a) <= 6 and sum(c.isupper() for c in a) >= 2 and " " not in a and a != term["term"]:
            return a
    return None


def distractors(t: dict, pool: list[dict], n: int = 3, exclude: set[str] = frozenset()) -> list[dict]:
    """Prefer same-category terms: harder to guess, so you actually have to know the definition."""
    others = [s for s in pool if s["term"] != t["term"] and s["term"] not in exclude]
    same = [s for s in others if s.get("category") == t.get("category")]
    rest = [s for s in others if s not in same]
    random.shuffle(same)
    random.shuffle(rest)
    return (same[:2] + rest)[:n] if len(same) >= 2 else (same + rest)[:n]


def mcq(question, correct, wrong, explanation, item_id=None, term=None):
    opts = [correct, *wrong[:3]]
    random.shuffle(opts)
    return {"type": "mcq", "question": question, "options": opts, "answer": opts.index(correct),
            "explanation": explanation, "item_id": item_id, "term": term}


# ------------------------------------------------------------------ question formats
def q_meaning(t, seed, items_by_id):
    wrong = [first_sentence(mask(s["definition"], s)) for s in distractors(t, seed)]
    return mcq(f"What does “{t['term']}” mean?", first_sentence(mask(t["definition"], t)), wrong,
               t["definition"], _first_item(t), t["term"])


def q_which_term(t, seed, items_by_id):
    return mcq(f"Which concept is this? “{mask(first_sentence(t['definition']), t)}”", t["term"],
               [s["term"] for s in distractors(t, seed)], t["definition"], _first_item(t), t["term"])


def q_acronym(t, seed, items_by_id):
    ac = acronym(t)
    if not ac:
        return None
    return mcq(f"In AI, what does “{ac}” stand for?", t["term"], [s["term"] for s in distractors(t, seed)],
               f"{ac} = {t['term']}. {t['definition']}", _first_item(t), t["term"])


def q_in_context(t, seed, items_by_id):
    """Connect a trending headline to the concept behind it."""
    item = next((items_by_id[i] for i in t.get("item_ids", []) if i in items_by_id), None)
    if not item or t["term"] in GENERIC:  # generic words ("tokens") are too ambiguous in headlines
        return None
    text = f"{item['title']} {item.get('summary', '')}".lower()
    # Distractors must not also appear in this story, or two answers would be right
    mentioned = {s["term"] for s in seed if any(a.lower() in text for a in [s["term"], *s.get("aliases", [])])}
    return mcq(f"Which AI concept comes up in today's story “{item['title']}”?", t["term"],
               [s["term"] for s in distractors(t, seed, exclude=mentioned)],
               f"{t['term']}: {t['definition']}", item["id"], t["term"])


def q_true_false(t, seed, items_by_id):
    truthful = random.random() < 0.5
    src = t if truthful else (distractors(t, seed, 1) or [t])[0]
    truthful = src is t
    return {"type": "tf", "question": f"True or false? {t['term']}: “{mask(first_sentence(src['definition']), src)}”",
            "options": ["True", "False"], "answer": 0 if truthful else 1,
            "explanation": (f"That's the right definition. " if truthful else
                            f"That describes {src['term']}, not {t['term']}. ") + f"{t['term']}: {t['definition']}",
            "item_id": _first_item(t), "term": t["term"]}


def _first_item(t):
    return (t.get("item_ids") or [None])[0]


FORMATS = {"context": q_in_context, "meaning": q_meaning, "acronym": q_acronym,
           "which": q_which_term, "tf": q_true_false}
ROTATION = ["context", "meaning", "which", "acronym", "context", "tf", "meaning", "which"]
MAX_PER_FORMAT = {"context": 3, "meaning": 3, "which": 3, "acronym": 2, "tf": 1}


# ------------------------------------------------------------------ main entry
def pick_concepts(detected: list[dict], seed: list[dict], glossary: dict, recent: set[str]) -> list[dict]:
    """8 distinct concepts: today's trending ones first, then recently seen glossary terms,
    then new ones from the seed list. Anything quizzed in the last few days goes last."""
    seed_by_term = {s["term"]: s for s in seed}
    ordered, seen = [], set()

    def add(t):
        if t["term"] not in seen:
            seen.add(t["term"])
            ordered.append(t)

    trending = [t for t in detected if t["term"] not in GENERIC] + [t for t in detected if t["term"] in GENERIC]
    for t in trending:
        if t["term"] not in recent:
            add(t)
    review = [seed_by_term[g["term"]] for g in sorted(glossary.values(), key=lambda g: g.get("last_seen", ""),
                                                      reverse=True) if g["term"] in seed_by_term]
    for t in review:
        if t["term"] not in recent:
            add({**t, "item_ids": []})
    fresh = [s for s in seed if s["term"] not in recent]
    random.shuffle(fresh)
    for t in fresh:
        add({**t, "item_ids": []})
    for t in trending:  # only if we've run out of unasked concepts
        add(t)
    return ordered


def build_quiz(concepts: list[dict], seed: list[dict], items_by_id: dict) -> list[dict]:
    quiz, used = [], {f: 0 for f in FORMATS}
    for t in concepts:
        if len(quiz) >= QUIZ_SIZE:
            break
        start = len(quiz) % len(ROTATION)
        prev = quiz[-1]["_fmt"] if quiz else None
        # try formats in rotation order, skipping ones that are used up, unavailable, or same as last question
        for k in range(len(ROTATION)):
            fmt = ROTATION[(start + k) % len(ROTATION)]
            if fmt == prev or used[fmt] >= MAX_PER_FORMAT[fmt]:
                continue
            q = FORMATS[fmt](t, seed, items_by_id)
            if q:
                q["_fmt"] = fmt
                used[fmt] += 1
                quiz.append(q)
                break
    for q in quiz:
        q.pop("_fmt", None)
    return quiz


def generate(items: list[dict], detected: list[dict], seed: list[dict], glossary: dict | None = None,
             recent: set[str] | None = None) -> dict:
    items_by_id = {i["id"]: i for i in items}
    chosen = [t for t in detected if t["term"] not in GENERIC][:6]
    if len(chosen) < 4:
        chosen += [t for t in detected if t not in chosen][: 4 - len(chosen)]
    terms = [{"term": t["term"], "category": t.get("category", "General"), "explainer": t["definition"],
              "item_ids": t.get("item_ids", [])} for t in chosen]

    concepts = pick_concepts(detected, seed, glossary or {}, recent or set())
    quiz = build_quiz(concepts, seed, items_by_id)
    # No brief without an LLM: a list of headlines would just repeat the Top 5 news.
    return {"brief": [], "terms": terms, "quiz": quiz}
