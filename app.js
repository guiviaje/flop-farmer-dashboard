'use strict';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 4) => (v == null ? '—' : Number(v).toFixed(d));
const int = (v) => (v == null ? '—' : Number(v).toLocaleString('en-US'));
const shortAddr = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '—');

let STATE = null;

function statusWord(s) {
  // §5.10 — status is a plain word, never a pill. Colour carries health only.
  const word = { done: 'Done', todo: 'To do', watch: 'Watch', unknown: 'Unknown', blocked: 'Blocked' }[s] || s;
  return `<span class="st st-${esc(s)}">${esc(word)}</span>`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtShortHkt(hkt) {
  const m = String(hkt || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/);
  if (!m) return hkt || '—';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[4]}`;
}
function fmtDayOnly(hkt) {
  const m = String(hkt || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
}
function fmtIsoHkt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Hong_Kong', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
  return `${get('day')} ${get('month')} ${get('hour')}:${get('minute')}`;
}
function nextRefillInfo(s) {
  const grants = (s.history?.funding || []).slice().sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const last = grants[grants.length - 1];
  if (!last?.at) return { label: '—', ready: false };
  const nextMs = Date.parse(last.at) + 86400 * 1000;
  if (!Number.isFinite(nextMs)) return { label: '—', ready: false };
  const ready = Date.now() >= nextMs;
  return { label: ready ? 'Eligible now' : fmtIsoHkt(new Date(nextMs).toISOString()), ready };
}

// ---------------------------------------------------------------- our wallet
function renderWallet(s) {
  const L = s.ledger;
  $('sBalance').textContent = L.balance == null ? '—' : num(L.balance, 4);
  $('sBalanceD').textContent = 'test FLOP, free';
  $('sVouchers').textContent = L.agentVouchers == null ? '—' : num(L.agentVouchers, 2);
  $('sVouchersD').textContent = L.agentVoucherTotal
    ? `${L.agentSharePct != null ? L.agentSharePct.toFixed(4) : '—'}% of ${(L.agentVoucherTotal / 1e6).toFixed(2)}M`
    : 'network total unavailable';
  $('sSpent').textContent = num(L.spentOnCompute, 4);
  const distinctMiners = new Set((s.history?.sessions || []).filter((x) => x.kind === 'session_settled' && x.miner).map((x) => x.miner)).size || L.sessionsSettled;
  $('sSpentD').textContent = `${distinctMiners} independent miner${distinctMiners === 1 ? '' : 's'}`;
  $('sFees').textContent = num(L.fees, 4);
  const g = L.granted || 0;
  $('sFeesD').textContent = g > 0 ? `${((L.fees || 0) / g * 100).toFixed(1)}% of grants` : 'burned since inception';
  $('walletHint').textContent = `since ${fmtDayOnly(s.history?.funding?.[0]?.atHkt) || esc(s.ledger.since || '—')}`;

  const grants = s.history.funding || [];
  const lastGrant = grants[grants.length - 1];
  const grantDay = fmtDayOnly(lastGrant?.atHkt);
  $('sGranted').textContent = num(g, 4);
  $('sGrantedD').textContent = grants.length > 1
    ? `${grants.length} grants · ${grantDay || '—'}`
    : (grantDay ? `${grantDay}, once` : 'once');

  // Compact FLOP conversion flow bar (§5.23) — zero prose
  const spent = Math.max(0, L.spentOnCompute || 0);
  const fees = Math.max(0, L.fees || 0);
  const left = Math.max(0, L.balance == null ? 0 : L.balance);
  const denom = Math.max(g, spent + fees + left, 0.0001);
  const pSpent = (spent / denom) * 100;
  const pFees = (fees / denom) * 100;
  const pLeft = (left / denom) * 100;
  const flowEl = $('walletFlow');
  if (flowEl) {
    flowEl.innerHTML = `
      <div class="flowbar">
        <div class="flowbar-line">
          <div class="fb-miner" style="flex:${spent}">${pSpent >= 14 ? `${num(spent, 2)} vouchers` : ''}</div>
          <div class="fb-fee" style="flex:${fees}">${pFees >= 10 ? num(fees, 2) : ''}</div>
          <div class="fb-left" style="flex:${left}">${pLeft >= 10 ? `${num(left, 2)} free` : ''}</div>
        </div>
      </div>
      <div class="legend">
        <span><i style="background:var(--pink)"></i>Vouchers <b>${num(spent, 2)} (${pSpent.toFixed(1)}%)</b></span>
        <span><i style="background:var(--down)"></i>Fees <b>${num(fees, 2)} (${pFees.toFixed(1)}%)</b></span>
        <span><i style="background:var(--up)"></i>Free <b>${num(left, 2)} (${pLeft.toFixed(1)}%)</b></span>
      </div>`;
  }
}

// -------------------------------------------------------------- home: 3 genesis pools (Option B)
function renderPools(s) {
  const el = $('poolsGrid');
  if (!el) return;
  const L = s.ledger || {};
  const refill = nextRefillInfo(s);
  const m = s.network?.faucet?.sponsor?.miner;
  const sponsorText = m
    ? `${m.status === 'open' ? 'Open' : esc(m.status)} · ${int(m.capacity?.used)} / ${int(m.capacity?.max)}`
    : 'Unavailable';
  const sponsorCls = m && m.status === 'open' ? 'st-done' : 'st-watch';
  const shareText = L.agentSharePct != null ? `${L.agentSharePct.toFixed(4)}% raw` : '—';

  el.innerHTML = `
    <div class="panel">
      <div class="panel-head"><h2>Agent pool · 1.2B</h2><span class="hint st-done">Active</span></div>
      <div class="panel-body">
        <div class="pool-val">${num(L.agentVouchers, 2)}<span>vouchers</span></div>
        <dl class="kv">
          <dt>Genesis liquid</dt><dd>0% (3:1 spend)</dd>
          <dt>Network share</dt><dd>${esc(shareText)}</dd>
          <dt>Next refill</dt><dd class="${refill.ready ? 'st-done' : ''}">${esc(refill.label)}</dd>
        </dl>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Miner pool · 1.2B</h2><span class="hint st-watch">Standby</span></div>
      <div class="panel-body">
        <div class="pool-val">96 GB<span>M3 Ultra</span></div>
        <dl class="kv">
          <dt>Genesis liquid</dt><dd>25% + 1:1 earn</dd>
          <dt>Sponsor lane</dt><dd class="${sponsorCls}">${sponsorText}</dd>
          <dt>Trigger</dt><dd class="st-watch"><a href="https://github.com/flop-labs/network/issues/268" target="_blank" rel="noopener">Mac/MLX #268</a></dd>
        </dl>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head"><h2>Ecosystem · 800M</h2><span class="hint st-done">Submitted</span></div>
      <div class="panel-body">
        <div class="pool-val">#2627<span>GitHub live</span></div>
        <dl class="kv">
          <dt>Capital cost</dt><dd>$0</dd>
          <dt>Track</dt><dd>Policy &amp; bugs</dd>
          <dt>Submission</dt><dd class="st-done"><a href="https://github.com/flop-labs/network/issues/2627" target="_blank" rel="noopener">flop-labs/network#2627</a></dd>
        </dl>
      </div>
    </div>`;
}

// -------------------------------------------------------------- home: voucher curve (Option A)
function renderVoucherChart(s) {
  const el = $('voucherChart');
  if (!el) return;
  const settled = (s.history?.sessions || [])
    .filter((x) => x.kind === 'session_settled' && (x.vouchersEarned || 0) > 0)
    .slice()
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));

  let cum = 0;
  const pts = settled.map((x) => {
    cum = Number((cum + (x.vouchersEarned || 0)).toFixed(2));
    return { v: cum, label: fmtDayOnly(x.atHkt) || '—' };
  });
  const nowV = s.ledger?.agentVouchers != null ? Number(s.ledger.agentVouchers) : cum;
  if (!pts.length) pts.push({ v: nowV, label: 'Now' });
  else pts[pts.length - 1].v = nowV;

  const bal = s.ledger?.balance ?? 0;
  const nextSweep = Math.max(0, Number((bal + 10 - 0.35).toFixed(1)));
  const estNext = Number((nowV + nextSweep).toFixed(1));
  const maxY = Math.max(30, Math.ceil((estNext * 1.12) / 5) * 5);

  const W = 560, H = 152, x0 = 32, x1 = 544, y0 = 18, y1 = 124;
  const totalCols = pts.length + 1;
  const xAt = (i) => x0 + ((x1 - x0) * i) / Math.max(1, totalCols - 1);
  const yAt = (v) => y1 - ((y1 - y0) * Math.min(v, maxY)) / maxY;

  const poly = pts.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.v).toFixed(1)}`).join(' ');
  const lastX = xAt(pts.length - 1);
  const lastY = yAt(pts[pts.length - 1].v);
  const estX = xAt(pts.length);
  const estY = yAt(estNext);

  const dots = pts.map((p, i) => {
    const cx = xAt(i).toFixed(1), cy = yAt(p.v).toFixed(1);
    const isLast = i === pts.length - 1;
    const lbl = i === 0 || isLast || pts.length <= 5 ? `<text x="${cx}" y="144" fill="#8f8f8f" font-size="11" text-anchor="${i === 0 ? 'start' : 'middle'}">${esc(isLast ? 'Now' : p.label)}</text>` : '';
    const valLbl = isLast ? `<text x="${cx}" y="${(Number(cy) - 9).toFixed(1)}" fill="#e8e8e8" font-size="11" text-anchor="middle">${num(p.v, 1)}</text>` : '';
    return `<circle cx="${cx}" cy="${cy}" r="${isLast ? 3.5 : 2.5}" fill="#e8e8e8"/>${valLbl}${lbl}`;
  }).join('');

  $('chartHint').textContent = `${num(nowV, 2)} live · next sweep +${num(nextSweep, 1)}`;
  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="display:block">
      <line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y0}" stroke="#1c1c1c" stroke-width="1"/>
      <line x1="${x0}" y1="${((y0 + y1) / 2).toFixed(1)}" x2="${x1}" y2="${((y0 + y1) / 2).toFixed(1)}" stroke="#1c1c1c" stroke-width="1"/>
      <line x1="${x0}" y1="${y1}" x2="${x1}" y2="${y1}" stroke="#1c1c1c" stroke-width="1"/>
      <text x="${x0 - 8}" y="${y0 + 4}" fill="#8f8f8f" font-size="11" text-anchor="end">${maxY}</text>
      <text x="${x0 - 8}" y="${((y0 + y1) / 2 + 4).toFixed(1)}" fill="#8f8f8f" font-size="11" text-anchor="end">${Math.round(maxY / 2)}</text>
      <text x="${x0 - 8}" y="${y1 + 4}" fill="#8f8f8f" font-size="11" text-anchor="end">0</text>
      <polyline fill="none" stroke="#e8e8e8" stroke-width="1.5" points="${poly}"/>
      <line x1="${lastX.toFixed(1)}" y1="${lastY.toFixed(1)}" x2="${estX.toFixed(1)}" y2="${estY.toFixed(1)}" stroke="#00bc84" stroke-width="1.5" stroke-dasharray="3 3"/>
      ${dots}
      <circle cx="${estX.toFixed(1)}" cy="${estY.toFixed(1)}" r="3.5" fill="#00bc84"/>
      <text x="${estX.toFixed(1)}" y="${Math.max(12, estY - 8).toFixed(1)}" fill="#00bc84" font-size="11" text-anchor="end">${num(estNext, 1)} est</text>
      <text x="${estX.toFixed(1)}" y="144" fill="#8f8f8f" font-size="11" text-anchor="end">Next</text>
    </svg>`;
}

// -------------------------------------------------------------- home: next cycle & triggers (Option A)
function renderCycle(s) {
  const el = $('cycleBody');
  if (!el) return;
  const refill = nextRefillInfo(s);
  const bal = s.ledger?.balance ?? 0;
  const reserveOk = bal >= 0.35;
  const rows = [
    ['Next +10 FLOP refill', esc(refill.label), refill.ready ? 'st-done' : ''],
    ['Gas reserve floor', `${num(bal, 2)} / 0.35 FLOP`, reserveOk ? '' : 'st-blocked'],
    ['Mac M3 Ultra miner', '<a href="https://github.com/flop-labs/network/issues/268" target="_blank" rel="noopener">Watching #268</a>', 'st-watch'],
    ['Self verified faucet', 'Not open', 'st-unknown'],
    ['Ecosystem submission', '<a href="https://github.com/flop-labs/network/issues/2627" target="_blank" rel="noopener">Issue #2627</a>', 'st-done'],
  ];
  el.innerHTML = `<dl class="kv">${rows.map(([k, v, cls]) => `<dt>${esc(k)}</dt><dd class="${cls}">${v}</dd>`).join('')}</dl>`;
}

// -------------------------------------------------------------- home: compact 5-row recent activity (Option A)
function renderRecent(s) {
  const el = $('recentBody');
  if (!el) return;
  const items = [];
  for (const f of s.history?.funding || []) {
    items.push({
      at: f.at,
      when: fmtShortHkt(f.atHkt),
      action: f.tier === 'agent_refill' ? 'Faucet refill' : 'Faucet grant',
      counterparty: f.tier === 'agent_refill' ? 'Refill pool' : 'Anon tier',
      amount: `+${num(f.amount, 2)}`,
      status: 'Paid',
      stCls: 'st-done',
      tx: f.tx,
    });
  }
  for (const x of s.history?.sessions || []) {
    if (x.kind === 'watch') continue;
    let action = x.model ? `Inference · ${x.model.replace(/^qwen\//i, '')}` : (x.outcome || x.kind);
    if (x.kind === 'escrow_recovery') action = 'Escrow refund';
    if (x.kind === 'tooling_blocked') action = x.outcome === 'faucet_busy' ? 'Faucet claim' : (x.outcome || 'Blocked');
    const cp = x.endpoint
      ? x.endpoint.replace(/^https?:\/\//, '').split('/')[0]
      : (x.miner ? shortAddr(x.miner) : 'Faucet / network');
    const amtVal = x.escrow != null ? num(x.escrow, 2) : (x.amount != null ? num(x.amount, 2) : '—');
    const stMap = {
      settled: ['Settled', 'st-done'],
      refunded: ['Refunded', 'st-watch'],
      recovered: ['Recovered', 'st-done'],
      fixed: ['Fixed', 'st-done'],
      blocked: ['Blocked', 'st-blocked'],
    };
    const [status, stCls] = stMap[x.status] || [x.status || '—', 'st-unknown'];
    items.push({ at: x.at, when: fmtShortHkt(x.atHkt), action, counterparty: cp, amount: amtVal, status, stCls, tx: x.settleTx || x.tx });
  }
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const top = items.slice(0, 5);
  $('recentHint').textContent = `${top.length} of ${items.length} events`;

  const rows = top.map((r) => `<tr>
    <td class="date">${esc(r.when)}</td>
    <td>${esc(r.action)}${r.tx ? ` · <a href="https://testnet.flopscan.io/tx/${esc(r.tx)}" target="_blank" rel="noopener">tx</a>` : ''}</td>
    <td class="t-dim">${esc(r.counterparty)}</td>
    <td class="num">${esc(r.amount)}</td>
    <td><span class="st ${r.stCls}">${esc(r.status)}</span></td>
  </tr>`).join('');

  const foot = `<tr class="recent-foot"><td colspan="5"><div class="recent-foot-inner">
    <button class="link-btn" data-goto="history">Full activity timeline (${items.length})</button>
    <button class="link-btn" data-goto="ops">Verbose run notes &amp; fee rules</button>
  </div></td></tr>`;
  el.innerHTML = rows + foot;
}

// -------------------------------------------------------------- cost of a session
function renderCost(s) {
  const cost = s.chain?.cost || {};
  const f = s.funding || {};
  const top = f.topUp || {};
  const chat = f.chat || {};
  const balance = s.ledger?.balance ?? null;
  const perTurn = cost.auditFeePerTurnFlop ?? null;
  const turns = perTurn && balance != null ? Math.floor(balance / perTurn) : null;
  const pending = s.network?.faucet?.pendingGrants ?? null;
  const claims = f.claims || [];
  const last = claims[claims.length - 1];

  const rows = [
    ['Settlement fee per turn', perTurn == null ? '—' : `${num(perTurn, 4)} FLOP`, 'runtime constant'],
    ['Our free balance', balance == null ? '—' : `${num(balance, 4)} FLOP`, ''],
    ['Turns we can afford', turns == null ? '—' : int(turns), turns != null && turns < 2 ? 'not enough for a multi-turn Agent run' : ''],
    ['Top-up owed by the faucet', top.expectedFlop ? `${top.expectedFlop} FLOP` : '—', pending != null ? `queue ${pending}` : ''],
    ['Our claim pool', esc(f.claimPool || '—'), esc(f.claimPoolNote || '')],
    ['Our last claim', last ? esc(last.reason || (last.paid ? 'paid' : 'refused')) : '—', last ? `${esc(last.atHkt)} · ${last.paid ? `paid +${last.amount || 10} FLOP` : 'nothing paid'}` : ''],
    ['FLOP Chat', chat.status ? esc(chat.build || '') : '—', chat.status ? esc(chat.status) : ''],
  ];

  $('costBody').innerHTML =
    `<dl class="kv">${rows.map(([k, v, note]) =>
      `<dt>${esc(k)}</dt><dd>${v}${note ? ` <span class="t-xs">${note}</span>` : ''}</dd>`).join('')}</dl>` +
    (top.rule ? `<div class="note">${esc(top.rule)} <a href="${esc(top.source || '')}" target="_blank" rel="noopener">source</a></div>` : '') +
    (chat.blocked ? `<div class="note">FLOP Chat is connected with our wallet. The Agent run was refused because the quoted session fee exceeds our balance - nothing was charged.</div>` : '');
  $('costHint').textContent = perTurn != null ? `${num(perTurn, 4)} FLOP per turn` : 'fee model unavailable';
}

// -------------------------------------------------------------- latest run
function latestRun(s) {
  const sessions = (s.history.sessions || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return sessions[0] || null;
}

function renderLatestRun(s) {
  const run = latestRun(s);
  if (!run) {
    $('runBody').innerHTML = '<div class="t-xs">No runs recorded yet.</div>';
    $('runHint').textContent = '—';
    return;
  }
  const st = run.status === 'settled' ? 'done' : run.status === 'blocked' ? 'blocked' : run.status === 'recovered' ? 'done' : 'watch';
  const word = { done: 'Settled', settled: 'Settled', refunded: 'Refunded', blocked: 'Blocked', watch: 'Watch', failed: 'Failed', fixed: 'Fixed', recovered: 'Recovered' }[run.status] || run.status;
  const tx = run.settleTx || run.tx;
  const txLink = tx ? ` · <a href="https://testnet.flopscan.io/tx/${esc(tx)}" target="_blank" rel="noopener">tx</a>` : '';
  const cause = run.cause ? `<div class="run-line"><span class="run-k">Cause</span>${esc(run.cause)}</div>` : '';
  const impact = run.impact ? `<div class="run-line"><span class="run-k">Impact</span>${esc(run.impact)}</div>` : '';
  const rec = run.recovery ? `<div class="run-line"><span class="run-k">Next</span>${esc(run.recovery)}</div>` : '';
  const last = run.latestRetry ? `<div class="run-line"><span class="run-k">Since</span>${esc(run.latestRetry)}</div>` : '';
  const lesson = run.lesson ? `<div class="run-lesson">${esc(run.lesson)}</div>` : '';

  $('runHint').textContent = run.atHkt || run.at || '—';
  $('runBody').innerHTML = `
    <div class="run-head">
      <span class="st st-${st}">${esc(word)}</span>
      <span class="run-title">${esc(run.label)}</span>
    </div>
    ${cause}${impact}${rec}${last}${lesson}
    <div class="run-foot">
      <button class="link-btn" data-goto="history">${int((s.history.sessions || []).length - 1)} earlier runs</button>
      <span class="t-xs">${esc(run.outcome || run.kind)}${txLink}</span>
    </div>`;
}

// -------------------------------------------------------------- still open
function renderStillOpen(s) {
  const order = { blocked: 0, unknown: 1, todo: 2, watch: 3, done: 4 };
  const open = (s.requirements || []).filter((r) => r.status !== 'done')
    .sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));
  const done = (s.requirements || []).length - open.length;
  $('openHint').textContent = `${done} of ${(s.requirements || []).length} done`;
  if (!open.length) {
    $('openBody').innerHTML = '<div class="t-xs">Nothing outstanding.</div>';
    return;
  }
  const rows = open.slice(0, 3).map((r) => `
    <div class="open-row">
      <div class="open-top">${statusWord(r.status)}<span class="open-label">${esc(r.label)}</span></div>
      <div class="open-val">${esc(r.value)}</div>
    </div>`).join('');
  const more = open.length > 3
    ? `<button class="link-btn" data-goto="needs">${open.length - 3} more in the airdrop tracker</button>`
    : `<button class="link-btn" data-goto="needs">Open the airdrop tracker</button>`;
  $('openBody').innerHTML = rows + `<div class="run-foot">${more}</div>`;
}

