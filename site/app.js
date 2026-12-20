(() => {
  'use strict';

  const QUICK_PICKS = [
    { id: 'doc_supabase_db', label: 'Supabase Docs (9.6×)' },
    { id: 'doc_cf_workers_fetch', label: 'Cloudflare Docs (9.3×)' },
    { id: 'doc_fastapi_first', label: 'FastAPI Docs (3.5×)' },
    { id: 'price_vercel', label: 'Vercel Pricing' },
    { id: 'price_supabase', label: 'Supabase Pricing (Tables)' },
    { id: 'js_quotes_spa', label: 'JS-Only SPA' },
    { id: 'cat_pypi_fastapi', label: 'PyPI FastAPI (56k tok)' },
  ];

  // Calibrated label offsets for zero overlap on the 9-provider Pareto chart
  const SCATTER_LABEL_POS = {
    firecrawl: { dx: 12, dy: 4, anchor: 'start' },
    scrapingbee_md: { dx: 12, dy: 4, anchor: 'start' },
    tavily_extract: { dx: 11, dy: -8, anchor: 'start' },
    apify_wcc: { dx: 11, dy: 14, anchor: 'start' },
    jina_reader: { dx: -12, dy: 4, anchor: 'end' },
    zenrows_md: { dx: -12, dy: 4, anchor: 'end' },
    local_chrome_readability: { dx: 11, dy: -8, anchor: 'start' },
    local_readability: { dx: 11, dy: 14, anchor: 'start' },
    raw_http_turndown: { dx: -12, dy: 4, anchor: 'end' },
  };

  let DATA = null;
  let activeChart = 'scatter';
  let activeCategory = 'all';
  let showDiy = true;
  let sortKey = 'passRate';
  let sortDir = 'desc';
  let selectedUrlId = 'doc_supabase_db';

  const fmtInt = (n) => Math.round(n || 0).toLocaleString('en-US');
  const fmtUsd = (n, d = 2) => `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`;

  function avg(arr) {
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  }

  function noiseColor(noiseTax) {
    if (noiseTax <= 35) return '#176953'; // Forest Teal
    if (noiseTax <= 50) return '#a46816'; // Warm Ochre
    return '#b83a28'; // Editorial Vermilion
  }

  function showTooltip(evt, html) {
    const tip = document.getElementById('svg-tooltip');
    if (!tip) return;
    tip.innerHTML = html;
    tip.hidden = false;
    const pad = 14;
    const rect = tip.getBoundingClientRect();
    let left = evt.clientX + pad;
    let top = evt.clientY - rect.height / 2;
    if (left + rect.width > window.innerWidth - 12) {
      left = evt.clientX - rect.width - pad;
    }
    if (top < 12) top = 12;
    if (top + rect.height > window.innerHeight - 12) {
      top = window.innerHeight - rect.height - 12;
    }
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
  }

  function hideTooltip() {
    const tip = document.getElementById('svg-tooltip');
    if (tip) tip.hidden = true;
  }

  function renderChart() {
    const stage = document.getElementById('chart-stage');
    const legend = document.getElementById('fig-legend');
    const titleEl = document.getElementById('fig-title');
    const subEl = document.getElementById('fig-sub');

    document.querySelectorAll('.seg-btn').forEach((btn) => {
      const on = btn.dataset.chart === activeChart;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    if (activeChart === 'scatter') {
      titleEl.textContent = 'Reliability vs. True Total Pipeline Cost (per 1,000 Clean Pages)';
      subEl.textContent = 'Each point plots 2-round pass rate against total end-to-end spend (effective scrape API cost + downstream LLM input tokens at $2.50/1M). Upper-left is optimal.';
      legend.innerHTML = `
        <span class="leg-item"><i class="leg-dot" style="background:#176953"></i>Low Noise Tax (≤35%)</span>
        <span class="leg-item"><i class="leg-dot" style="background:#a46816"></i>Moderate Noise (35–50%)</span>
        <span class="leg-item"><i class="leg-dot" style="background:#b83a28"></i>High Noise Tax (&gt;50%)</span>
        <span class="leg-item"><i class="leg-dot" style="background:#1c1b18"></i>Commercial API</span>
        <span class="leg-item"><i class="leg-dot hollow"></i>DIY Open-Source Baseline</span>
      `;
      renderScatterSvg(stage);
    } else {
      titleEl.textContent = 'True Cost Decomposition per 1,000 Clean Pages ($2.50 / 1M LLM Input)';
      subEl.textContent = 'Sorted lowest to highest end-to-end spend. Red segments show dollars wasted feeding navigation chrome and raw URL noise into your LLM context window.';
      legend.innerHTML = `
        <span class="leg-item"><i class="leg-sq" style="background:#1d4e89"></i>Effective Scrape API Cost</span>
        <span class="leg-item"><i class="leg-sq" style="background:#8c96a2"></i>Useful Signal LLM Tokens</span>
        <span class="leg-item"><i class="leg-sq" style="background:#b83a28"></i>Wasted Garbage Token Tax</span>
      `;
      renderBreakdownSvg(stage);
    }
  }

  function renderScatterSvg(stage) {
    const W = 920;
    const H = 370;
    const M = { top: 24, right: 32, bottom: 52, left: 62 };
    const pw = W - M.left - M.right;
    const ph = H - M.top - M.bottom;

    const minX = 12;
    const maxX = 36;
    const minY = 73;
    const maxY = 104;

    const sx = (v) => M.left + ((v - minX) / (maxX - minX)) * pw;
    const sy = (v) => M.top + ph - ((v - minY) / (maxY - minY)) * ph;

    const xTicks = [15, 20, 25, 30, 35];
    const yTicks = [75, 80, 85, 90, 95, 100];

    const optX = sx(minX);
    const optW = sx(25) - sx(minX);
    const optY = sy(maxY);
    const optH = sy(92) - sy(maxY);

    // Pareto frontier: Chrome+Readability (14.10, 89.3) -> Firecrawl v2 (22.98, 100.0)
    const pChrome = DATA.providers.find((p) => p.key === 'local_chrome_readability');
    const pFire = DATA.providers.find((p) => p.key === 'firecrawl');

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Pareto Frontier scatter plot of reliability versus total pipeline cost">`;

    // Optimal zone
    svg += `<rect x="${optX.toFixed(1)}" y="${optY.toFixed(1)}" width="${optW.toFixed(1)}" height="${optH.toFixed(1)}" fill="#eaf5f0" opacity="0.72" />`;
    svg += `<text x="${(optX + 10).toFixed(1)}" y="${(optY + 15).toFixed(1)}" fill="#176953" font-family="IBM Plex Mono, monospace" font-size="10" font-weight="600" letter-spacing="0.05em">OPTIMAL FRONTIER · HIGH PASS / LOWER COST</text>`;

    // High-tax trap zone (right)
    const trapX = sx(30);
    const trapW = sx(maxX) - trapX;
    svg += `<rect x="${trapX.toFixed(1)}" y="${sy(maxY).toFixed(1)}" width="${trapW.toFixed(1)}" height="${(sy(minY) - sy(maxY)).toFixed(1)}" fill="#fbefec" opacity="0.55" />`;
    svg += `<text x="${(sx(maxX) - 10).toFixed(1)}" y="${(sy(maxY) + 15).toFixed(1)}" text-anchor="end" fill="#b83a28" font-family="IBM Plex Mono, monospace" font-size="10" font-weight="600" letter-spacing="0.05em">HIGH GARBAGE TAX (&gt;$30 / 1K)</text>`;

    // Gridlines
    for (const yv of yTicks) {
      const y = sy(yv);
      svg += `<line x1="${M.left}" y1="${y.toFixed(1)}" x2="${W - M.right}" y2="${y.toFixed(1)}" stroke="${yv === 100 ? '#c9c5b8' : '#e6e3da'}" stroke-dasharray="${yv === 100 ? 'none' : '3,3'}" />`;
      svg += `<text x="${M.left - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#76736a" font-family="IBM Plex Mono, monospace" font-size="11">${yv}%</text>`;
    }

    for (const xv of xTicks) {
      const x = sx(xv);
      svg += `<line x1="${x.toFixed(1)}" y1="${M.top}" x2="${x.toFixed(1)}" y2="${H - M.bottom}" stroke="#ebe8e0" stroke-dasharray="3,3" />`;
      svg += `<text x="${x.toFixed(1)}" y="${H - M.bottom + 18}" text-anchor="middle" fill="#76736a" font-family="IBM Plex Mono, monospace" font-size="11">$${xv}</text>`;
    }

    // Axes
    svg += `<line x1="${M.left}" y1="${H - M.bottom}" x2="${W - M.right}" y2="${H - M.bottom}" stroke="#1c1b18" stroke-width="1.2" />`;
    svg += `<line x1="${M.left}" y1="${M.top}" x2="${M.left}" y2="${H - M.bottom}" stroke="#1c1b18" stroke-width="1.2" />`;

    // Axis titles
    svg += `<text x="${(M.left + pw / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#4a4842" font-family="IBM Plex Sans, sans-serif" font-size="12" font-weight="600">True Total Pipeline Cost per 1,000 Clean Pages (USD, lower is better → left)</text>`;
    svg += `<text x="18" y="${(M.top + ph / 2).toFixed(1)}" text-anchor="middle" transform="rotate(-90 18 ${(M.top + ph / 2).toFixed(1)})" fill="#4a4842" font-family="IBM Plex Sans, sans-serif" font-size="12" font-weight="600">2-Round Pass Rate (%)</text>`;

    // Pareto line
    if (pChrome && pFire) {
      svg += `<line x1="${sx(pChrome.avgTotalCost1k).toFixed(1)}" y1="${sy(pChrome.avgPassPct).toFixed(1)}" x2="${sx(pFire.avgTotalCost1k).toFixed(1)}" y2="${sy(pFire.avgPassPct).toFixed(1)}" stroke="#176953" stroke-width="1.4" stroke-dasharray="4,4" opacity="0.7" />`;
    }

    // Points
    for (const p of DATA.providers) {
      const cx = sx(p.avgTotalCost1k);
      const cy = sy(p.avgPassPct);
      const col = noiseColor(p.avgNoiseTaxPct);
      const isDiy = p.tier === 'diy';
      const pos = SCATTER_LABEL_POS[p.key] || { dx: 10, dy: 4, anchor: 'start' };
      const r = isDiy ? 6.5 : 7.5;

      svg += `<g class="scatter-pt" data-key="${p.key}" tabindex="0">`;
      svg += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="15" fill="transparent" />`;
      if (isDiy) {
        svg += `<circle class="pt-ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="#ffffff" stroke="${col}" stroke-width="2.3" />`;
      } else {
        svg += `<circle class="pt-ring" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="${col}" stroke="#ffffff" stroke-width="1.8" />`;
      }
      const lx = cx + pos.dx;
      const ly = cy + pos.dy;
      const subLabel = `${fmtUsd(p.avgTotalCost1k, 2)} · ${p.avgPassPct.toFixed(1)}%`;
      svg += `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${pos.anchor}" fill="${isDiy ? '#5c5952' : '#1c1b18'}" font-family="IBM Plex Sans, sans-serif" font-size="12" font-weight="${isDiy ? '500' : '600'}" style="paint-order:stroke;stroke:#ffffff;stroke-width:4px;stroke-linejoin:round;">${p.shortName}</text>`;
      svg += `<text x="${lx.toFixed(1)}" y="${(ly + 13).toFixed(1)}" text-anchor="${pos.anchor}" fill="#76736a" font-family="IBM Plex Mono, monospace" font-size="10.2" style="paint-order:stroke;stroke:#ffffff;stroke-width:4px;stroke-linejoin:round;">${subLabel}</text>`;
      svg += `</g>`;
    }

    svg += `</svg>`;
    stage.innerHTML = svg;

    stage.querySelectorAll('.scatter-pt').forEach((g) => {
      const p = DATA.providers.find((x) => x.key === g.dataset.key);
      if (!p) return;
      const wasted = p.avgLlmCost1k * (p.avgNoiseTaxPct / 100);
      const html = `
        <div class="tt-title"><span>${p.shortName}</span><span class="tt-tier">${p.tier === 'diy' ? 'DIY' : 'API'}</span></div>
        <div class="tt-grid">
          <span>Pass Rate (2 rnds)</span><strong>${p.avgPassPct.toFixed(1)}%</strong>
          <span>Avg Tokens / Page</span><strong>${fmtInt(p.avgTokens)}</strong>
          <span>Garbage Token Tax</span><strong style="color:${noiseColor(p.avgNoiseTaxPct)}">${p.avgNoiseTaxPct.toFixed(1)}%</strong>
          <span>Scrape API / 1k</span><strong>${fmtUsd(p.avgApiCost1k, 2)}</strong>
          <span>LLM Tokens / 1k</span><strong>${fmtUsd(p.avgLlmCost1k, 2)}</strong>
          <span>Est. Tax Wasted / 1k</span><strong style="color:#b83a28">${fmtUsd(wasted, 2)}</strong>
          <span>Total Pipeline / 1k</span><strong>${fmtUsd(p.avgTotalCost1k, 2)}</strong>
        </div>
      `;
      g.addEventListener('mousemove', (e) => showTooltip(e, html));
      g.addEventListener('mouseenter', (e) => showTooltip(e, html));
      g.addEventListener('mouseleave', hideTooltip);
      g.addEventListener('blur', hideTooltip);
    });
  }

  function renderBreakdownSvg(stage) {
    const items = [...DATA.providers].sort((a, b) => a.avgTotalCost1k - b.avgTotalCost1k);
    const W = 920;
    const rowH = 34;
    const M = { top: 14, right: 108, bottom: 38, left: 176 };
    const H = M.top + items.length * rowH + M.bottom;
    const pw = W - M.left - M.right;
    const maxV = 36;
    const sx = (v) => (v / maxV) * pw;

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Horizontal stacked bar chart decomposing total cost per 1,000 pages into API cost, useful LLM tokens, and wasted garbage token tax">`;

    for (const xv of [0, 5, 10, 15, 20, 25, 30, 35]) {
      const x = M.left + sx(xv);
      svg += `<line x1="${x.toFixed(1)}" y1="${M.top}" x2="${x.toFixed(1)}" y2="${H - M.bottom}" stroke="${xv === 0 ? '#1c1b18' : '#e6e3da'}" stroke-dasharray="${xv === 0 ? 'none' : '3,3'}" />`;
      svg += `<text x="${x.toFixed(1)}" y="${H - M.bottom + 18}" text-anchor="middle" fill="#76736a" font-family="IBM Plex Mono, monospace" font-size="11">$${xv}</text>`;
    }

    items.forEach((p, idx) => {
      const y = M.top + idx * rowH + 6;
      const bh = 20;
      const wasteUsd = p.avgLlmCost1k * (p.avgNoiseTaxPct / 100);
      const signalUsd = Math.max(0, p.avgLlmCost1k - wasteUsd);
      const apiW = sx(p.avgApiCost1k);
      const sigW = sx(signalUsd);
      const taxW = sx(wasteUsd);
      const totalX = M.left + apiW + sigW + taxW;
      const isDiy = p.tier === 'diy';

      svg += `<g class="scatter-pt" data-key="${p.key}">`;
      svg += `<text x="${M.left - 12}" y="${(y + 14).toFixed(1)}" text-anchor="end" fill="${isDiy ? '#66635b' : '#1c1b18'}" font-family="IBM Plex Sans, sans-serif" font-size="12.5" font-weight="${isDiy ? '500' : '600'}">${p.shortName}</text>`;
      if (apiW > 0.5) {
        svg += `<rect x="${M.left.toFixed(1)}" y="${y}" width="${apiW.toFixed(1)}" height="${bh}" fill="#1d4e89" />`;
      }
      svg += `<rect x="${(M.left + apiW).toFixed(1)}" y="${y}" width="${sigW.toFixed(1)}" height="${bh}" fill="#8c96a2" />`;
      svg += `<rect x="${(M.left + apiW + sigW).toFixed(1)}" y="${y}" width="${taxW.toFixed(1)}" height="${bh}" fill="#b83a28" />`;
      svg += `<text x="${(totalX + 8).toFixed(1)}" y="${(y + 14).toFixed(1)}" fill="#1c1b18" font-family="IBM Plex Mono, monospace" font-size="11.5" font-weight="600">${fmtUsd(p.avgTotalCost1k, 2)} <tspan fill="#b83a28" font-weight="500">(${p.avgNoiseTaxPct.toFixed(0)}% tax)</tspan></text>`;
      svg += `</g>`;
    });

    svg += `</svg>`;
    stage.innerHTML = svg;

    stage.querySelectorAll('.scatter-pt').forEach((g) => {
      const p = DATA.providers.find((x) => x.key === g.dataset.key);
      if (!p) return;
      const wasteUsd = p.avgLlmCost1k * (p.avgNoiseTaxPct / 100);
      const sigUsd = Math.max(0, p.avgLlmCost1k - wasteUsd);
      const html = `
        <div class="tt-title"><span>${p.shortName}</span><span class="tt-tier">${p.avgPassPct.toFixed(1)}% pass</span></div>
        <div class="tt-grid">
          <span>Scrape API / 1k</span><strong>${fmtUsd(p.avgApiCost1k, 2)}</strong>
          <span>Useful Signal LLM / 1k</span><strong>${fmtUsd(sigUsd, 2)}</strong>
          <span>Garbage Tax Wasted / 1k</span><strong style="color:#b83a28">${fmtUsd(wasteUsd, 2)}</strong>
          <span>Total Pipeline / 1k</span><strong>${fmtUsd(p.avgTotalCost1k, 2)}</strong>
        </div>
      `;
      g.addEventListener('mousemove', (e) => showTooltip(e, html));
      g.addEventListener('mouseenter', (e) => showTooltip(e, html));
      g.addEventListener('mouseleave', hideTooltip);
    });
  }

  function computeCategoryRows() {
    const filteredUrls = activeCategory === 'all'
      ? DATA.urls
      : DATA.urls.filter((u) => u.category === activeCategory);

    return DATA.providers
      .filter((p) => showDiy || p.tier === 'commercial')
      .map((p) => {
        if (activeCategory === 'all') {
          return {
            ...p,
            passRate: p.avgPassPct,
            recall: p.avgRecallPct,
            avgTokens: p.avgTokens,
            noiseTax: p.avgNoiseTaxPct,
            tablePct: p.avgTablePct,
            codePct: p.avgCodePct,
            p50: p.avgP50Ms,
            apiCost: p.avgApiCost1k,
            llmCost: p.avgLlmCost1k,
            totalCost: p.avgTotalCost1k,
          };
        }

        const cells = filteredUrls.map((u) => u.byProvider[p.key]).filter(Boolean);
        const passed = cells.filter((c) => c.passedRounds > 0);
        const passRate = Number(avg(cells.map((c) => c.passPct)).toFixed(1));
        const recall = Number(avg(cells.map((c) => c.avgRecallPct)).toFixed(1));
        const avgTokens = Math.round(avg(passed.map((c) => c.avgTokens)));
        const noiseTax = Number(avg(passed.map((c) => c.avgNoiseTaxPct)).toFixed(1));
        const tblCells = passed.filter((c) => c.tableOk !== null);
        const codeCells = passed.filter((c) => c.codeOk !== null);
        const tablePct = tblCells.length ? Number(avg(tblCells.map((c) => (c.tableOk ? 100 : 0))).toFixed(1)) : null;
        const codePct = codeCells.length ? Number(avg(codeCells.map((c) => (c.codeOk ? 100 : 0))).toFixed(1)) : null;
        const p50 = Math.round(avg(cells.map((c) => c.avgLatencyMs)));

        const pr = passRate / 100;
        let apiCost = 0;
        if (p.key === 'jina_reader') {
          const allTok = avg(cells.map((c) => c.avgTokens));
          apiCost = pr > 0 ? ((allTok * 1000) / 1e6) * 0.05 / pr : 0;
        } else if (p.entryCostPer1k > 0) {
          apiCost = pr > 0 ? p.entryCostPer1k / pr : 0;
        }
        const llmCost = passed.length ? (avgTokens * 1000 / 1e6) * DATA.defaultLlmInputUsdPer1M : 0;
        const totalCost = apiCost + llmCost;

        return {
          ...p,
          passRate,
          recall,
          avgTokens,
          noiseTax,
          tablePct,
          codePct,
          p50,
          apiCost: Number(apiCost.toFixed(2)),
          llmCost: Number(llmCost.toFixed(2)),
          totalCost: Number(totalCost.toFixed(2)),
        };
      });
  }

  function renderPills() {
    const el = document.getElementById('cat-pills');
    el.innerHTML = '';
    for (const c of DATA.categories) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-tab${c.id === activeCategory ? ' active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', c.id === activeCategory ? 'true' : 'false');
      btn.innerHTML = `${c.label} <span class="cat-count">${c.count}</span>`;
      btn.addEventListener('click', () => {
        activeCategory = c.id;
        renderPills();
        renderLeaderboard();
      });
      el.appendChild(btn);
    }
  }

  function clsByThreshold(val, good, bad, lowerIsBetter = false) {
    if (val === null || val === undefined) return 'c-muted';
    if (lowerIsBetter) {
      if (val <= good) return 'c-good';
      if (val >= bad) return 'c-bad';
      return 'c-mid';
    }
    if (val >= good) return 'c-good';
    if (val <= bad) return 'c-bad';
    return 'c-mid';
  }

  function barTone(val, good, bad, lowerIsBetter = false) {
    if (val === null || val === undefined) return '';
    if (lowerIsBetter) {
      if (val <= good) return 'good';
      if (val >= bad) return 'bad';
      return 'mid';
    }
    if (val >= good) return 'good';
    if (val <= bad) return 'bad';
    return 'mid';
  }

  function renderLeaderboard() {
    const rows = computeCategoryRows();
    rows.sort((a, b) => {
      let va = a[sortKey];
      let vb = b[sortKey];
      if (sortKey === 'name') {
        return sortDir === 'asc' ? a.shortName.localeCompare(b.shortName) : b.shortName.localeCompare(a.shortName);
      }
      va = va === null || va === undefined ? -1 : va;
      vb = vb === null || vb === undefined ? -1 : vb;
      return sortDir === 'asc' ? va - vb : vb - va;
    });

    document.querySelectorAll('#leader-table thead th').forEach((th) => {
      const k = th.dataset.sort;
      const base = th.textContent.replace(/ [▲▼]$/, '');
      if (k === sortKey) {
        th.classList.add('sorted');
        th.textContent = `${base} ${sortDir === 'asc' ? '▲' : '▼'}`;
      } else {
        th.classList.remove('sorted');
        th.textContent = base;
      }
    });

    const colKeys = ['name', 'passRate', 'recall', 'avgTokens', 'noiseTax', 'tablePct', 'codePct', 'p50', 'apiCost', 'llmCost', 'totalCost'];
    const sc = (k) => (sortKey === k ? ' sorted-col' : '');

    const tbody = document.getElementById('leader-body');
    tbody.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.tier === 'diy') tr.className = 'diy-row';

      const jitterTxt = activeCategory === 'all' ? `<span class="jitter">±${r.noiseDeltaPp}</span>` : '';
      const passTone = barTone(r.passRate, 95, 80);
      const noiseTone = barTone(r.noiseTax, 32, 55, true);
      const isWarn = r.key === 'zenrows_md';

      tr.innerHTML = `
        <td class="${sc('name').trim()}">
          <div class="prov-title">
            <a href="${r.url}" target="_blank" rel="noopener sponsored">${r.shortName} ↗</a>
            <span class="tier-tag">${r.tier === 'diy' ? 'DIY' : 'API'}</span>
          </div>
          <div class="prov-note${isWarn ? ' warn-note' : ''}">${r.badge}</div>
        </td>
        <td class="${clsByThreshold(r.passRate, 95, 80)}${sc('passRate')}">
          <div class="metric-cell">
            <span>${r.passRate.toFixed(1)}%</span>
            <span class="micro-track"><span class="micro-fill ${passTone}" style="display:block;width:${Math.min(100, r.passRate)}%"></span></span>
          </div>
        </td>
        <td class="${sc('recall').trim()}">${r.recall.toFixed(1)}%</td>
        <td class="${sc('avgTokens').trim()}">${r.avgTokens ? fmtInt(r.avgTokens) : '—'}</td>
        <td class="${clsByThreshold(r.noiseTax, 32, 55, true)}${sc('noiseTax')}">
          <div class="metric-cell">
            <span>${r.avgTokens ? r.noiseTax.toFixed(1) + '%' : '—'}${jitterTxt}</span>
            <span class="micro-track"><span class="micro-fill ${noiseTone}" style="display:block;width:${Math.min(100, r.noiseTax)}%"></span></span>
          </div>
        </td>
        <td class="${clsByThreshold(r.tablePct, 83, 55)}${sc('tablePct')}">${r.tablePct === null ? 'N/A' : r.tablePct.toFixed(1) + '%'}</td>
        <td class="${clsByThreshold(r.codePct, 85, 50)}${sc('codePct')}">${r.codePct === null ? 'N/A' : r.codePct.toFixed(1) + '%'}</td>
        <td class="${sc('p50').trim()}">${fmtInt(r.p50)}</td>
        <td class="${sc('apiCost').trim()}">${fmtUsd(r.apiCost, 2)}</td>
        <td class="${sc('llmCost').trim()}">${fmtUsd(r.llmCost, 2)}</td>
        <td class="c-total${sc('totalCost')}">${fmtUsd(r.totalCost, 2)}</td>
      `;
      tbody.appendChild(tr);
    }
  }

  function renderCalculator() {
    const pages = Number(document.getElementById('pages-range').value);
    const llmPrice = Number(document.getElementById('llm-preset').value);
    const tier = document.getElementById('tier-select').value;

    document.getElementById('pages-val').textContent = `${fmtInt(pages)} / mo`;
    document.getElementById('llm-val').textContent = `$${llmPrice.toFixed(2)} / 1M`;

    const targets = DATA.providers.filter((p) => p.tier === 'commercial' || p.key === 'local_chrome_readability');
    const items = targets.map((p) => {
      const pr = p.avgPassPct / 100;
      let rawApiPer1k = tier === 'scale' ? p.scaleCostPer1k : p.entryCostPer1k;
      if (p.key === 'jina_reader') {
        rawApiPer1k = (p.avgTokens * 1000 / 1e6) * 0.05;
      }
      const effectiveApiPer1k = pr > 0 ? rawApiPer1k / pr : rawApiPer1k;
      const apiMonthly = (pages / 1000) * effectiveApiPer1k;
      const llmMonthly = (pages * p.avgTokens / 1e6) * llmPrice;
      const wasteMonthly = llmMonthly * (p.avgNoiseTaxPct / 100);
      const signalMonthly = Math.max(0, llmMonthly - wasteMonthly);
      const totalMonthly = apiMonthly + llmMonthly;
      return { p, apiMonthly, signalMonthly, wasteMonthly, llmMonthly, totalMonthly };
    }).sort((a, b) => a.totalMonthly - b.totalMonthly);

    const maxTotal = Math.max(...items.map((x) => x.totalMonthly), 1);
    const commItems = items.filter((x) => x.p.tier === 'commercial');
    const cheapestComm = commItems[0];
    const priciestComm = commItems[commItems.length - 1];
    const savingsMo = Math.max(0, priciestComm.totalMonthly - cheapestComm.totalMonthly);

    document.getElementById('savings-monthly').textContent = `${fmtUsd(savingsMo, 0)} / mo`;
    document.getElementById('savings-desc').textContent =
      `At ${fmtInt(pages)} pages/mo, switching from ${priciestComm.p.shortName} (${fmtUsd(priciestComm.totalMonthly, 0)}) to ${cheapestComm.p.shortName} (${fmtUsd(cheapestComm.totalMonthly, 0)}) saves ${fmtUsd(savingsMo * 12, 0)}/year.`;

    const container = document.getElementById('calc-bars');
    container.innerHTML = '';
    for (const item of items) {
      const apiW = (item.apiMonthly / maxTotal) * 100;
      const sigW = (item.signalMonthly / maxTotal) * 100;
      const taxW = (item.wasteMonthly / maxTotal) * 100;
      const row = document.createElement('div');
      row.className = 'calc-row';
      row.innerHTML = `
        <div class="calc-meta">
          <div>
            <span class="calc-name">${item.p.shortName}</span>
            <span class="calc-sub">${item.p.avgPassPct}% pass · ${fmtInt(item.p.avgTokens)} tok/pg</span>
          </div>
          <div class="calc-nums">
            API ${fmtUsd(item.apiMonthly, 0)} + Signal ${fmtUsd(item.signalMonthly, 0)} + <span class="waste-hl">Tax ${fmtUsd(item.wasteMonthly, 0)}</span> = <strong>${fmtUsd(item.totalMonthly, 0)}/mo</strong>
          </div>
        </div>
        <div class="stack-track">
          <div class="seg-api" style="width:${apiW.toFixed(2)}%" title="Scrape API: ${fmtUsd(item.apiMonthly, 2)}"></div>
          <div class="seg-sig" style="width:${sigW.toFixed(2)}%" title="Useful Signal LLM: ${fmtUsd(item.signalMonthly, 2)}"></div>
          <div class="seg-tax" style="width:${taxW.toFixed(2)}%" title="Wasted Garbage Tax: ${fmtUsd(item.wasteMonthly, 2)}"></div>
        </div>
      `;
      container.appendChild(row);
    }
  }

  function renderMicroscope() {
    const quickWrap = document.getElementById('quick-urls');
    quickWrap.innerHTML = '';
    for (const q of QUICK_PICKS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `q-btn${q.id === selectedUrlId ? ' active' : ''}`;
      btn.textContent = q.label;
      btn.addEventListener('click', () => {
        selectedUrlId = q.id;
        document.getElementById('url-select').value = q.id;
        renderMicroscope();
      });
      quickWrap.appendChild(btn);
    }

    const u = DATA.urls.find((x) => x.id === selectedUrlId) || DATA.urls[0];
    const rows = DATA.providers.map((p) => ({ p, d: u.byProvider[p.key] }));
    const maxTok = Math.max(u.exactMainTokens, ...rows.map((r) => r.d?.avgTokens || 0), 1);
    const gtPct = Math.min(98, Math.max(2, (u.exactMainTokens / maxTok) * 100));

    const card = document.getElementById('micro-card');
    card.innerHTML = `
      <div class="micro-head">
        <div>
          <h3 class="micro-title">${u.title || u.id}</h3>
          <div class="micro-url"><a href="${u.url}" target="_blank" rel="noopener">${u.url} ↗</a></div>
        </div>
        <div class="gt-badge">1.0× Ground Truth: ${fmtInt(u.exactMainTokens)} tokens (o200k)</div>
      </div>
      <div class="micro-rows-wrap" id="micro-rows"></div>
      <div class="micro-axis-note">
        <span>Dashed teal vertical line = exact DOM-stripped main-body ground truth (${fmtInt(u.exactMainTokens)} tok). Bars extending past this line represent excess token bloat.</span>
        <span>Scale max: ${fmtInt(maxTok)} tokens</span>
      </div>
    `;

    const list = card.querySelector('#micro-rows');
    for (const { p, d } of rows) {
      const failed = d.passedRounds === 0;
      const pct = failed ? 2 : Math.max(2, (d.avgTokens / maxTok) * 100);
      const multiple = u.exactMainTokens > 0 ? (d.avgTokens / u.exactMainTokens).toFixed(2) : '0.00';
      const fillCls = failed
        ? 'failed'
        : (d.avgNoiseTaxPct > 55 ? 'bloated' : (d.avgNoiseTaxPct <= 30 ? 'clean' : ''));
      const statusBadge = failed
        ? `<span class="c-bad">FAIL (HTTP ${d.httpStatuses.join('/')})</span>`
        : `<span class="c-good">PASS (${d.passedRounds}/2)</span>`;
      const tblTxt = d.tableOk === null ? '' : (d.tableOk ? ' · Tables ✓' : ' · <span class="c-bad">Tables ✗</span>');

      const rowEl = document.createElement('div');
      rowEl.className = 'micro-row';
      rowEl.innerHTML = `
        <div>
          <div class="micro-prov">${p.shortName}</div>
          <div class="micro-status">${statusBadge}${tblTxt}</div>
        </div>
        <div class="micro-bar-box">
          <div class="gt-line" style="left:${gtPct.toFixed(2)}%" title="1.0× Ground Truth (${fmtInt(u.exactMainTokens)} tok)"></div>
          <div class="micro-bar-val ${fillCls}" style="width:${pct.toFixed(1)}%"></div>
        </div>
        <div class="micro-stat">
          <strong>${fmtInt(d.avgTokens)} tok</strong> (${multiple}×) · noise ${d.avgNoiseTaxPct}%
        </div>
      `;
      list.appendChild(rowEl);
    }
  }

  async function init() {
    const res = await fetch('./data/benchmark.json');
    DATA = await res.json();

    renderChart();
    renderPills();
    renderLeaderboard();
    renderCalculator();

    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeChart = btn.dataset.chart;
        hideTooltip();
        renderChart();
      });
    });

    const sel = document.getElementById('url-select');
    for (const u of DATA.urls) {
      const opt = document.createElement('option');
      opt.value = u.id;
      opt.textContent = `[${u.category}] ${u.id} — ${u.url.replace(/^https?:\/\//, '')}`;
      if (u.id === selectedUrlId) opt.selected = true;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', (e) => {
      selectedUrlId = e.target.value;
      renderMicroscope();
    });
    renderMicroscope();

    document.getElementById('toggle-diy').addEventListener('change', (e) => {
      showDiy = e.target.checked;
      renderLeaderboard();
    });

    document.querySelectorAll('#leader-table thead th').forEach((th) => {
      th.addEventListener('click', () => {
        const k = th.dataset.sort;
        if (sortKey === k) {
          sortDir = sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          sortKey = k;
          sortDir = (k === 'noiseTax' || k === 'p50' || k === 'apiCost' || k === 'llmCost' || k === 'totalCost' || k === 'avgTokens') ? 'asc' : 'desc';
        }
        renderLeaderboard();
      });
    });

    ['pages-range', 'llm-preset', 'tier-select'].forEach((id) => {
      document.getElementById(id).addEventListener('input', renderCalculator);
      document.getElementById(id).addEventListener('change', renderCalculator);
    });
  }

  init().catch((err) => {
    const tb = document.getElementById('leader-body');
    if (tb) tb.innerHTML = `<tr><td colspan="11" class="loading-cell c-bad">Failed to load benchmark dataset: ${err.message}</td></tr>`;
  });
})();
