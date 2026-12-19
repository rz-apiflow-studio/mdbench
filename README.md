# MDBench — The Hidden Token Tax of AI Web Scrapers

**Live Interactive Leaderboard & Token Tax Calculator:** https://mdbench.continuumspec.com  
**Raw Audited Dataset (JSON):** [`data/benchmark.json`](./data/benchmark.json) | **28-URL Open Corpus:** [`data/corpus.json`](./data/corpus.json)

> **Headline Finding (504 Live Scrapes · 2 Independent Rounds × 28 Open Public URLs × 9 Providers):**  
> Looking only at per-request scraping API pricing is misleading. **"Cheap" Jina Reader (`$0.66 / 1k` raw API) outputs 13,129 avg `o200k_base` tokens/page (`63.1%` Garbage Token Tax, `35.0%` raw URL syntax) — adding `$32.82 / 1k` in downstream LLM input token costs (`$33.48 / 1k` total at `$2.50 / 1M`).**  
> **Firecrawl v2 (`onlyMainContent: true`)** hits **100.0% reliability (56/56)** and **#1 code block preservation (93.3%)** at `$22.98 / 1k` total — **saving `+$10.50 / 1,000 pages` over Jina Reader and `+$10.21 / 1,000 pages` over ZenRows (`$33.19 / 1k`).**

---

## 2-Round Audited Master Scoreboard (Dec 2026)

| Provider | 2-Round Pass Rate | Avg Recall | Avg Tokens (`o200k`) | **Garbage Token Tax** (`±Δ`) | Table Intact | Code Intact | P50 / P95 | API $/1k Clean | LLM Input $/1k (`$2.5/1M`) | **Total Pipeline $/1k** |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Firecrawl v2** (`onlyMainContent`) | **100.0%** (56/56) | **96.3%** | 7,672 | **37.4%** (`±0.0pp`) | 84.6% | **93.3%** | 1.46s / 2.31s | $3.80 *(Scale $0.99)* | $19.18 | **$22.98** |
| **ScrapingBee** (`render_js` + MD) | **96.4%** (54/56) | 93.2% | 9,983 | **48.0%** (`±0.6pp`) | 83.3% | 90.0% | 2.47s / 5.16s | $1.32 | $24.96 | **$26.27** |
| **Jina Reader** (`r.jina.ai`) | 87.5% (49/56) | 85.0% | 13,129 | **63.1%** (`±1.0pp`) | **89.5%** | 40.7% | 1.57s / 7.05s | **$0.66** | $32.82 | **$33.48** |
| **Tavily Extract** (`basic`, MD) | 85.7% (48/56) | 80.0% | 7,280 | **27.1%** (`±0.0pp`) | 72.7% | 61.5% | **0.48s** / 1.32s | $1.87 | $18.20 | **$20.07** |
| **Apify Crawler** (`playwright:adaptive`) | 82.2% (46/56) | 74.7% | **6,289** | **30.7%** (`±1.6pp`) | 61.8% | 48.1% | 8.61s / 8.61s | $3.85 | **$15.73** | **$19.57** |
| **ZenRows** (`js_render` + MD) | 78.6% (44/56) | 77.1% | 12,367 | **57.5%** (`±0.6pp`) | **0.0%** | 83.3% | 4.84s / 12.31s | $2.27 | $30.91 | **$33.19** |
| *Chrome + Readability (DIY)* | *89.3%* (50/56) | *74.1%* | *5,504* | *25.3%* (`±0.0pp`) | *58.3%* | *42.9%* | *3.21s / 4.46s* | *$0.34* | *$13.76* | *$14.10* |
| *HTTP + Readability (DIY OSS)* | *82.1%* (46/56) | *67.9%* | *6,107* | *28.3%* (`±0.0pp`) | *54.5%* | *50.0%* | *0.65s / 1.63s* | *$0.00* | *$15.27* | *$15.27* |
| *Raw HTTP + Turndown (DIY Naive)* | *92.9%* (52/56) | *91.1%* | *13,107* | *59.9%* (`±0.0pp`) | *75.0%* | *60.0%* | *0.74s / 1.57s* | *$0.00* | *$32.77* | *$32.77* |

## Notable Verified Technical Edge Cases
- **ZenRows (`response_type=markdown`)**: Converted 100% of multi-column HTML tables to plain text (`0.0%` GFM pipe tables across both rounds) and returned HTTP `400 REQS001 (Requests to this domain are forbidden)` on open public documentation (`developers.cloudflare.com`, `blog.cloudflare.com`) and legal scraping sandboxes (`toscrape.com`).
- **Jina Reader (`r.jina.ai`)**: Cheapest raw API fee and best GFM table retention (`89.5%`), but high nav/URL overhead (`63.1%` Garbage Token Tax) and HTTP `403` errors on `arxiv.org/html` and `huggingface.co`.
- **Tavily Extract (`basic`)**: Fastest P50 latency (`481ms`) and cleanest commercial output (`27.1%` noise), but returned HTTP `200` empty/stub payloads on `react.dev/reference/react/useEffect` (15 tokens) and `quotes.toscrape.com/js/` (0 tokens).
- **Apify Website Content Crawler (`playwright:adaptive`, `readableText`)**: Lowest commercial total pipeline cost (`$19.57/1k`), but stripped pricing cards on several modern SaaS pricing pages (`43%` pass on `pricing_tables` in Round 1) and averaged `8.6s` per page.

## Methodology & White-Hat Policy
- **100% Open Public Corpus (28 URLs)**: Developer docs, public SaaS pricing pages, technical blogs, package/repo pages, open standards, and legal JS demo sandboxes (`quotes.toscrape.com/js/`, `web-scraping.dev`, `books.toscrape.com`). **Zero CAPTCHA/anti-bot bypass targets, zero login-walled sites.**
- **Exact `o200k_base` Ground Truth**: Reference token counts are measured directly on DOM-stripped `<main>` / `<article>` rendered text (with `<nav>`, `<aside>`, `<header>`, `<footer>`, `.navbox`, `.toc` removed).
- **Rate-Limit Fairness**: Every provider is paced politely under its published free-tier RPM cap (e.g., 6.5s pacing for Firecrawl's 10 RPM free tier, 3.3s pacing for Jina's 20 RPM keyless tier) to guarantee zero artificial `429` penalties.
- **No Double-Counting**: `Garbage Token Tax %` is computed as `max(urlOverheadPct, navBoilerplateCharPct, excessOverMainPct)` capped at `99%`.

## Reproduce Locally
```bash
npm install
npm test

# Run the $0 DIY open-source baselines locally
npm run bench:diy

# Run any commercial providers by exporting their API keys:
# FIRECRAWL_API_KEY=... ZENROWS_API_KEY=... SCRAPINGBEE_API_KEY=... TAVILY_API_KEY=... APIFY_TOKEN=...
npm run bench:all
```

## Corrections, Vendor Disputes & Disclosure
- **Vendor Corrections Welcome**: If you maintain any tested API and believe a parameter flag (`onlyMainContent`, `htmlTransformer`, etc.) or pricing tier should be updated, please [open an Issue or PR](https://github.com/rz-apiflow-studio/mdbench/issues) with reproducible parameters.
- **Disclosure**: Outbound links on `mdbench.continuumspec.com` may include affiliate links that help fund automated re-runs at zero extra cost to readers. Scoring is 100% automated, open-source, and reproducible from this repository.