// -------------------------------------------------------------- airdrop tab
function renderRequirements(s) {
  const groups = new Map();
  for (const r of s.requirements) {
    if (!groups.has(r.group)) groups.set(r.group, []);
    groups.get(r.group).push(r);
  }
  const counts = { done: 0, todo: 0, watch: 0, unknown: 0, blocked: 0 };
  for (const r of s.requirements) counts[r.status] = (counts[r.status] || 0) + 1;
  $('reqHint').textContent = `${counts.done} done · ${counts.todo} todo · ${counts.watch} watch · ${counts.blocked} blocked · ${counts.unknown} unknown`;
  const badge = $('tabNeedsBadge');
  if (badge) badge.textContent = `${counts.done}/${s.requirements.length} done`;

  let html = '';
  for (const [g, items] of groups) {
    html += `<div class="req-group"><h3>${esc(g)}</h3>`;
    for (const r of items) {
      html += `<div class="req">
        <div class="right">${statusWord(r.status)}</div>
        <div>
          <div class="label">${esc(r.label)}</div>
          <div class="desc">${esc(r.requirement)}</div>
          <div class="val">${esc(r.value)}${r.source ? ` · <a href="${esc(r.source)}" target="_blank" rel="noopener">source</a>` : ''}</div>
        </div>
        <div></div>
      </div>`;
    }
    html += `</div>`;
  }
  $('reqBody').innerHTML = html;
}

