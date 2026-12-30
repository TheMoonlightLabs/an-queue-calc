const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS
    }
  });
}

function computeMMC(rps, serviceMs, servers) {
  const mu = 1000 / serviceMs;
  const a = rps / mu;
  const rho = a / servers;

  if (rho >= 1) {
    return {
      servers,
      saturated: true,
      rho,
      erlangs: a,
      erlangC: 1,
      wqMs: null,
      wMs: null,
      wqP95Ms: null,
      wqP99Ms: null,
      estP95Ms: null,
      estP99Ms: null,
      lq: null,
      l: null
    };
  }

  let term = 1;
  let sum = 1;
  for (let k = 1; k < servers; k++) {
    term = (term * a) / k;
    sum += term;
  }
  const termC = (term * a) / servers;
  const tail = termC / (1 - rho);
  const erlangC = tail / (sum + tail);

  const rateDiff = servers * mu - rps;
  const wqSec = erlangC / rateDiff;
  const wqMs = wqSec * 1000;
  const wMs = wqMs + serviceMs;

  const waitQuantileMs = (q) => {
    if (1 - q >= erlangC || erlangC <= 0) return 0;
    return (-Math.log((1 - q) / erlangC) / rateDiff) * 1000;
  };

  const wqP95Ms = waitQuantileMs(0.95);
  const wqP99Ms = waitQuantileMs(0.99);
  const estP95Ms = serviceMs + wqP95Ms;
  const estP99Ms = serviceMs + wqP99Ms;
  const lq = rps * wqSec;
  const l = rps * (wMs / 1000);

  return {
    servers,
    saturated: false,
    rho,
    erlangs: a,
    erlangC,
    wqMs,
    wMs,
    wqP95Ms,
    wqP99Ms,
    estP95Ms,
    estP99Ms,
    lq,
    l
  };
}

function recommendServers(rps, serviceMs, sloMs, headroomPct) {
  const peakRps = rps * (1 + headroomPct / 100);
  const mu = 1000 / serviceMs;
  const minStable = Math.max(1, Math.floor(peakRps / mu) + 1);
  let recommended = minStable;
  const maxSearch = Math.min(minStable + 500, 2000);

  for (let c = minStable; c <= maxSearch; c++) {
    const res = computeMMC(peakRps, serviceMs, c);
    if (!res.saturated && res.estP95Ms <= sloMs) {
      recommended = c;
      break;
    }
    recommended = c;
  }
  return { peakRps, minStable, recommended };
}

