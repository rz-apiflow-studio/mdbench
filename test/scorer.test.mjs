import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { scoreMarkdown, countTokens } from '../src/scorer.mjs';

test('countTokens uses exact o200k_base tokenization', () => {
  assert.equal(countTokens(''), 0);
  const n = countTokens('The Hidden Token Tax of AI Web Scrapers');
  assert.ok(n >= 7 && n <= 12, `unexpected token count: ${n}`);
});

test('scoreMarkdown matches anchors despite inline links, backticks, and apostrophes', () => {
  const item = {
    chromeMainTokens: 120,
    chromeTableCount: 1,
    chromeCodeCount: 4,
    anchors: [
      'Pricing Overview',
      'In this post, we share what weve learned',
      'Fetch API provides a JavaScript interface',
    ],
  };
  const md = [
    '# Pricing Overview',
    '',
    "In this post, we share what we've learned building production agents.",
    'The [Fetch API](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API) provides a `JavaScript` interface for HTTP.',
    '',
    '| Tier | Monthly |',
    '| :--- | :---: |',
    '| Hobby | $19 |',
    '| Standard | $99 |',
    '',
    '```js',
    'const res = await fetch("https://example.com");',
    'console.log(await res.text());',
    '```',
  ].join('\n');

  const res = scoreMarkdown(md, item, 420, true);
  assert.equal(res.passed, true);
  assert.equal(res.anchorRecallPct, 100);
  assert.equal(res.tableOk, true);
  assert.equal(res.codeOk, true);
  assert.equal(res.softBlocked, false);
});

test('scoreMarkdown detects nav/URL token bloat without double-counting > 99%', () => {
  const item = {
    chromeMainTokens: 80,
    chromeTableCount: 0,
    chromeCodeCount: 0,
    anchors: ['Core Content Heading', 'Real paragraph text lives right here'],
  };
  const nav = Array.from({ length: 80 }, (_, i) => `- [Menu ${i}](https://example.com/nav/path/section-${i}?ref=top)`).join('\n');
  const md = `${nav}\n\n# Core Content Heading\n\nReal paragraph text lives right here with clean detail and examples.`;
  const res = scoreMarkdown(md, item, 1200, true);
  assert.equal(res.passed, true);
  assert.ok(res.compositeNoiseTaxPct >= 70 && res.compositeNoiseTaxPct <= 99);
  assert.ok(res.urlOverheadPct >= 40);
});

test('scoreMarkdown catches soft-blocked and empty fake-200 stubs', () => {
  const item = {
    chromeMainTokens: 500,
    chromeTableCount: 0,
    chromeCodeCount: 0,
    anchors: ['useEffect Reference', 'Synchronize a component with external system'],
  };
  const stub = 'React v19.3 Search Learn Reference Community Blog';
  const resStub = scoreMarkdown(stub, item, 450, true);
  assert.equal(resStub.passed, false);

  const blocked = 'Just a moment... Verify you are human to continue.';
  const resBlocked = scoreMarkdown(blocked, item, 800, true);
  assert.equal(resBlocked.passed, false);
  assert.equal(resBlocked.softBlocked, true);
});

test('published data/benchmark.json and data/corpus.json pass schema integrity checks', async () => {
  const corpus = JSON.parse(await fs.readFile(path.resolve('data/corpus.json'), 'utf8'));
  const bench = JSON.parse(await fs.readFile(path.resolve('data/benchmark.json'), 'utf8'));
  const siteBench = JSON.parse(await fs.readFile(path.resolve('site/data/benchmark.json'), 'utf8'));

  assert.equal(corpus.urls.length, 28);
  assert.equal(bench.urls.length, 28);
  assert.equal(bench.providers.length, 9);
  assert.equal(bench.totalScrapes, 504);
  assert.deepEqual(bench.providers.map((p) => p.key), siteBench.providers.map((p) => p.key));

  for (const u of corpus.urls) {
    assert.ok(u.chromeMainTokens >= 50, `missing exact o200k ref tokens for ${u.id}`);
    assert.ok(u.anchors.length >= 2, `missing ground-truth anchors for ${u.id}`);
  }
});