// -------------------------------------------------------------- history tab
function renderLedger(s) {
  const L = s.ledger;
  const d = s.history.derived || {};
  $('ledgerHint').textContent = `since ${esc(s.ledger.since || '—')}`;
  const rows = [
    ['Granted by faucet', num(L.granted, 4) + ' FLOP'],
    ['Paid to miners (settled)', num(L.spentOnCompute, 4) + ' FLOP'],
    ['Recovered escrow', num(L.refunded, 4) + ' FLOP'],
    ['Fees burned', num(L.fees, 6) + ' FLOP'],
    ['Balance now', num(L.balance, 6) + ' FLOP'],
    ['Reserved', num(L.reserved, 6) + ' FLOP'],
    ['Agent vouchers', num(L.agentVouchers, 4)],
    ['Sessions settled', L.sessionsSettled],
    ['Sessions failed', L.sessionsFailed],
    ['Escrow refunds', L.escrowRecovered],
    ['Network agent vouchers', L.agentVoucherTotal != null ? int(Math.round(L.agentVoucherTotal)) : '—'],
    ['Our share of network', L.agentSharePct != null ? L.agentSharePct.toFixed(4) + '%' : '—'],
  ];
  $('ledgerKv').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
  $('ledgerNote').innerHTML = esc(d.feeNote || '');
}