const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Queue &amp; Capacity Calc</title>
<style>
  :root {
    --bg: #0b1020;
    --surface: #12192f;
    --surface-2: #18223f;
    --border: #26345c;
    --text: #e6edf7;
    --muted: #93a4c7;
    --accent: #38bdf8;
    --accent-2: #818cf8;
    --ok: #22c55e;
    --warn: #f59e0b;
    --bad: #ef4444;
  }
  [data-theme="light"] {
    --bg: #f4f7fb;
    --surface: #ffffff;
    --surface-2: #eef3fa;
    --border: #d5dfee;
    --text: #0f172a;
    --muted: #475569;
    --accent: #0284c7;
    --accent-2: #4f46e5;
    --ok: #16a34a;
    --warn: #d97706;
    --bad: #dc2626;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    max-width: 100%;
    overflow-x: hidden;
    background: var(--bg);
    color: var(--text);
    font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    line-height: 1.45;
  }
  .wrap {
    max-width: 980px;
    margin: 0 auto;
    padding: 16px;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
    flex-wrap: wrap;
  }
  h1 { font-size: 1.35rem; margin: 0; letter-spacing: -0.02em; }
  .sub { color: var(--muted); font-size: 0.9rem; margin: 4px 0 0; }
  .btn {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 0.85rem;
    cursor: pointer;
    font-weight: 600;
  }
  .btn:hover { border-color: var(--accent); }
  .btn-primary {
    background: var(--accent);
    color: #06131f;
    border-color: var(--accent);
  }
  .presets {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 16px;
  }
  @media (min-width: 780px) {
    .grid { grid-template-columns: 330px 1fr; }
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 16px;
    min-width: 0;
  }
  .field { margin-bottom: 12px; }
  .field label {
    display: flex;
    justify-content: space-between;
    font-size: 0.82rem;
    color: var(--muted);
    margin-bottom: 4px;
  }
  .field input {
    width: 100%;
    padding: 9px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface-2);
    color: var(--text);
    font-size: 0.95rem;
  }
  .status-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 14px;
  }
  .badge {
    display: inline-block;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 0.78rem;
    font-weight: 700;
    text-transform: uppercase;
  }
  .badge.ok { background: rgba(34,197,94,0.16); color: var(--ok); }
  .badge.warn { background: rgba(245,158,11,0.16); color: var(--warn); }
  .badge.bad { background: rgba(239,68,68,0.16); color: var(--bad); }
  .kpis {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 16px;
  }
  @media (min-width: 540px) {
    .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  .kpi {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px;
    min-width: 0;
  }
  .kpi .k { font-size: 0.75rem; color: var(--muted); }
  .kpi .v { font-size: 1.15rem; font-weight: 700; margin-top: 2px; word-break: break-word; }
  .rec {
    background: var(--surface-2);
    border-left: 3px solid var(--accent);
    padding: 10px 12px;
    border-radius: 8px;
    font-size: 0.88rem;
    margin-bottom: 16px;
  }
  .table-wrap { width: 100%; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 0.83rem; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--border); white-space: nowrap; }
  th { color: var(--muted); font-weight: 600; }
  tr.active { background: rgba(56,189,248,0.12); }
  .err { color: var(--bad); font-size: 0.85rem; margin-top: 8px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Queue &amp; Capacity Calc</h1>
      <p class="sub">M/M/c Erlang C queuing, Little's Law concurrency &amp; SLO fleet sizing.</p>
    </div>
    <button class="btn" id="themeBtn" type="button">Toggle Theme</button>
  </header>

  <div class="presets">
    <button class="btn" type="button" data-preset="api">API Gateway (400 RPS)</button>
    <button class="btn" type="button" data-preset="llm">LLM Workers (18 RPS)</button>
    <button class="btn" type="button" data-preset="db">DB Pool (1200 RPS)</button>
  </div>

  <div class="grid">
    <form class="card" id="calcForm">
      <div class="field">
        <label for="rps"><span>Arrival Rate (RPS, &lambda;)</span></label>
        <input id="rps" name="rps" type="number" step="any" min="0.1" value="400" required>
      </div>
      <div class="field">
        <label for="serviceMs"><span>Mean Service Time (ms)</span></label>
        <input id="serviceMs" name="serviceMs" type="number" step="any" min="0.1" value="35" required>
      </div>
      <div class="field">
        <label for="servers"><span>Concurrent Workers (c)</span></label>
        <input id="servers" name="servers" type="number" step="1" min="1" max="2000" value="18" required>
      </div>
      <div class="field">
        <label for="sloMs"><span>Target p95 Latency SLO (ms)</span></label>
        <input id="sloMs" name="sloMs" type="number" step="any" min="1" value="80" required>
      </div>
      <div class="field">
        <label for="headroomPct"><span>Peak Burst Headroom (%)</span></label>
        <input id="headroomPct" name="headroomPct" type="number" step="1" min="0" max="300" value="30" required>
      </div>
      <button class="btn btn-primary" type="submit" style="width:100%">Calculate Capacity</button>
      <div class="err" id="errBox"></div>
    </form>

    <div class="card">
      <div class="status-bar">
        <strong>Model Output</strong>
        <span class="badge ok" id="statusBadge">Ready</span>
      </div>

      <div class="kpis">
        <div class="kpi"><div class="k">Utilization (&rho;)</div><div class="v" id="kRho">-</div></div>
        <div class="kpi"><div class="k">Queue Prob (Erlang C)</div><div class="v" id="kEc">-</div></div>
        <div class="kpi"><div class="k">Mean Wait (Wq)</div><div class="v" id="kWq">-</div></div>
        <div class="kpi"><div class="k">Est. p95 Total</div><div class="v" id="kP95">-</div></div>
        <div class="kpi"><div class="k">Est. p99 Total</div><div class="v" id="kP99">-</div></div>
        <div class="kpi"><div class="k">In-Flight (Little's L)</div><div class="v" id="kL">-</div></div>
      </div>

      <div class="rec" id="recBox">Run calculation to see fleet sizing recommendations.</div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Workers (c)</th>
              <th>Util (&rho;)</th>
              <th>P(Queue)</th>
              <th>Mean Wq</th>
              <th>Est. p95</th>
            </tr>
          </thead>
          <tbody id="curveBody"></tbody>
        </table>
      </div>
    </div>
  </div>
</div>

<script>
  const PRESETS = {
    api: { rps: 400, serviceMs: 35, servers: 18, sloMs: 80, headroomPct: 30 },
    llm: { rps: 18, serviceMs: 850, servers: 20, sloMs: 1400, headroomPct: 40 },
    db:  { rps: 1200, serviceMs: 12, servers: 20, sloMs: 30, headroomPct: 25 }
  };

  const $ = (id) => document.getElementById(id);
  const fmtMs = (v) => v == null ? '∞' : (v < 10 ? v.toFixed(2) : v.toFixed(1)) + ' ms';
  const fmtPct = (v) => (v * 100).toFixed(1) + '%';

  $('themeBtn').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', cur === 'light' ? 'dark' : 'light');
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = PRESETS[btn.getAttribute('data-preset')];
      $('rps').value = p.rps;
      $('serviceMs').value = p.serviceMs;
      $('servers').value = p.servers;
      $('sloMs').value = p.sloMs;
      $('headroomPct').value = p.headroomPct;
      runCalc();
    });
  });

  async function runCalc() {
    $('errBox').textContent = '';
    const payload = {
      rps: Number($('rps').value),
      serviceMs: Number($('serviceMs').value),
      servers: Number($('servers').value),
      sloMs: Number($('sloMs').value),
      headroomPct: Number($('headroomPct').value)
    };
    try {
      const res = await fetch('/api/calc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        $('errBox').textContent = data.error || 'Calculation failed';
        return;
      }
      render(data);
    } catch (e) {
      $('errBox').textContent = 'Network error: ' + e.message;
    }
  }

  function render(data) {
    const cur = data.current;
    const badge = $('statusBadge');
    if (cur.saturated) {
      badge.textContent = 'Saturated (ρ ≥ 100%)';
      badge.className = 'badge bad';
    } else if (cur.estP95Ms > data.input.sloMs) {
      badge.textContent = 'SLO Breach';
      badge.className = 'badge warn';
    } else {
      badge.textContent = 'Healthy';
      badge.className = 'badge ok';
    }

    $('kRho').textContent = fmtPct(cur.rho);
    $('kEc').textContent = cur.saturated ? '100%' : fmtPct(cur.erlangC);
    $('kWq').textContent = fmtMs(cur.wqMs);
    $('kP95').textContent = fmtMs(cur.estP95Ms);
    $('kP99').textContent = fmtMs(cur.estP99Ms);
    $('kL').textContent = cur.l == null ? '∞' : cur.l.toFixed(1) + ' req';

    const rec = data.recommendation;
    $('recBox').textContent =
      'For +' + data.input.headroomPct + '% peak burst (' + rec.peakRps.toFixed(1) + ' RPS) at ' +
      data.input.sloMs + ' ms p95 SLO: minimum stable workers = ' + rec.minStable +
      ', recommended fleet = ' + rec.recommended + ' workers.';

    const tbody = $('curveBody');
    tbody.innerHTML = '';
    data.curve.forEach((row) => {
      const tr = document.createElement('tr');
      if (row.servers === data.input.servers) tr.className = 'active';
      tr.innerHTML =
        '<td>' + row.servers + '</td>' +
        '<td>' + fmtPct(row.rho) + '</td>' +
        '<td>' + (row.saturated ? '100%' : fmtPct(row.erlangC)) + '</td>' +
        '<td>' + fmtMs(row.wqMs) + '</td>' +
        '<td>' + fmtMs(row.estP95Ms) + '</td>';
      tbody.appendChild(tr);
    });
  }

  $('calcForm').addEventListener('submit', (e) => {
    e.preventDefault();
    runCalc();
  });

  runCalc();
