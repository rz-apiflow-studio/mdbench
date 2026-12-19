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

  let DATA = null;
  let activeCategory = 'all';
  let showDiy = true;
  let sortKey = 'passRate';
  let sortDir = 'desc';
  let selectedUrlId = 'doc_supabase_db';

  const fmtInt = (n) => Math.round(n || 0).toLocaleString('en-US');
  const fmtUsd = (n, d = 2) => `$${Number(n || 0).toFixed(d)}`;

  function avg(arr) {
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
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
      btn.className = `pill${c.id === activeCategory ? ' active' : ''}`;
      btn.textContent = `${c.label} (${c.count})`;
      btn.addEventListener('click', () => {
        activeCategory = c.id;
        renderPills();
        renderLeaderboard();
      });
      el.appendChild(btn);
    }
  }

  function clsByThreshold(val, good, bad, lowerIsBetter = false) {
    if (val === null || val === undefined) return '';
    if (lowerIsBetter) {
      if (val <= good) return 'c-good';
      if (val >= bad) return 'c-bad';
      return 'c-mid';
    }
    if (val >= good) return 'c-good';
    if (val <= bad) return 'c-bad';
    return 'c-mid';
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
      const base = th.textContent.replace(/ [↑↓]$/, '');
      if (k === sortKey) {
        th.classList.add('sorted');
        th.textContent = `${base} ${sortDir === 'asc' ? '↑' : '↓'}`;
      } else {
        th.classList.remove('sorted');
        th.textContent = base;
      }
    });

    const tbody = document.getElementById('leader-body');
    tbody.innerHTML = '';
    for (const r of rows) {
      const tr = document.createElement('tr');
      if (r.tier === 'diy') tr.className = 'diy-row';

      const badgeCls = r.tier === 'diy'
        ? 'badge diy'
        : (r.key === 'zenrows_md' ? 'badge warn' : 'badge crown');

      const jitterTxt = activeCategory === 'all' ? ` <span style="color:var(--dim);font-size:11px">±${r.noiseDeltaPp}</span>` : '';

      tr.innerHTML = `
        <td>
          <div class="prov-name">
            <a href="${r.url}" target="_blank" rel="noopener sponsored">${r.shortName}</a>
          </div>
          <div class="prov-sub"><span class="${badgeCls}">${r.badge}</span></div>
        </td>
        <td class="${clsByThreshold(r.passRate, 95, 80)}">${r.passRate.toFixed(1)}%</td>
        <td>${r.recall.toFixed(1)}%</td>
        <td>${r.avgTokens ? fmtInt(r.avgTokens) : '—'}</td>
        <td class="${clsByThreshold(r.noiseTax, 32, 55, true)}">${r.avgTokens ? r.noiseTax.toFixed(1) + '%' : '—'}${jitterTxt}</td>
        <td class="${clsByThreshold(r.tablePct, 83, 55)}">${r.tablePct === null ? 'N/A' : r.tablePct.toFixed(1) + '%'}</td>
        <td class="${clsByThreshold(r.codePct, 85, 50)}">${r.codePct === null ? 'N/A' : r.codePct.toFixed(1) + '%'}</td>
        <td>${fmtInt(r.p50)}</td>
        <td>${fmtUsd(r.apiCost, 2)}</td>
        <td>${fmtUsd(r.llmCost, 2)}</td>
        <td class="c-total">${fmtUsd(r.totalCost, 2)}</td>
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
      const totalMonthly = apiMonthly + llmMonthly;
      return { p, apiMonthly, llmMonthly, totalMonthly };
    }).sort((a, b) => a.totalMonthly - b.totalMonthly);

    const maxTotal = Math.max(...items.map((x) => x.totalMonthly), 1);
    const commItems = items.filter((x) => x.p.tier === 'commercial');
    const cheapestComm = commItems[0];
    const priciestComm = commItems[commItems.length - 1];
    const savingsMo = Math.max(0, priciestComm.totalMonthly - cheapestComm.totalMonthly);

    document.getElementById('savings-monthly').textContent = `${fmtUsd(savingsMo, 0)} / mo`;
    document.getElementById('savings-desc').textContent =
      `Switching ${fmtInt(pages)} pages/mo from ${priciestComm.p.shortName} (${fmtUsd(priciestComm.totalMonthly, 0)}) to ${cheapestComm.p.shortName} (${fmtUsd(cheapestComm.totalMonthly, 0)}) saves ${fmtUsd(savingsMo * 12, 0)}/year.`;

    const container = document.getElementById('calc-bars');
    container.innerHTML = '';
    for (const item of items) {
      const apiW = (item.apiMonthly / maxTotal) * 100;
      const llmW = (item.llmMonthly / maxTotal) * 100;
      const highNoise = item.p.avgNoiseTaxPct > 50;
      const row = document.createElement('div');
      row.className = 'bar-row';
      row.innerHTML = `
        <div class="bar-meta">
          <span class="bar-name">${item.p.shortName} <span style="color:var(--dim);font-weight:400;font-family:var(--mono);font-size:11px">(${item.p.avgPassPct}% pass · ${fmtInt(item.p.avgTokens)} tok/pg)</span></span>
          <span class="bar-nums">API ${fmtUsd(item.apiMonthly, 0)} + LLM ${fmtUsd(item.llmMonthly, 0)} = <strong>${fmtUsd(item.totalMonthly, 0)}/mo</strong></span>
        </div>
        <div class="bar-track">
          <div class="bar-api" style="width:${apiW.toFixed(2)}%"></div>
          <div class="bar-llm${highNoise ? ' high' : ''}" style="width:${llmW.toFixed(2)}%"></div>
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
      btn.className = `pill${q.id === selectedUrlId ? ' active' : ''}`;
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

    const card = document.getElementById('micro-card');
    card.innerHTML = `
      <div class="micro-header">
        <div>
          <div style="font-weight:700;font-size:15px;margin-bottom:4px;">${u.title || u.id}</div>
          <div class="micro-url"><a href="${u.url}" target="_blank" rel="noopener">${u.url}</a></div>
        </div>
        <div class="micro-ref">Clean Main Ground Truth: ${fmtInt(u.exactMainTokens)} tokens (o200k)</div>
      </div>
      <div id="micro-rows"></div>
    `;

    const list = card.querySelector('#micro-rows');
    for (const { p, d } of rows) {
      const failed = d.passedRounds === 0;
      const pct = failed ? 4 : Math.max(3, (d.avgTokens / maxTok) * 100);
      const multiple = u.exactMainTokens > 0 ? (d.avgTokens / u.exactMainTokens).toFixed(2) : '0.00';
      const fillCls = failed
        ? 'failed'
        : (d.avgNoiseTaxPct > 55 ? 'bloated' : (d.avgNoiseTaxPct <= 30 ? 'clean' : ''));
      const statusBadge = failed
        ? `<span style="color:var(--rose);font-weight:700">FAIL (HTTP ${d.httpStatuses.join('/')})</span>`
        : `<span style="color:var(--green)">PASS (${d.passedRounds}/2)</span>`;
      const tblTxt = d.tableOk === null ? '' : (d.tableOk ? ' · Tbl ✓' : ' · <span style="color:var(--rose)">Tbl ✗</span>');

      const rowEl = document.createElement('div');
      rowEl.className = 'micro-row';
      rowEl.innerHTML = `
        <div>
          <div style="font-weight:600;color:var(--text)">${p.shortName}</div>
          <div style="font-family:var(--mono);font-size:11px">${statusBadge}${tblTxt}</div>
        </div>
        <div class="micro-bar-wrap">
          <div class="micro-bar-fill ${fillCls}" style="width:${pct.toFixed(1)}%"></div>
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

    renderPills();
    renderLeaderboard();
    renderCalculator();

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
    if (tb) tb.innerHTML = `<tr><td colspan="11" style="text-align:center;color:var(--rose)">Failed to load benchmark dataset: ${err.message}</td></tr>`;
  });
})();