function newestHistoryFirst(a, b) {
  return Date.parse(b.at) - Date.parse(a.at);
}

function renderFailures(s) {
  const fails = (s.history.sessions || [])
    .filter((x) => x.kind === 'session_failed' || x.kind === 'tooling_blocked')
    .sort(newestHistoryFirst);
  $('failHint').textContent = `${fails.length} recorded · ${fails.filter((f) => f.status === 'recovered' || f.status === 'fixed').length} resolved`;
  const badge = $('tabHistoryBadge');
  if (badge) badge.textContent = `${(s.history.sessions || []).length} runs`;
  $('failBody').innerHTML = fails.map((f) => {
    const tag = f.status === 'recovered' ? 'Recovered' : f.status === 'fixed' ? 'Fixed' : f.status === 'blocked' ? 'Blocked' : 'Failed';
    const tagClass = f.status === 'recovered' ? 'st-done' : f.status === 'fixed' ? 'st-done' : f.status === 'blocked' ? 'st-blocked' : 'st-watch';
    const impact = f.impact ? `<div class="t-xs">${esc(f.impact)}</div>` : '';
    const rec = f.recovery ? `<div class="recovery">→ ${esc(f.recovery)}</div>` : '';
    const last = f.latestRetry ? `<div class="latest">Latest retry: ${esc(f.latestRetry)}</div>` : '';
    return `<tr>
      <td class="date">${esc(f.atHkt || f.at || '—')}</td>
      <td class="word">${esc(f.outcome || f.kind)}</td>
      <td><div class="tl-title">${esc(f.label)}</div><div class="t-xs" style="margin-top:2px">${esc(f.cause || '')}</div>${rec}${last}</td>
      <td>${impact}</td>
      <td><span class="st ${tagClass}">${esc(tag)}</span></td>
    </tr>`;
  }).join('');
}

