import { getEncoding } from 'js-tiktoken';

const enc = getEncoding('o200k_base');

const ERROR_MARKERS = [
  'verify you are human',
  'just a moment...',
  'attention required! | cloudflare',
  'access denied',
  '403 forbidden',
  '404 page not found',
  'too many requests',
  'enable javascript and cookies',
];

const BOILERPLATE_PATTERNS = [
  /skip to (main )?content/i,
  /accept (all )?cookies/i,
  /cookie (policy|settings|preferences)/i,
  /privacy policy/i,
  /terms of (service|use)/i,
  /all rights reserved/i,
  /^©\s*\d{4}/i,
  /sign (in|up)\s*$/i,
  /log (in|out)\s*$/i,
  /table of contents/i,
  /on this page/i,
];

export function countTokens(text) {
  if (!text) return 0;
  try {
    return enc.encode(text).length;
  } catch {
    return Math.ceil(text.length / 4);
  }
}

function normalizeWs(s) {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function stripMarkdownForTextMatch(md) {
  return (md || '')
    // Replace markdown images ![alt](url) -> alt
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, ' $1 ')
    // Replace markdown links [text](url) -> text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, ' $1 ')
    // Normalize contractions consistently (we've -> weve) before stripping punctuation
    .replace(/['’`]/g, '')
    .replace(/[*_~#>|]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeAnchorForTextMatch(a) {
  return (a || '')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreMarkdown(markdown, corpusItem, latencyMs, httpOk) {
  const md = typeof markdown === 'string' ? markdown : '';
  const totalChars = md.length;
  const totalTokens = countTokens(md);

  // Estimate clean main reference tokens from corpus ground-truth chromeMainTextLen (~4.2 chars/token baseline, refined if mainRefTokens stored)
  const refTokens = corpusItem.chromeMainTokens || Math.max(50, Math.round((corpusItem.chromeMainTextLen || 1000) / 4.2));

  // 1. Anchor Recall (Anti-Fake-200 + Content Completeness, immune to inline markdown links/backticks)
  const normMd = stripMarkdownForTextMatch(md);
  const anchors = corpusItem.anchors || [];
  let matchedAnchors = 0;
  for (const a of anchors) {
    const na = normalizeAnchorForTextMatch(a);
    if (na.length >= 6 && normMd.includes(na)) {
      matchedAnchors++;
    }
  }
  const anchorRecall = anchors.length > 0 ? matchedAnchors / anchors.length : (totalTokens > 100 ? 1 : 0);

  // 2. Soft-block / error detection
  const headNorm = normalizeWs(md.slice(0, 1500));
  const softBlocked = ERROR_MARKERS.some((m) => headNorm.includes(m)) && totalTokens < 600;

  // 3. Link URL & Image URL Overhead ("Markdown Link Bloat Tax")
  const urlMatches = md.match(/https?:\/\/[^\s)\]>"]+/g) || [];
  const dataUriMatches = md.match(/data:image\/[^\s)\]>"]+/g) || [];
  const rawUrlText = [...urlMatches, ...dataUriMatches].join(' ');
  const urlOverheadTokens = countTokens(rawUrlText);
  const urlOverheadPct = totalTokens > 0 ? (urlOverheadTokens / totalTokens) * 100 : 0;

  // 4. Nav/Boilerplate Line Tax
  const lines = md.split('\n').map((l) => l.trim()).filter(Boolean);
  let navOrBoilerplateLines = 0;
  let navOrBoilerplateChars = 0;
  for (const line of lines) {
    const isShortLinkOnly = line.length < 140 && /^([-*+]\s*)?\[[^\]]{1,45}\]\([^)]+\)\s*$/.test(line);
    const isBoilerplate = line.length < 120 && BOILERPLATE_PATTERNS.some((rx) => rx.test(line));
    if (isShortLinkOnly || isBoilerplate) {
      navOrBoilerplateLines++;
      navOrBoilerplateChars += line.length;
    }
  }
  const navLinePct = lines.length > 0 ? (navOrBoilerplateLines / lines.length) * 100 : 0;
  const navCharPct = totalChars > 0 ? (navOrBoilerplateChars / totalChars) * 100 : 0;

  // 5. Total Excess Token Tax vs Clean Core Content
  const tokenRatioVsMain = refTokens > 0 ? totalTokens / refTokens : 1;
  const excessTokenTaxPct = totalTokens > refTokens ? ((totalTokens - refTokens) / totalTokens) * 100 : 0;

  // Composite Noise Bloat % = max of non-overlapping signals (URL token overhead, nav/boilerplate char share, excess tokens over clean main content)
  const compositeNoiseTaxPct = Math.min(99, Math.max(urlOverheadPct, navCharPct, excessTokenTaxPct));

  // 6. Table & Code Preservation
  const hasMdTable = /^\|.+\|\s*\n\|[\s:|-]+\|/m.test(md);
  const hasCodeFence = /```[\s\S]*?```/.test(md);
  const tableOk = corpusItem.chromeTableCount > 0 ? hasMdTable : null;
  const codeOk = corpusItem.chromeCodeCount > 2 ? hasCodeFence : null;

  // Pass criteria: HTTP OK, not soft-blocked, >= 40 tokens, and >= 50% verified ground-truth anchors recalled
  const passed = Boolean(httpOk && !softBlocked && totalTokens >= 40 && anchorRecall >= 0.5);

  return {
    passed,
    softBlocked,
    latencyMs: Math.round(latencyMs),
    totalChars,
    totalTokens,
    refTokens,
    matchedAnchors,
    totalAnchors: anchors.length,
    anchorRecallPct: Number((anchorRecall * 100).toFixed(1)),
    urlOverheadPct: Number(urlOverheadPct.toFixed(1)),
    navLinePct: Number(navLinePct.toFixed(1)),
    tokenRatioVsMain: Number(tokenRatioVsMain.toFixed(2)),
    excessTokenTaxPct: Number(excessTokenTaxPct.toFixed(1)),
    compositeNoiseTaxPct: Number(compositeNoiseTaxPct.toFixed(1)),
    tableOk,
    codeOk,
  };
}
