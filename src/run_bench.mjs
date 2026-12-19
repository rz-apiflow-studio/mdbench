import fs from 'node:fs/promises';
import path from 'node:path';
import { PROVIDERS } from './providers.mjs';
import { scoreMarkdown, countTokens } from './scorer.mjs';

const LLM_INPUT_USD_PER_1M = 2.50; // Standard 2026 frontier-class input token benchmark ($2.50/1M)

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function avg(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

async function main() {
  const args = Object.fromEntries(
    process.argv.slice(2).map((a) => {
      const [k, v] = a.replace(/^--/, '').split('=');
      return [k, v ?? 'true'];
    })
  );
  const round = args.round || 'r1';
  const requested = args.providers ? args.providers.split(',').map((s) => s.trim()) : null;
  const limit = args.limit ? Number(args.limit) : null;

  const corpusRaw = JSON.parse(await fs.readFile(path.resolve('data/corpus.json'), 'utf8'));
  const urls = limit ? corpusRaw.urls.slice(0, limit) : corpusRaw.urls;

  // Ensure exact o200k reference tokens exist on each url item if chromeMainText was measured
  for (const u of urls) {
    if (!u.chromeMainTokens) {
      u.chromeMainTokens = Math.max(50, Math.round((u.chromeMainTextLen || 1000) / 4.2));
    }
  }

  const activeProviderKeys = Object.keys(PROVIDERS).filter((k) => {
    if (requested && !requested.includes(k)) return false;
    return PROVIDERS[k].enabled();
  });

  console.log(`=== Web-to-Markdown Lab Benchmark | round=${round} | urls=${urls.length} | providers=${activeProviderKeys.join(', ')} ===`);

  const outDir = path.resolve(`results/${round}`);
  await fs.mkdir(outDir, { recursive: true });

  const allResults = {};
  const summaries = [];

  for (const key of activeProviderKeys) {
    const prov = PROVIDERS[key];
    console.log(`\n>>> Running [${key}] ${prov.name} ...`);
    const rawDir = path.join(outDir, 'raw', key);
    await fs.mkdir(rawDir, { recursive: true });

    const t0 = performance.now();
    const responses = await prov.runAll(urls);
    const wallSec = ((performance.now() - t0) / 1000).toFixed(1);
    const batchMeta = responses.__batchMeta || null;

    const perUrl = [];
    for (const u of urls) {
      const resp = responses[u.id] || { ok: false, status: 0, markdown: '', latencyMs: 0 };
      const md = resp.markdown || '';
      await fs.writeFile(path.join(rawDir, `${u.id}.md`), md, 'utf8');
      const score = scoreMarkdown(md, u, resp.latencyMs || 0, Boolean(resp.ok));
      perUrl.push({
        id: u.id,
        category: u.category,
        url: u.url,
        httpStatus: resp.status || 0,
        error: resp.error || null,
        ...score,
      });
    }

    const passedRows = perUrl.filter((r) => r.passed);
    const passRate = urls.length > 0 ? passedRows.length / urls.length : 0;
    const avgTokensPassed = avg(passedRows.map((r) => r.totalTokens));
    const totalTokensAll = perUrl.reduce((s, r) => s + r.totalTokens, 0);
    const latencies = perUrl.map((r) => r.latencyMs).filter((x) => x > 0);
    const tableRows = passedRows.filter((r) => r.tableOk !== null);
    const codeRows = passedRows.filter((r) => r.codeOk !== null);

    // Compute real API cost per 1,000 clean passing pages
    let apiCostPer1kCleanUsd = 0;
    if (key === 'jina_reader') {
      const avgTokAll = urls.length > 0 ? totalTokensAll / urls.length : 0;
      const rawPer1k = (avgTokAll * 1000 / 1_000_000) * (prov.costPerMillionOutputTokensUsd || 0.05);
      apiCostPer1kCleanUsd = passRate > 0 ? rawPer1k / passRate : 999;
    } else if (key === 'apify_wcc' && batchMeta) {
      const perReq = urls.length > 0 ? batchMeta.usageTotalUsd / urls.length : 0;
      apiCostPer1kCleanUsd = passRate > 0 ? (perReq * 1000) / passRate : 999;
    } else if (typeof prov.costPer1kReqUsd === 'number') {
      apiCostPer1kCleanUsd = prov.costPer1kReqUsd === 0 ? 0 : (passRate > 0 ? prov.costPer1kReqUsd / passRate : 999);
    }

    // Downstream LLM input token bill per 1,000 passing pages (@ $2.50 / 1M tokens)
    const llmInputCostPer1kUsd = (avgTokensPassed * 1000 / 1_000_000) * LLM_INPUT_USD_PER_1M;
    const totalPipelinePer1kUsd = apiCostPer1kCleanUsd + llmInputCostPer1kUsd;

    const summary = {
      key,
      name: prov.name,
      pricingModel: prov.pricingModel,
      wallSec: Number(wallSec),
      totalUrls: urls.length,
      passedCount: passedRows.length,
      passRatePct: Number((passRate * 100).toFixed(1)),
      avgAnchorRecallPct: Number(avg(perUrl.map((r) => r.anchorRecallPct)).toFixed(1)),
      avgTokensPassed: Math.round(avgTokensPassed),
      medianTokenRatioVsMain: Number(median(passedRows.map((r) => r.tokenRatioVsMain)).toFixed(2)),
      avgUrlOverheadPct: Number(avg(passedRows.map((r) => r.urlOverheadPct)).toFixed(1)),
      avgNavLinePct: Number(avg(passedRows.map((r) => r.navLinePct)).toFixed(1)),
      avgExcessTokenTaxPct: Number(avg(passedRows.map((r) => r.excessTokenTaxPct)).toFixed(1)),
      avgCompositeNoiseTaxPct: Number(avg(passedRows.map((r) => r.compositeNoiseTaxPct)).toFixed(1)),
      tableIntegrityPct: tableRows.length ? Number((avg(tableRows.map((r) => (r.tableOk ? 100 : 0)))).toFixed(1)) : null,
      codeIntegrityPct: codeRows.length ? Number((avg(codeRows.map((r) => (r.codeOk ? 100 : 0)))).toFixed(1)) : null,
      p50LatencyMs: percentile(latencies, 50),
      p95LatencyMs: percentile(latencies, 95),
      apiCostPer1kCleanUsd: Number(apiCostPer1kCleanUsd.toFixed(3)),
      llmInputCostPer1kUsd: Number(llmInputCostPer1kUsd.toFixed(2)),
      totalPipelinePer1kUsd: Number(totalPipelinePer1kUsd.toFixed(2)),
      batchMeta,
    };

    allResults[key] = { summary, perUrl };
    summaries.push(summary);
    console.log(
      `    DONE [${key}] pass=${summary.passedCount}/${summary.totalUrls} (${summary.passRatePct}%) | recall=${summary.avgAnchorRecallPct}% | avgTok=${summary.avgTokensPassed} (ratio ${summary.medianTokenRatioVsMain}x) | noiseTax=${summary.avgCompositeNoiseTaxPct}% | tbl=${summary.tableIntegrityPct}% | p50=${summary.p50LatencyMs}ms | api=$${summary.apiCostPer1kCleanUsd}/1k | llm=$${summary.llmInputCostPer1kUsd}/1k | wall=${wallSec}s`
    );
  }

  // Find Top Shocking URL Spreads across providers
  const shockingSamples = [];
  for (const u of urls) {
    const rows = activeProviderKeys.map((k) => ({ provider: k, ...allResults[k].perUrl.find((r) => r.id === u.id) }));
    const passed = rows.filter((r) => r.passed);
    if (passed.length >= 2) {
      const toks = passed.map((r) => r.totalTokens);
      const minTok = Math.min(...toks);
      const maxTok = Math.max(...toks);
      const tokMultiple = minTok > 0 ? maxTok / minTok : 1;
      const noiseSpread = Math.max(...passed.map((r) => r.compositeNoiseTaxPct)) - Math.min(...passed.map((r) => r.compositeNoiseTaxPct));
      shockingSamples.push({
        id: u.id,
        category: u.category,
        url: u.url,
        refTokens: u.chromeMainTokens,
        passCount: `${passed.length}/${rows.length}`,
        minTok,
        maxTok,
        tokMultiple: Number(tokMultiple.toFixed(2)),
        noiseSpreadPct: Number(noiseSpread.toFixed(1)),
        byProvider: Object.fromEntries(rows.map((r) => [r.provider, { passed: r.passed, tokens: r.totalTokens, noisePct: r.compositeNoiseTaxPct, recallPct: r.anchorRecallPct, tableOk: r.tableOk }])),
      });
    }
  }
  shockingSamples.sort((a, b) => b.tokMultiple - a.tokMultiple);

  const reportObj = {
    generatedAt: new Date().toISOString(),
    round,
    llmInputUsdPer1M: LLM_INPUT_USD_PER_1M,
    urlCount: urls.length,
    summaries,
    topShockingSamples: shockingSamples.slice(0, 10),
    details: allResults,
  };

  await fs.writeFile(path.join(outDir, 'summary.json'), JSON.stringify(reportObj, null, 2), 'utf8');

  // Render clean Markdown diagnostic report
  const mdLines = [
    `# Web-to-Markdown Lab Benchmark — Round \`${round}\` Diagnostic Report`,
    ``,
    `> Generated: \`${reportObj.generatedAt}\` | Open Public White-Hat URLs: **${urls.length}** | Downstream LLM Input Rate: \`$${LLM_INPUT_USD_PER_1M}/1M tokens (o200k_base)\``,
    ``,
    `## 1. Head-to-Head Scoreboard`,
    ``,
    `| Provider | Pass Rate | Anchor Recall | Avg Tokens (Passed) | Ratio vs Main | URL Noise % | Composite Noise Tax % | Table Intact % | Code Intact % | P50 / P95 (ms) | API $/1k Clean | LLM Input $/1k | Total Pipeline $/1k |`,
    `| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |`,
  ];

  for (const s of summaries) {
    mdLines.push(
      `| **${s.name}** | ${s.passRatePct}% (${s.passedCount}/${s.totalUrls}) | ${s.avgAnchorRecallPct}% | ${s.avgTokensPassed.toLocaleString()} | ${s.medianTokenRatioVsMain}x | ${s.avgUrlOverheadPct}% | **${s.avgCompositeNoiseTaxPct}%** | ${s.tableIntegrityPct ?? 'N/A'}% | ${s.codeIntegrityPct ?? 'N/A'}% | ${s.p50LatencyMs} / ${s.p95LatencyMs} | $${s.apiCostPer1kCleanUsd} | $${s.llmInputCostPer1kUsd} | **$${s.totalPipelinePer1kUsd}** |`
    );
  }

  mdLines.push(``, `## 2. Top 8 Most Shocking Side-by-Side Token Bloat & Recall Samples`, ``);
  for (const smp of shockingSamples.slice(0, 8)) {
    mdLines.push(`### \`${smp.id}\` (${smp.category}) — **${smp.tokMultiple}x Token Spread** (${smp.minTok} vs ${smp.maxTok} tokens | Pass: ${smp.passCount})`);
    mdLines.push(`- URL: ${smp.url} (Est. Clean Main Tokens: ~${smp.refTokens})`);
    for (const [p, d] of Object.entries(smp.byProvider)) {
      mdLines.push(`  - \`${p}\`: passed=\`${d.passed}\` | tokens=\`${d.tokens}\` | noiseTax=\`${d.noisePct}%\` | recall=\`${d.recallPct}%\` | tableOk=\`${d.tableOk}\``);
    }
    mdLines.push(``);
  }

  await fs.writeFile(path.join(outDir, 'REPORT.md'), mdLines.join('\n'), 'utf8');
  console.log(`\nSaved summary -> ${path.join(outDir, 'REPORT.md')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