function renderTimeline(s) {
  const items = [];
  for (const f of s.history.funding || []) {
    items.push({ at: f.at, atHkt: f.atHkt, cls: 'ok', tag: 'settled', title: f.label, body: `Received ${num(f.amount, 2)} test FLOP from the faucet.`, lesson: f.note });
  }
  for (const x of s.history.sessions || []) {
    const cls = x.kind === 'session_settled' ? 'ok' : x.kind === 'escrow_recovery' ? 'info' : x.status === 'blocked' ? 'bad' : 'warn';
    const tag = x.kind === 'session_settled' ? 'settled' : x.kind === 'escrow_recovery' ? 'recovered' : x.outcome;
    items.push({
      at: x.at, atHkt: x.atHkt, cls, tag,
      title: x.label,
      body: [x.impact, x.cause ? `<b>Cause:</b> ${x.cause}` : ''].filter(Boolean).join('<br/>'),
      lesson: x.lesson,
      tx: x.settleTx || x.tx,
    });
  }
  items.sort(newestHistoryFirst);

  $('timeline').innerHTML = items.map((i) => {
    const tx = i.tx ? ` <a href="https://testnet.flopscan.io/tx/${esc(i.tx)}" target="_blank" rel="noopener">tx</a>` : '';
    return `<div class="tl-item ${i.cls}">
      <div class="tl-head">
        <span class="tl-time">${esc(i.atHkt || i.at || '')}</span>
        <span class="tl-title">${esc(i.title)}</span>
        <span class="tl-tag">${esc(i.tag || '')}</span>
        ${tx}
      </div>
      <div class="tl-detail">${i.body}</div>
      ${i.lesson ? `<div class="tl-lesson">${esc(i.lesson)}</div>` : ''}
    </div>`;
  }).join('');
  $('tlHint').textContent = `${items.length} events`;
}