</script>
</body>
</html>`;

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return jsonResponse({ ok: true });
    }

    if (request.method === 'GET' && url.pathname === '/') {
      return new Response(HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          ...SECURITY_HEADERS
        }
      });
    }

    if (request.method === 'POST' && url.pathname === '/api/calc') {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
      }

      const rps = Number(body.rps);
      const serviceMs = Number(body.serviceMs);
      const servers = Math.floor(Number(body.servers));
      const sloMs = Number(body.sloMs);
      const headroomPct = Number(body.headroomPct ?? 0);

      if (!Number.isFinite(rps) || rps <= 0 || rps > 1e7) {
        return jsonResponse({ error: 'rps must be > 0 and <= 10,000,000' }, 400);
      }
      if (!Number.isFinite(serviceMs) || serviceMs <= 0 || serviceMs > 600000) {
        return jsonResponse({ error: 'serviceMs must be > 0 and <= 600,000' }, 400);
      }
      if (!Number.isInteger(servers) || servers < 1 || servers > 2000) {
        return jsonResponse({ error: 'servers must be an integer between 1 and 2000' }, 400);
      }
      if (!Number.isFinite(sloMs) || sloMs <= 0) {
        return jsonResponse({ error: 'sloMs must be > 0' }, 400);
      }
      if (!Number.isFinite(headroomPct) || headroomPct < 0 || headroomPct > 300) {
        return jsonResponse({ error: 'headroomPct must be between 0 and 300' }, 400);
      }

      const current = computeMMC(rps, serviceMs, servers);
      const recommendation = recommendServers(rps, serviceMs, sloMs, headroomPct);

      const base = Math.max(1, Math.min(servers, recommendation.minStable) - 1);
      const curveSet = new Set();
      for (let i = 0; i < 6; i++) curveSet.add(base + i);
      curveSet.add(servers);
      curveSet.add(recommendation.recommended);
      const curve = Array.from(curveSet)
        .filter((c) => c >= 1 && c <= 2000)
        .sort((a, b) => a - b)
        .slice(0, 8)
        .map((c) => computeMMC(rps, serviceMs, c));

      return jsonResponse({
        input: { rps, serviceMs, servers, sloMs, headroomPct },
        current,
        recommendation,
        curve
      });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
};