import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import puppeteer from 'puppeteer-core';

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function makeTurndown() {
  const td = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
  td.use(gfm);
  td.remove(['script', 'style', 'noscript', 'svg', 'iframe']);
  return td;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, latencyMs: performance.now() - start, headers: res.headers };
  } catch (err) {
    return { ok: false, status: 0, text: '', error: String(err), latencyMs: performance.now() - start };
  } finally {
    clearTimeout(timer);
  }
}

export const PROVIDERS = {
  raw_http_turndown: {
    name: 'Raw HTTP + Turndown (DIY Naive)',
    pricingModel: 'Self-hosted $0 API',
    costPer1kReqUsd: 0,
    enabled: () => true,
    async runAll(urls) {
      const td = makeTurndown();
      const out = {};
      for (const item of urls) {
        const res = await fetchWithTimeout(item.url, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*' } }, 20000);
        let md = '';
        if (res.ok && res.text) {
          try {
            const dom = new JSDOM(res.text, { url: item.url });
            md = td.turndown(dom.window.document.body?.innerHTML || '');
          } catch (e) {
            md = '';
          }
        }
        out[item.id] = { ok: res.ok, status: res.status, markdown: md, latencyMs: res.latencyMs, error: res.error };
      }
      return out;
    },
  },

  local_readability: {
    name: 'HTTP + Mozilla Readability (DIY OSS)',
    pricingModel: 'Self-hosted $0 API',
    costPer1kReqUsd: 0,
    enabled: () => true,
    async runAll(urls) {
      const td = makeTurndown();
      const out = {};
      for (const item of urls) {
        const res = await fetchWithTimeout(item.url, { headers: { 'User-Agent': UA, Accept: 'text/html,*/*' } }, 20000);
        let md = '';
        if (res.ok && res.text) {
          try {
            const dom = new JSDOM(res.text, { url: item.url });
            const article = new Readability(dom.window.document).parse();
            md = article?.content ? td.turndown(article.content) : '';
          } catch {
            md = '';
          }
        }
        out[item.id] = { ok: res.ok, status: res.status, markdown: md, latencyMs: res.latencyMs, error: res.error };
      }
      return out;
    },
  },

  local_chrome_readability: {
    name: 'Headless Chrome + Readability (DIY Browser)',
    pricingModel: 'Self-hosted infra (~$0.30/1k compute est.)',
    costPer1kReqUsd: 0.30,
    enabled: () => true,
    async runAll(urls) {
      const td = makeTurndown();
      const out = {};
      const browser = await puppeteer.launch({
        executablePath: CHROME_PATH,
        headless: 'new',
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      try {
        for (const item of urls) {
          const start = performance.now();
          const page = await browser.newPage();
          await page.setUserAgent(UA);
          try {
            const resp = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: 22000 });
            await new Promise((r) => setTimeout(r, 1500));
            const html = await page.content();
            const status = resp ? resp.status() : 0;
            const dom = new JSDOM(html, { url: item.url });
            const article = new Readability(dom.window.document).parse();
            const md = article?.content ? td.turndown(article.content) : '';
            out[item.id] = { ok: status >= 200 && status < 400, status, markdown: md, latencyMs: performance.now() - start };
          } catch (err) {
            out[item.id] = { ok: false, status: 0, markdown: '', latencyMs: performance.now() - start, error: String(err) };
          } finally {
            await page.close();
          }
        }
      } finally {
        await browser.close();
      }
      return out;
    },
  },

  jina_reader: {
    name: 'Jina Reader (r.jina.ai)',
    pricingModel: '$0.05 / 1M output tokens (token-metered)',
    costPer1kReqUsd: null, // calculated dynamically from actual output tokens
    costPerMillionOutputTokensUsd: 0.05,
    enabled: () => true,
    async runAll(urls) {
      const out = {};
      const apiKey = (process.env.JINA_API_KEY || '').trim();
      for (const item of urls) {
        const headers = {
          Accept: 'text/markdown',
          'User-Agent': UA,
          'X-Return-Format': 'markdown',
        };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        const res = await fetchWithTimeout(`https://r.jina.ai/${item.url}`, { headers }, 35000);
        out[item.id] = { ok: res.ok, status: res.status, markdown: res.ok ? res.text : '', latencyMs: res.latencyMs, error: res.error };
        // Respect 20 RPM keyless free limit politely (~3.3s pacing)
        if (!apiKey) await new Promise((r) => setTimeout(r, 3300));
      }
      return out;
    },
  },

  apify_wcc: {
    name: 'Apify Website Content Crawler (Adaptive)',
    pricingModel: 'Metered real run usageTotalUsd (Starter $19/mo+)',
    costPer1kReqUsd: null, // measured live from Apify run usageTotalUsd
    enabled: () => Boolean((process.env.APIFY_TOKEN || '').trim()),
    async runAll(urls) {
      const token = process.env.APIFY_TOKEN.trim();
      const start = performance.now();
      const input = {
        startUrls: urls.map((u) => ({ url: u.url })),
        crawlerType: 'playwright:adaptive',
        maxCrawlDepth: 0,
        maxCrawlPages: urls.length,
        maxConcurrency: 5,
        requestHandlerTimeoutSecs: 30,
        maxRequestRetries: 1,
        saveMarkdown: true,
        saveHtml: false,
        saveFiles: false,
        removeCookieWarnings: true,
        htmlTransformer: 'readableText',
        readableTextCharThreshold: 100,
      };
      const startRes = await fetchWithTimeout(
        `https://api.apify.com/v2/acts/apify~website-content-crawler/runs?token=${encodeURIComponent(token)}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) },
        30000
      );
      if (!startRes.ok) {
        const failOut = {};
        for (const u of urls) failOut[u.id] = { ok: false, status: startRes.status, markdown: '', latencyMs: 0, error: startRes.text.slice(0, 300) };
        return failOut;
      }
      const runData = JSON.parse(startRes.text).data;
      const runId = runData.id;
      const datasetId = runData.defaultDatasetId;
      let finalRun = runData;

      // Poll run completion up to 6 minutes
      for (let i = 0; i < 72; i++) {
        await new Promise((r) => setTimeout(r, 5000));
        const pollRes = await fetchWithTimeout(`https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(token)}`, {}, 20000);
        if (pollRes.ok) {
          finalRun = JSON.parse(pollRes.text).data;
          if (['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT'].includes(finalRun.status)) break;
        }
      }

      const totalElapsedMs = performance.now() - start;
      const usageTotalUsd = Number(finalRun.usageTotalUsd || 0);
      const dsRes = await fetchWithTimeout(
        `https://api.apify.com/v2/datasets/${datasetId}/items?token=${encodeURIComponent(token)}&clean=true`,
        {},
        30000
      );
      const items = dsRes.ok ? JSON.parse(dsRes.text) : [];
      const byUrl = new Map();
      for (const rec of items) {
        const key1 = (rec.crawl?.loadedUrl || rec.url || '').replace(/\/$/, '');
        const key2 = (rec.url || '').replace(/\/$/, '');
        if (key1) byUrl.set(key1, rec);
        if (key2) byUrl.set(key2, rec);
      }

      const avgLatencyMs = urls.length > 0 ? totalElapsedMs / urls.length : totalElapsedMs;
      const out = {};
      for (const u of urls) {
        const norm = u.url.replace(/\/$/, '');
        const rec = byUrl.get(norm);
        const md = rec?.markdown || rec?.text || '';
        const status = rec?.crawl?.httpStatusCode || (md ? 200 : 0);
        out[u.id] = {
          ok: Boolean(md && status >= 200 && status < 400),
          status,
          markdown: md,
          latencyMs: avgLatencyMs,
          _meta: { runId, runStatus: finalRun.status, usageTotalUsd },
        };
      }
      out.__batchMeta = { runId, runStatus: finalRun.status, usageTotalUsd, totalElapsedMs };
      return out;
    },
  },

  firecrawl: {
    name: 'Firecrawl (/v2/scrape Markdown)',
    pricingModel: '1 cr/page (Hobby $19/5k=$3.80/1k | Standard $99/100k=$0.99/1k)',
    costPer1kReqUsd: 3.80, // Hobby tier; report also lists Standard $0.99/1k
    costPer1kReqScaleUsd: 0.99,
    enabled: () => Boolean((process.env.FIRECRAWL_API_KEY || '').trim()),
    async runAll(urls) {
      const key = process.env.FIRECRAWL_API_KEY.trim();
      const out = {};
      for (const item of urls) {
        let res;
        for (let attempt = 0; attempt < 2; attempt++) {
          res = await fetchWithTimeout(
            'https://api.firecrawl.dev/v2/scrape',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
              body: JSON.stringify({ url: item.url, formats: ['markdown'], onlyMainContent: true }),
            },
            45000
          );
          if (res.status !== 429) break;
          await new Promise((r) => setTimeout(r, 15000));
        }
        let md = '';
        let ok = false;
        let err = res.error;
        if (res.ok) {
          try {
            const parsed = JSON.parse(res.text);
            md = parsed?.data?.markdown || '';
            ok = Boolean(parsed?.success && md);
          } catch (e) {
            err = String(e);
          }
        }
        out[item.id] = { ok, status: res.status, markdown: md, latencyMs: res.latencyMs, error: err };
        // Respect Firecrawl free-tier 10 RPM limit cleanly
        await new Promise((r) => setTimeout(r, 6500));
      }
      return out;
    },
  },

  zenrows_md: {
    name: 'ZenRows (JS Render + Markdown)',
    pricingModel: '5 cr/page w/ js_render (Build $16/45k=$1.78/1k | Launch $58/250k=$1.16/1k)',
    costPer1kReqUsd: 1.78,
    costPer1kReqScaleUsd: 1.16,
    enabled: () => Boolean((process.env.ZENROWS_API_KEY || '').trim()),
    async runAll(urls) {
      const key = process.env.ZENROWS_API_KEY.trim();
      const out = {};
      for (const item of urls) {
        const endpoint = `https://api.zenrows.com/v1/?apikey=${encodeURIComponent(key)}&url=${encodeURIComponent(item.url)}&js_render=true&response_type=markdown`;
        const res = await fetchWithTimeout(endpoint, {}, 45000);
        out[item.id] = { ok: res.ok, status: res.status, markdown: res.ok ? res.text : '', latencyMs: res.latencyMs, error: res.error };
        await new Promise((r) => setTimeout(r, 1000));
      }
      return out;
    },
  },

  scrapingbee_md: {
    name: 'ScrapingBee (JS Render + Markdown)',
    pricingModel: '5 cr/page w/ render_js (Hobby $19/75k=$1.27/1k | Freelance $49/250k=$0.98/1k)',
    costPer1kReqUsd: 1.27,
    costPer1kReqScaleUsd: 0.98,
    enabled: () => Boolean((process.env.SCRAPINGBEE_API_KEY || '').trim()),
    async runAll(urls) {
      const key = process.env.SCRAPINGBEE_API_KEY.trim();
      const out = {};
      for (const item of urls) {
        const endpoint = `https://app.scrapingbee.com/api/v1/?api_key=${encodeURIComponent(key)}&url=${encodeURIComponent(item.url)}&render_js=true&return_page_markdown=true`;
        const res = await fetchWithTimeout(endpoint, {}, 45000);
        out[item.id] = { ok: res.ok, status: res.status, markdown: res.ok ? res.text : '', latencyMs: res.latencyMs, error: res.error };
        await new Promise((r) => setTimeout(r, 1000));
      }
      return out;
    },
  },

  tavily_extract: {
    name: 'Tavily Extract API (Basic Markdown)',
    pricingModel: '1 cr / 5 URLs ($0.008/cr PAYG = $1.60/1k | Project $1.50/1k)',
    costPer1kReqUsd: 1.60,
    costPer1kReqScaleUsd: 1.00,
    enabled: () => Boolean((process.env.TAVILY_API_KEY || '').trim()),
    async runAll(urls) {
      const key = process.env.TAVILY_API_KEY.trim();
      const out = {};
      for (const item of urls) {
        const res = await fetchWithTimeout(
          'https://api.tavily.com/extract',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
            body: JSON.stringify({ urls: [item.url], extract_depth: 'basic', format: 'markdown' }),
          },
          35000
        );
        let md = '';
        let ok = false;
        if (res.ok) {
          try {
            const parsed = JSON.parse(res.text);
            md = parsed?.results?.[0]?.raw_content || '';
            ok = Boolean(md);
          } catch {}
        }
        out[item.id] = { ok, status: res.status, markdown: md, latencyMs: res.latencyMs, error: res.error };
        await new Promise((r) => setTimeout(r, 800));
      }
      return out;
    },
  },
};