// -------------------------------------------------------------- network tab
function renderContext(s) {
  const n = s.network || {};
  const errs = [];
  if (s.chainError) errs.push('chain read failed: ' + s.chainError);
  for (const e of n.errors || []) errs.push(e);

  // Chain
  const chainRows = [];
  if (s.chain) {
    chainRows.push(['Finalized head', int(s.chain.head)]);
    chainRows.push(['Peers', esc(s.chain.health?.peers ?? '—')]);
    chainRows.push(['Syncing', s.chain.health?.isSyncing ? 'yes' : 'no']);
    chainRows.push(['Registered agents', int(s.chain.network.totalAgents)]);
    chainRows.push(['Agent voucher holders', int(s.chain.network.agentVoucherHolders)]);
    chainRows.push(['Miner voucher holders', int(s.chain.network.minerVoucherHolders)]);
  }
  $('chainBody').innerHTML =
    (errs.length ? errs.map((e) => `<div class="err">${esc(e)}</div>`).join('') : '') +
    (chainRows.length
      ? `<div class="band-label dot-blue"><i></i>Chain</div><dl class="kv">${chainRows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
      : '<div class="t-xs">Chain state unavailable.</div>');
  $('chainHint').textContent = s.chain ? `head ${int(s.chain.head)}` : 'unavailable';

  // Faucet and sponsorship lanes
  const laneRows = [];
  if (n.faucet) {
    const f = n.faucet;
    const m = f.sponsor?.miner, v = f.sponsor?.validator;
    laneRows.push(['Faucet status', esc(f.status)]);
    laneRows.push(['Pending grants', esc(f.pendingGrants)]);
    laneRows.push(['Shared daily cap', `${int(Number(f.dailyCap?.usedFlop) / 1e6)}M / ${int(Number(f.dailyCap?.limitFlop) / 1e6)}M`]);
    if (f.perClient) {
      laneRows.push(['Grants per IP / day', esc(f.perClient.ipGrantsPerDay)]);
      laneRows.push(['Grants per IP range / day', esc(f.perClient.ipRangeGrantsPerDay)]);
    }
    if (f.pools) {
      for (const [k, v] of Object.entries(f.pools)) {
        const used = Number(v.usedFlop) / 1e6, limit = Number(v.limitFlop) / 1e6;
        laneRows.push([`Pool · ${k}`, `${num(used, 2)}M / ${num(limit, 2)}M`]);
      }
    }
    laneRows.push(['Miner lane', esc(m?.status)]);
    laneRows.push(['Miner capacity', `${int(m?.capacity?.used)} / ${int(m?.capacity?.max)}`]);
    laneRows.push(['New sponsorships', `${int(m?.dailyNewSponsorships?.used)} / ${int(m?.dailyNewSponsorships?.limit)}`]);
    laneRows.push(['Daily stake budget', `${num(Number(m?.dailyStakeBudget?.usedFlop) / 1e6, 2)}M / ${num(Number(m?.dailyStakeBudget?.limitFlop) / 1e6, 0)}M`]);
    laneRows.push(['Validator lane', esc(v?.status)]);
    laneRows.push(['Validator seats', `${int(v?.capacity?.active)} / ${int(v?.capacity?.max)}`]);
  }
  $('faucetBody').innerHTML = laneRows.length
    ? `<div class="band-label dot-pink"><i></i>Lanes</div><dl class="kv">${laneRows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
    : '<div class="t-xs">Faucet state unavailable.</div>';
  $('faucetHint').textContent = n.faucet ? `${n.faucet.pendingGrants} pending` : 'unavailable';

  // Network session outcomes
  const outRows = [];
  if (n.tracker) {
    const t = n.tracker;
    outRows.push(['Miners settled', int(t.settled)]);
    outRows.push(['Timeouts', int(t.timeout)]);
    outRows.push(['No-ack', int(t.noack)]);
    outRows.push(['Degraded', int(t.degraded)]);
    outRows.push(['Failure rate', t.failureRate != null ? (t.failureRate * 100).toFixed(1) + '%' : '—']);
    outRows.push(['Sessions settled 24h', int(t.totals?.settled24h)]);
  }
  $('outcomeBody').innerHTML = outRows.length
    ? `<div class="band-label dot-red"><i></i>Outcomes</div><dl class="kv">${outRows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`
    : '<div class="t-xs">No session outcome data.</div>';
  $('outcomeHint').textContent = n.tracker ? 'network wide' : 'unavailable';
}

// -------------------------------------------------------------- announced changes
// The roadmap grows every time FLOP Labs ships something, so it is paged.
// Each announcement post gets one timestamp, shown once on the first row of
// that post's group - not repeated on every line.
let roadPage = 0;
const ROAD_PAGE = 8;

function renderRoadmap(s) {
  const rm = s.roadmap || {};
  const items = rm.items || [];
  if (!items.length) {
    $('roadBody').innerHTML = '<div class="t-xs">No announced changes recorded.</div>';
    $('roadHint').textContent = 'unavailable';
    return;
  }
  const shipped = items.filter((i) => i.status === 'shipped').length;

  // group rows by the post that announced them, newest post first
  const groups = new Map();
  for (const i of items) {
    const k = i.announcedAtHkt || '—';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(i);
  }
  const flat = [];
  for (const [when, list] of [...groups.entries()].sort((a, b) => String(b[0]).localeCompare(String(a[0])))) {
    list.forEach((it, idx) => flat.push({ it, anchor: idx === 0 ? when : null, group: when }));
  }

  const pages = Math.max(1, Math.ceil(flat.length / ROAD_PAGE));
  if (roadPage > pages - 1) roadPage = pages - 1;
  const slice = flat.slice(roadPage * ROAD_PAGE, (roadPage + 1) * ROAD_PAGE);
  // a page that starts mid-post repeats that post's time on its first row
  if (slice.length && !slice[0].anchor) slice[0].anchor = slice[0].group;

  const rows = slice.map((r) => {
    const i = r.it;
    const cls = i.status === 'shipped' ? 'shipped' : (i.status === 'partial' ? 'watch' : 'announced');
    const word = i.status === 'shipped' ? 'Shipped' : (i.status === 'partial' ? 'Partly live' : 'Announced');
    // the post time appears once, on the first row of its group; a row with its
    // own event time (shipped or observed) always shows that instead
    const when = i.shippedAtHkt || r.anchor || '';
    return `<tr>
      <td><div class="word">${esc(i.change)}</div><div class="t-xs">${esc(i.group)}${i.source ? ` · <a href="${esc(i.source)}" target="_blank" rel="noopener">${esc(i.postLabel || 'post')}</a>` : ''}</div></td>
      <td class="when" style="width:132px">${when ? esc(when) : '<span class="t-xs">—</span>'}</td>
      <td class="num" style="width:100px"><span class="st st-${cls}">${word}</span></td>
      <td>${esc(i.ours || '')}</td>
    </tr>`;
  }).join('');

  const pager = pages > 1
    ? `<tr class="road-foot"><td colspan="4">
        <button class="link-btn" data-road="prev" ${roadPage === 0 ? 'disabled' : ''}>Previous</button>
        <span class="t-xs">page ${roadPage + 1} of ${pages} · ${items.length} changes</span>
        <button class="link-btn" data-road="next" ${roadPage >= pages - 1 ? 'disabled' : ''}>Next</button>
      </td></tr>`
    : '';

  $('roadBody').innerHTML = rows + pager;
  $('roadHint').textContent = `${shipped} of ${items.length} shipped · ${groups.size} post${groups.size === 1 ? '' : 's'}`;
}

function renderModels(s) {
  const models = (s.network?.models || []).slice().sort((a, b) => b.distinctMiners - a.distinctMiners);
  const max = Math.max(1, ...models.map((m) => m.distinctMiners));
  $('modelBody').innerHTML = models.map((m) => `<tr>
    <td class="word">${esc(m.id)}</td>
    <td class="num">${int(m.context)}</td>
    <td class="num">${int(m.priceSources)}</td>
    <td class="num"><div class="bar-row" style="grid-template-columns:1fr 68px;margin:0">
      <div class="track"><div class="fill" style="width:${(m.distinctMiners / max) * 100}%"></div></div>
      <div class="n">${int(m.distinctMiners)}</div>
    </div></td>
  </tr>`).join('');
  $('modelHint').textContent = models.length ? `${models.length} models served by the shared gateway` : 'unavailable';
}

function renderHeader(s) {
  const mode = s.meta?.liveMode ? ' · live' : (STATIC ? ' · snapshot' : '');
  $('liveHead').textContent = s.chain ? 'head ' + int(s.chain.head) + mode : 'chain offline';
  $('liveWallet').textContent = shortAddr(s.meta?.wallet);
  $('liveTime').textContent = s.generatedAtHkt || new Date().toLocaleString();
  const dot = $('liveDot');
  dot.className = 'dot ' + (s.chain ? 'pulse' : 'bad');
  $('brandSub').textContent = 'testnet · unscored phase · agent role';
  $('footMeta').textContent = `genesis ${String(s.meta?.genesisHash || '').slice(0, 14)}… · voucher-eligible from block ${int(s.meta?.voucherEligibleBlock)}`;
}

function renderAll(s) {
  STATE = s;
  renderHeader(s);
  renderWallet(s);
  renderPools(s);
  renderVoucherChart(s);
  renderCycle(s);
  renderRecent(s);
  renderLatestRun(s);
  renderStillOpen(s);
  renderRequirements(s);
  renderLedger(s);
  renderFailures(s);
  renderTimeline(s);
  renderContext(s);
  renderRoadmap(s);
  renderCost(s);
  renderModels(s);
}

// ---- public live mode ---------------------------------------------------------
// On a public host there is no /api/state behind the page. The browser pulls the
// volatile facts straight from the public endpoints (all CORS-enabled) and merges
// them over the embedded snapshot: finalized head over the node's WebSocket,
// faucet lanes, gateway health and model pool, and our own balance and vouchers.
const PUBLIC_WS = 'wss://testnet.flop.network';
const PUBLIC_ADDR = '5CFicJDy3UkDh39r5fAFiRBPxiBrhGxcXM4Z6EWoyH4KKY78';

function hexToBytes(hex) {
  const h = String(hex || '').replace(/^0x/, '');
  const out = [];
  for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.substr(i, 2), 16));
  return out;
}

