#!/usr/bin/env python3
"""Write sample feed files so the pipeline can be tested without network access.

  python tests/make_fixtures.py /tmp/fixtures
  python scripts/build_digest.py --offline /tmp/fixtures
"""
import json
import sys
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from pathlib import Path

NOW = datetime.now(timezone.utc)


def rss(entries, podcast=False):
    items = []
    for i, (title, summary, hours) in enumerate(entries):
        extra = ""
        if podcast:
            extra = (f'<itunes:duration>{3000 + i * 600}</itunes:duration>'
                     f'<enclosure url="https://example.com/ep{i}.mp3" type="audio/mpeg" length="1"/>')
        items.append(f"""<item><title>[Sample] {title}</title><link>https://example.com/{abs(hash(title))}</link>
<description><![CDATA[<p>{summary}</p>]]></description>
<pubDate>{format_datetime(NOW - timedelta(hours=hours))}</pubDate>{extra}</item>""")
    return (f'<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">'
            f'<channel><title>t</title>{"".join(items)}</channel></rss>')


FEEDS = {
    "the-verge": [
        ("Open-weight reasoning model tops coding benchmarks",
         "A new open-weight reasoning model uses a Mixture of Experts design and long chain-of-thought to rival frontier systems on coding evals.", 3),
        ("EU AI Act obligations for general-purpose models take effect",
         "Providers of foundation models must now publish training data summaries under the EU AI Act.", 9)],
    "techcrunch": [
        ("Startup raises $200M to build vector database for AI agents",
         "The company says its vector search engine cuts RAG latency in half for agentic workloads.", 5),
        ("Open-weight reasoning model tops coding benchmarks, beating rivals",
         "The Mixture of Experts model activates only a fraction of parameters per token.", 4)],
    "mit-technology-review": [
        ("Why interpretability research is suddenly hot",
         "Mechanistic interpretability teams are mapping features inside large language models to reduce hallucination.", 12)],
    "ars-technica": [
        ("Chipmaker unveils GPU built for inference, not training",
         "The accelerator targets cheaper inference with native 4-bit quantization and a bigger KV cache.", 7)],
    "openai": [("Improving tool use and function calling in our API",
                "Developers can now chain function calling with computer use for long-running agents.", 30)],
    "hugging-face": [("Fine-tuning small language models with LoRA on a laptop",
                      "A hands-on guide to QLoRA fine-tuning of an SLM for on-device use.", 50)],
    "simon-willison": [("Prompt injection is still unsolved",
                        "Every agent that reads untrusted content is exposed to prompt injection attacks.", 20)],
    "latent-space": [("Inside the race for test-time compute",
                      "We discuss reasoning models, reinforcement learning and synthetic data with a lab researcher.", 40)],
    "practical-ai": [("Shipping RAG to production",
                      "Lessons on retrieval-augmented generation, reranking and evals.", 70)],
    "lex-fridman": [("A conversation about cooking", "Nothing about our topic here.", 10),
                    ("The future of AGI and robotics", "Humanoid robots, world models and AGI timelines.", 60)],
}


def main(out: Path):
    out.mkdir(parents=True, exist_ok=True)
    for name, entries in FEEDS.items():
        (out / f"{name}.xml").write_text(rss(entries, podcast=name in {"latent-space", "practical-ai", "lex-fridman"}))
    ts = int((NOW - timedelta(hours=2)).timestamp())
    (out / "hacker-news.json").write_text(json.dumps({"hits": [
        {"objectID": "1", "title": "Open-weight reasoning model tops coding benchmarks", "url": "https://example.com/hn1",
         "points": 640, "num_comments": 300, "created_at_i": ts},
        {"objectID": "2", "title": "Show HN: A tiny diffusion model in 300 lines", "url": "https://example.com/hn2",
         "points": 210, "num_comments": 45, "created_at_i": ts},
        {"objectID": "3", "title": "Rust 2.0 released", "url": "https://example.com/hn3",
         "points": 900, "num_comments": 500, "created_at_i": ts}]}))
    (out / "hugging-face-daily-papers.json").write_text(json.dumps([
        {"title": f"[Sample] Paper {i}: Scaling speculative decoding", "publishedAt": NOW.isoformat(),
         "paper": {"id": f"2612.0000{i}", "upvotes": 10 * i,
                   "summary": "We show speculative decoding with a small draft model speeds up inference 3x."}}
        for i in range(1, 7)]))
    print(f"Wrote fixtures to {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/fixtures"))
