"""Rule-based explainers + quiz, used when GitHub Models is unavailable.

Needs no API: explainers come from the curated glossary (glossary_seed.json), and quiz
questions are built from templates over today's detected terms and headlines.
"""
from __future__ import annotations

import random
import re

GENERIC = {"Large Language Model", "Generative AI", "Neural Network", "Token", "Inference"}


def first_sentence(text: str) -> str:
    m = re.match(r"(.+?[.!?])(\s|$)", text)
    return (m.group(1) if m else text).strip()


def mask(text: str, term: dict) -> str:
    for a in sorted([term["term"], *term.get("aliases", [])], key=len, reverse=True):
        text = re.sub(rf"(?<![\w-]){re.escape(a)}(?![\w-])", "this", text, flags=re.I)
    text = re.sub(r"^this(\s*\([^)]*\))?\s*:\s*", "", text)  # "AGI: a hypothetical…" -> "a hypothetical…"
    return text[:1].upper() + text[1:]


def mcq(question, correct, distractors, explanation, item_id=None):
    opts = [correct, *distractors[:3]]
    random.shuffle(opts)
    return {"type": "mcq", "question": question, "options": opts, "answer": opts.index(correct),
            "explanation": explanation, "item_id": item_id}


def generate(items: list[dict], detected: list[dict], seed: list[dict]) -> dict:
    chosen = [t for t in detected if t["term"] not in GENERIC][:6]
    if len(chosen) < 4:  # top up with generic detected terms, then random seed terms
        chosen += [t for t in detected if t not in chosen][: 4 - len(chosen)]
    if len(chosen) < 4:
        pool = [s for s in seed if s["term"] not in {c["term"] for c in chosen}]
        chosen += [{**s, "item_ids": []} for s in random.sample(pool, 4 - len(chosen))]

    terms = [{"term": t["term"], "category": t.get("category", "General"), "explainer": t["definition"],
              "item_ids": t.get("item_ids", [])} for t in chosen]

    others = lambda t: [s for s in seed if s["term"] != t["term"]]  # noqa: E731
    quiz = []

    # 1) "What is X?" for the first 3 terms
    for t in chosen[:3]:
        wrong = [first_sentence(mask(s["definition"], s)) for s in random.sample(others(t), 3)]
        quiz.append(mcq(f"Which description best matches “{t['term']}”?",
                        first_sentence(mask(t["definition"], t)), wrong,
                        t["definition"], (t.get("item_ids") or [None])[0]))

    # 2) "Which term is this?" for the next terms
    for t in chosen[3:5]:
        same_cat = [s for s in others(t) if s.get("category") == t.get("category")]
        pool = same_cat if len(same_cat) >= 3 else others(t)
        quiz.append(mcq(f"Which term is described here? “{mask(first_sentence(t['definition']), t)}”",
                        t["term"], [s["term"] for s in random.sample(pool, 3)],
                        f"This describes {t['term']}. {t['definition']}", (t.get("item_ids") or [None])[0]))

    # 3) Headline recall: which outlet reported it?
    news = [i for i in items if i["section"] in ("news", "blogs")]
    sources = sorted({i["source"] for i in news})
    for it in random.sample(news, min(2, len(news))):
        wrong = [s for s in sources if s != it["source"] and s not in it.get("also", [])]
        if len(wrong) < 3:
            continue
        quiz.append(mcq(f"Which source published: “{it['title']}”?", it["source"], random.sample(wrong, 3),
                        f"It came from {it['source']}. Open it to read the full story.", it["id"]))

    # 4) True / false on a definition
    t = random.choice(chosen)
    truthful = random.random() < 0.5
    stmt_src = t if truthful else random.choice(others(t))
    quiz.append({"type": "tf",
                 "question": f"True or false: {t['term']} is described as follows. "
                             f"“{mask(first_sentence(stmt_src['definition']), stmt_src)}”",
                 "options": ["True", "False"], "answer": 0 if truthful else 1,
                 "explanation": f"{t['term']}: {t['definition']}", "item_id": None})

    random.shuffle(quiz)
    brief = [f"{i['title']} ({i['source']})" for i in items if i["section"] == "news"][:3]
    return {"brief": brief, "terms": terms, "quiz": quiz[:8]}