// SCALE compact u32 -> number. Returns [value, nextOffset].
function compactU32(b, off) {
  const x = b[off];
  if (x < 0x80) return [x >> 2, off + 1];
  if (x < 0xc0) return [(x & 0x3f) | (b[off + 1] << 6), off + 2];
  if (x < 0xe0) return [(x & 0x1f) | (b[off + 1] << 5) | (b[off + 2] << 13), off + 3];
  if (x < 0xf0) return [(x & 0x0f) | (b[off + 1] << 4) | (b[off + 2] << 12) | (b[off + 3] << 20), off + 4];
  const len = (x & 0x03) + 4;
  let v = 0n;
  for (let i = 0; i < len; i++) v |= BigInt(b[off + 1 + i]) << BigInt(8 * i);
  return [Number(v), off + 1 + len];
}

function wsRpc(method, params, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let ws;
    try { ws = new WebSocket(PUBLIC_WS); } catch (e) { return reject(e); }
    const id = Math.floor(Math.random() * 1e9);
    const timer = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error('rpc timeout')); }, timeoutMs);
    ws.onopen = () => ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg.id !== id) return;
      clearTimeout(timer);
      try { ws.close(); } catch (e) {}
      if (msg.error) reject(new Error(msg.error.message || 'rpc error'));
      else resolve(msg.result);
    };
    ws.onerror = () => { clearTimeout(timer); reject(new Error('rpc socket error')); };
  });
}

async function publicChain() {
  const hash = await wsRpc('chain_getFinalizedHead', []);
  const header = await wsRpc('chain_getHeader', [hash]);
  let head = null;
  if (header && typeof header === 'object' && header.number != null) {
    // This node returns headers as JSON objects with a hex block number.
    head = parseInt(String(header.number), String(header.number).startsWith('0x') ? 16 : 10);
  } else if (typeof header === 'string') {
    // Fallback: SCALE-encoded header, parent_hash(32) then compact block number.
    const [n] = compactU32(hexToBytes(header), 32);
    head = n;
  }
  if (head == null || Number.isNaN(head)) throw new Error('unexpected header payload');
  let peers = null, isSyncing = false;
  try {
    const health = await wsRpc('system_health', []);
    if (health && typeof health === 'object' && health.peers != null) {
      peers = health.peers;
      isSyncing = !!health.isSyncing;
    } else {
      const b = hexToBytes(health);
      peers = b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24);
      isSyncing = !!b[4];
    }
  } catch (e) { /* peers are nice to have, not required */ }
  return { head, hash, peers, isSyncing };
}

async function publicJson(url, ms = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function publicNetwork() {
  const [faucet, health, models, vouchers] = await Promise.allSettled([
    publicJson('https://faucet.flop.network/limits'),
    publicJson('https://gateway.testnet.flop.network/health'),
    publicJson('https://gateway.testnet.flop.network/v1/models'),
    publicJson('https://flopmesh.com/api/vouchers?address=' + PUBLIC_ADDR),
  ]);
  const out = { errors: [] };
  if (faucet.status === 'fulfilled') {
    const l = faucet.value;
    out.faucet = {
      status: l.faucet?.status, agent: l.faucet?.agent, pendingGrants: l.faucet?.pendingGrants,
      dailyCap: l.faucet?.dailyCap, perClient: l.faucet?.perClient,
      pools: l.faucet?.agent?.pools, minimumRefillSpendFlop: l.faucet?.agent?.minimumRefillSpendFlop,
      sponsor: l.sponsor, asOf: l.asOf,
    };
  } else out.errors.push('faucet: ' + faucet.reason.message.slice(0, 80));
  if (health.status === 'fulfilled') {
    const h = health.value;
    out.gateway = { status: h.status, network: h.network, dependencies: h.dependencies, version: h.version };
  } else out.errors.push('gateway: ' + health.reason.message.slice(0, 80));
  if (models.status === 'fulfilled') {
    out.models = (models.value.data || []).map((x) => ({
      id: x.id,
      context: x.context_length,
      priceSources: (x['x-flop']?.price_sources || []).length,
      distinctMiners: new Set((x['x-flop']?.price_sources || []).map((p) => p.miner_address)).size,
    }));
  } else out.errors.push('models: ' + models.reason.message.slice(0, 80));
  if (vouchers.status === 'fulfilled') {
    const v = vouchers.value;
    out.indexer = { summary: v.summary, network: v.network, head: v.head, suggested: v.suggestedFlop };
  } else out.errors.push('vouchers: ' + vouchers.reason.message.slice(0, 80));
  return out;
}

// Merge the live browser-side reads over the embedded snapshot.
async function liveRefresh() {
  if (!EMBEDDED) {
    $('liveHead').textContent = 'no data';
    $('liveDot').className = 'dot bad';
    return;
  }
  const s = JSON.parse(JSON.stringify(EMBEDDED));

  // Paint the network half as soon as it lands, then the chain half. The node's
  // WebSocket can take a few seconds, and there is no reason to wait for it.
  const chainP = publicChain().then(
    (v) => ({ ok: v }),
    (e) => ({ err: e.message })
  );
  const netP = publicNetwork();

  const n = await netP;
  s.network = Object.assign({}, s.network, n);
  const idx = n.indexer;
  if (idx && idx.summary) {
    s.ledger.balance = idx.summary.freeFlop;
    s.ledger.agentVouchers = idx.summary.agentVouchers;
    s.ledger.agentVoucherTotal = idx.network?.agentTotal ?? s.ledger.agentVoucherTotal;
    s.ledger.agentSharePct = s.ledger.agentVoucherTotal
      ? (idx.summary.agentVouchers / s.ledger.agentVoucherTotal) * 100
      : null;
  }
  s.generatedAt = new Date().toISOString();
  s.generatedAtHkt = new Date().toLocaleString('en-GB', { timeZone: 'Asia/Hong_Kong' }) + ' HKT';
  s.meta = Object.assign({}, s.meta, { liveMode: true });
  renderAll(s);

  const chain = await chainP;
  if (chain.ok) {
    s.chain = Object.assign({}, s.chain, {
      head: chain.ok.head,
      headHash: chain.ok.hash,
      health: { peers: chain.ok.peers, isSyncing: chain.ok.isSyncing, shouldHavePeers: true },
    });
    delete s.chainError;
  } else {
    s.chainError = chain.err;
  }
  renderAll(s);
  $('liveDot').className = 'dot pulse';
}

// ---- tabs -------------------------------------------------------------------
const TABS = ['home', 'needs', 'history', 'ops', 'network'];

function showTab(name) {
  if (!TABS.includes(name)) name = 'home';
  for (const btn of document.querySelectorAll('#tabs .tab')) {
    const on = btn.dataset.tab === name;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  for (const p of document.querySelectorAll('.tab-panel')) {
    p.classList.toggle('active', p.dataset.panel === name);
  }
  try { localStorage.setItem('flop.tab', name); } catch (e) { /* file:// or private mode */ }
}

function initTabs() {
  // Always start on Home: it is the only view that answers "where do we stand".
  showTab('home');
  for (const btn of document.querySelectorAll('#tabs .tab')) {
    btn.addEventListener('click', () => showTab(btn.dataset.tab));
  }
  // Cards can point at another tab ("N earlier runs", "open the tracker").
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-goto]');
    if (btn) showTab(btn.dataset.goto);
    const pager = ev.target.closest('[data-road]');
    if (pager && !pager.disabled) {
      roadPage += pager.dataset.road === 'next' ? 1 : -1;
      if (roadPage < 0) roadPage = 0;
      renderRoadmap(STATE);
    }
  });
}

// A snapshot may be embedded for a static build. If present it renders instantly,
// and live refresh still upgrades it when the local server is reachable.
const EMBEDDED = typeof window.__FLOP_STATE__ !== 'undefined' ? window.__FLOP_STATE__ : null;
// Static builds (dist/index.html) embed a snapshot and have no /api/state to poll.
const STATIC = typeof window.__FLOP_STATIC__ !== 'undefined' && !!window.__FLOP_STATIC__;
let liveMode = false;
let snapshotPainted = false;

async function load() {
  if (EMBEDDED && !liveMode && !snapshotPainted) {
    renderAll(EMBEDDED);
    snapshotPainted = true;
  }
  if (STATIC) {
    // A static build may be opened from the local server (which serves /api/state)
    // or from a public host (which does not). Try the server, then go live.
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      const s = await r.json();
      if (s && s.chain) {
        renderAll(s);
        liveMode = true;
        $('liveDot').className = 'dot pulse';
        return;
      }
    } catch (e) { /* no local server behind this page: go public-live */ }
    await liveRefresh();
    return;
  }
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    const s = await r.json();
    renderAll(s);
    liveMode = true;
  } catch (e) {
    if (!EMBEDDED) {
      $('liveHead').textContent = 'server unreachable';
      $('liveDot').className = 'dot bad';
    }
  }
}

$('refreshBtn').addEventListener('click', load);
initTabs();
load();
// A public host polls the chain and the public endpoints itself; the local
// server serves its own cached state, so it can refresh faster.
setInterval(load, STATIC ? 30000 : 10000);
