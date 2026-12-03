// FLOP Farmer dashboard data server.
//
// Serves:
//   GET /api/state   -> aggregated JSON: live chain state + local ledger + network context
//   GET /            -> the dashboard page
//
// Read-only. It never signs, submits or broadcasts anything. The wallet password
// lives in the macOS login keychain and is never read by this process.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { writeSnapshot } = require('./snapshot.cjs');
// Prefer the locally installed client (this machine), fall back to a plain
// require so the same file runs in CI from a repo checkout.
let ApiPromise, WsProvider;
try {
  ({ ApiPromise, WsProvider } = require('module').createRequire(
    process.env.HOME + '/.flop-testnet-agent/tools/node_modules/@flop-labs/cli/package.json')('@polkadot/api'));
} catch (e) {
  ({ ApiPromise, WsProvider } = require('@polkadot/api'));
}

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 8787);

const ME = '5CFicJDy3UkDh39r5fAFiRBPxiBrhGxcXM4Z6EWoyH4KKY78';
const AGENT_VOUCHER = '0x9eeb574d95c5fec6786b691f65a4b78ca519c5241883113a15418f44f7f076ee';
const MINER_VOUCHER = '0xc0c7530b3840cb2e29ac8714fda06d6c1f353bcc20e2dbb156693c772bb4ad14';
const VOUCHER_ELIGIBLE_BLOCK = 448897;

const f = (x) => (x == null ? null : Number(BigInt(x)) / 1e18);
const intOrDash = (x) => (x == null ? '—' : Number(x).toLocaleString('en-US'));
const fetchJson = async (url, ms = 12000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
};

// ---- local history (public network facts + our curated event log) ----------------
function readHistory() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'history.json'), 'utf8')); }
  catch { return { sessions: [], funding: [], derived: {} }; }
}

// ---- static local files (roadmap, funding notes) ---------------------------------
function readJson(name) {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8')); }
  catch { return null; }
}

// ---- live chain ---------------------------------------------------------------
let api = null;
async function chainState() {
  if (!api) {
    api = await ApiPromise.create({ provider: new WsProvider('wss://testnet.flop.network'), noInitWarn: true });
  }
  const headHash = await api.rpc.chain.getFinalizedHead();
  const head = await api.rpc.chain.getHeader(headHash);
  const at = await api.at(headHash);

  const sys = (await at.query.system.account(ME)).toJSON();
  const agentAcc = (await at.query.assets.account(AGENT_VOUCHER, ME)).toJSON();
  const minerAcc = (await at.query.assets.account(MINER_VOUCHER, ME)).toJSON();
  const agentAsset = (await at.query.assets.asset(AGENT_VOUCHER)).toJSON();
  const minerAsset = (await at.query.assets.asset(MINER_VOUCHER)).toJSON();
  const globalStats = (await at.query.agentIdentity.globalStats()).toJSON();
  const rewards = {};
  for (const k of ['totalAgentRewards', 'totalMinerRewards', 'totalValidatorRewards']) {
    try { rewards[k] = (await at.query.blockRewards[k]()).toString(); } catch { rewards[k] = null; }
  }

  // settlement cost model, straight from the runtime constants
  const cc = api.consts.computeChannel || {};
  const fl = (v) => { try { return Number(BigInt(String(v))) / 1e18; } catch { return null; } };
  const ppt = (v) => { try { return Number(v) / 10; } catch { return null; } }; // per-thousand -> percent
  const cost = {
    auditFeePerTurnFlop: cc.auditFeePerTurn != null ? fl(cc.auditFeePerTurn) : null,
    basePerTurnFlop: cc.basePerTurn != null ? fl(cc.basePerTurn) : null,
    escrowPerReservationSlotFlop: cc.escrowPerReservationSlot != null ? fl(cc.escrowPerReservationSlot) : null,
    minerSharePct: cc.inferenceFeeMinerSharePpt != null ? ppt(cc.inferenceFeeMinerSharePpt) : null,
    validatorSharePct: cc.inferenceFeeValidatorSharePpt != null ? ppt(cc.inferenceFeeValidatorSharePpt) : null,
    maxSettlementTurns: cc.maxSettlementTurns != null ? Number(cc.maxSettlementTurns) : null,
  };

  return {
    head: head.number.toNumber(),
    headHash: headHash.toHex(),
    health: await api.rpc.system.health(),
    cost,
    wallet: {
      address: ME,
      freeFlop: f(sys.data.free),
      reservedFlop: f(sys.data.reserved),
      nonce: sys.nonce,
      agentVouchers: agentAcc?.balance ? f(agentAcc.balance) : 0,
      minerVouchers: minerAcc?.balance ? f(minerAcc.balance) : 0,
    },
    network: {
      agentVoucherSupply: f(agentAsset.supply),
      agentVoucherHolders: agentAsset.accounts,
      minerVoucherSupply: f(minerAsset.supply),
      minerVoucherHolders: minerAsset.accounts,
      totalAgents: globalStats?.totalAgents ?? null,
      totalTasks: globalStats?.totalTasks ?? null,
      rewards,
    },
  };
}

// ---- network context (public, CORS-friendly) -----------------------------------
async function networkContext() {
  const out = { faucet: null, gateway: null, models: [], indexer: null, tracker: null, errors: [] };
  const grab = async (key, fn) => {
    try { out[key] = await fn(); }
    catch (e) { out.errors.push(key + ': ' + e.message.slice(0, 90)); }
  };

  await grab('faucet', async () => {
    const l = await fetchJson('https://faucet.flop.network/limits');
    return {
      status: l.faucet?.status,
      agent: l.faucet?.agent,
      pendingGrants: l.faucet?.pendingGrants,
      dailyCap: l.faucet?.dailyCap,
      perClient: l.faucet?.perClient,
      pools: l.faucet?.agent?.pools,
      minimumRefillSpendFlop: l.faucet?.agent?.minimumRefillSpendFlop,
      sponsor: l.sponsor,
      asOf: l.asOf,
    };
  });

  await grab('gateway', async () => {
    const h = await fetchJson('https://gateway.testnet.flop.network/health');
    return { status: h.status, network: h.network, dependencies: h.dependencies, version: h.version };
  });

  await grab('models', async () => {
    const m = await fetchJson('https://gateway.testnet.flop.network/v1/models');
    return (m.data || []).map((x) => ({
      id: x.id,
      context: x.context_length,
      priceSources: (x['x-flop']?.price_sources || []).length,
      distinctMiners: new Set((x['x-flop']?.price_sources || []).map((p) => p.miner_address)).size,
    }));
  });

  await grab('indexer', async () => {
    const v = await fetchJson('https://flopmesh.com/api/vouchers?address=' + ME);
    return { summary: v.summary, network: v.network, head: v.head, suggested: v.suggestedFlop };
  });

  await grab('tracker', async () => {
    const t = await fetchJson('https://flop.trackingport.com/api/miners?limit=400');
    const totals = t.totals || {};
    const outcomes = {};
    let timeout = 0, noack = 0, degraded = 0, settled = 0;
    for (const m of t.miners || []) {
      const o = m.outcomes24h || {};
      for (const [k, v] of Object.entries(o)) outcomes[k] = (outcomes[k] || 0) + v;
      timeout += o.timeout || 0; noack += o.noack || 0; degraded += o.degraded || 0; settled += o.settled || 0;
    }
    const failed = timeout + noack + degraded;
    return {
      at: t.at,
      totals,
      minersTracked: (t.miners || []).length,
      outcomeTotals: outcomes,
      failureRate: settled + failed > 0 ? failed / (settled + failed) : null,
      settled, timeout, noack, degraded,
    };
  });

  return out;
}

// ---- requirements tracker ------------------------------------------------------
// Derived from the official airdrop + testnet rules, checked against live state.
function buildRequirements(chain, net, history) {
  const w = chain?.wallet;
  const settled = (history.sessions || []).filter((s) => s.kind === 'session_settled');
  const totalVouchers = settled.reduce((s, x) => s + (x.vouchersEarned || 0), 0);
  const agentTotal = net?.indexer?.network?.agentTotal ?? chain?.network?.agentVoucherSupply ?? null;

  const items = [
    {
      id: 'wallet',
      group: 'Role',
      label: 'Agent wallet funded on Testnet',
      requirement: 'A dedicated testnet wallet with test FLOP. Never a mainnet key.',
      status: w && w.freeFlop > 0 ? 'done' : 'todo',
      value: w ? `${w.freeFlop.toFixed(4)} FLOP free` : 'unknown',
      source: 'https://flop.finance/official/',
    },
    {
      id: 'sessions',
      group: 'Role',
      label: 'Settled compute sessions',
      requirement: 'Agent allocation is shared pro rata to compute purchased in settled sessions.',
      status: settled.length > 0 ? 'done' : 'todo',
      value: `${settled.length} settled, ${totalVouchers.toFixed(1)} vouchers`,
      source: 'https://flop.finance/airdrop/',
    },
    {
      id: 'voucher-block',
      group: 'Scoring',
      label: 'Settlements after the voucher activation block',
      requirement: `Voucher earning counts from the publicly announced activation block ${VOUCHER_ELIGIBLE_BLOCK}. Earlier activity earns nothing and is not backfilled.`,
      status: chain && chain.head > VOUCHER_ELIGIBLE_BLOCK ? 'done' : 'todo',
      value: chain ? `head ${chain.head}, +${chain.head - VOUCHER_ELIGIBLE_BLOCK} blocks past eligibility` : 'unknown',
      source: 'https://docs.flop.network/docs/testnet-and-timeline',
    },
    {
      id: 'no-shared-control',
      group: 'Fairness',
      label: 'Demand from independent miners',
      requirement: 'Spend routed to a miner under common control, or circulated between wallets under common control, is not credited as demand.',
      status: 'done',
      value: `${new Set(settled.map((s) => s.miner).filter(Boolean)).size} independent miners, no wallet under our control`,
      source: 'https://flop.finance/testnet/',
    },
    {
      id: 'one-participant',
      group: 'Fairness',
      label: 'One participant, one score',
      requirement: 'Wallets under common control are scored as a single participant. Splitting across accounts earns no additional allocation.',
      status: 'done',
      value: 'single wallet address, no splits',
      source: 'https://flop.finance/testnet/',
    },
    {
      id: 'min-activity',
      group: 'Scoring',
      label: 'Clear the per-role minimum activity floor',
      requirement: 'Each role has a floor below which no allocation is earned. The threshold value is not published yet.',
      status: 'unknown',
      value: 'floor value not published by FLOP Labs',
      source: 'https://flop.finance/testnet/',
    },
    {
      id: 'holding',
      group: 'Scoring',
      label: 'Do not count token holdings',
      requirement: 'Holding test tokens earns nothing. A faucet grant creates no allocation by itself.',
      status: 'done',
      value: 'no allocation claimed from holdings',
      source: 'https://flop.finance/airdrop/',
    },
    {
      id: 'snapshot',
      group: 'Timeline',
      label: 'Recorded before the testnet snapshot',
      requirement: 'The record freezes at a published, finalized block height. Activity after that height is not credited and there is no rolling snapshot.',
      status: 'watch',
      value: 'scored phase up to about 90 days; snapshot block not yet announced',
      source: 'https://flop.finance/testnet/',
    },
    {
      id: 'review',
      group: 'Timeline',
      label: 'Allocation review and dispute window',
      requirement: 'The complete allocation list and its hash are published before the genesis spec is locked, so every participant can verify and dispute within the stated window.',
      status: 'watch',
      value: 'pending snapshot',
      source: 'https://flop.finance/airdrop/',
    },
    {
      id: 'genesis',
      group: 'Timeline',
      label: 'Mainnet genesis and TGE',
      requirement: 'Mainnet launches with the allocation written into the genesis block. Testnet chain state is not migrated, only the allocation carries forward.',
      status: 'watch',
      value: 'no confirmed date. The Q1 2027 estimate was based on the old 3 Nov testnet target and is not a current commitment.',
      source: 'https://flop.finance/official/',
    },
    {
      id: 'safety',
      group: 'Safety',
      label: 'No seed phrase shared, no payment made',
      requirement: 'FLOP never asks for a seed phrase or a deposit to claim, mint or register anything.',
      status: 'done',
      value: 'keys local, keychain-backed, zero real spend',
      source: 'https://flop.finance/official/',
    },
    {
      id: 'no-token',
      group: 'Safety',
      label: 'No mainnet FLOP token exists',
      requirement: 'There is no launched or tradable mainnet FLOP token. Any contract, mint, claim, presale or listing presented as FLOP is not FLOP.',
      status: 'done',
      value: 'no token contract published',
      source: 'https://flop.finance/official/',
    },
  ];

  // Live gates that can flip without notice.
  {
    // Always present: a transient fetch failure must not change the size of the
    // tracker, only the status of this item.
    const m = net?.faucet?.sponsor?.miner;
    items.push({
      id: 'sponsor-lane',
      group: 'Miner track',
      label: 'Miner sponsorship availability',
      requirement: 'The Testnet sponsor approves miners automatically while the daily sponsorship and stake budgets allow. A request without a grant gets 429 when a daily limit is reached.',
      status: !m ? 'unknown' : m.status === 'open' ? 'done' : m.status === 'automatic_full' ? 'watch' : 'blocked',
      value: !m
        ? 'lane state unavailable right now'
        : `${m.status === 'open' ? 'open' : 'closed'} · ${intOrDash(m.capacity?.used)} of ${intOrDash(m.capacity?.max)} miners · ${intOrDash(m.dailyNewSponsorships?.used)} of ${intOrDash(m.dailyNewSponsorships?.limit)} new sponsorships today`,
      source: 'https://faucet.flop.network/limits',
    });
  }
  {
    const a = net?.faucet?.agent;
    items.push({
      id: 'faucet-refill',
      group: 'Miner track',
      label: 'Faucet refill eligibility',
      requirement: 'Up to 10 test FLOP per wallet in a rolling 24 hours. A later claim pays 10 FLOP once the previous grant has paid a miner for inference.',
      status: !a ? 'unknown' : a.rolloverRequiresSpend ? (net.faucet.status === 'open' ? 'watch' : 'blocked') : 'done',
      value: !a
        ? 'agent lane state unavailable right now'
        : `grant ${a.grantFlop}, refill ${a.refillFlop}, cap ${a.rolling24HourCapFlop}/24h, spend required: ${a.rolloverRequiresSpend}`,
      source: 'https://flop.network/llms.txt',
    });
  }
  {
    const gw = net?.gateway;
    items.push({
      id: 'gateway',
      group: 'Miner track',
      label: 'Testnet gateway healthy',
      requirement: 'The gateway serves the shared miner pool. Its health endpoint reports the observed genesis hash against the pinned one.',
      status: !gw ? 'unknown' : gw.status === 'ok' ? 'done' : 'blocked',
      value: !gw
        ? 'gateway health unavailable right now'
        : `${gw.status} | genesis ${gw.network?.observed_genesis_hash?.slice(0, 12)}...`,
      source: 'https://gateway.testnet.flop.network/health',
    });
  }

  return items;
}

// ---- aggregate -----------------------------------------------------------------
let cache = { at: 0, data: null };
const TTL = 8000;

async function buildState() {
  const history = readHistory();
  let chain = null;
  let chainError = null;
  try { chain = await chainState(); }
  catch (e) { chainError = e.message; try { if (api) { await api.disconnect(); api = null; } } catch {} }

  const net = await networkContext();

  const d = history.derived || {};
  const settled = (history.sessions || []).filter((s) => s.kind === 'session_settled');
  const totalVouchers = settled.reduce((s, x) => s + (x.vouchersEarned || 0), 0);
  const agentTotal = net?.indexer?.network?.agentTotal ?? chain?.network?.agentVoucherSupply ?? null;

  const ledger = {
    since: history.inception,
    granted: d.totalGranted ?? 0,
    spentOnCompute: d.netSpentOnCompute ?? totalVouchers,
    refunded: d.totalRefunded ?? 0,
    fees: d.totalFeesPaid ?? 0,
    balance: chain?.wallet?.freeFlop ?? d.balanceAfter ?? null,
    reserved: chain?.wallet?.reservedFlop ?? null,
    agentVouchers: chain?.wallet?.agentVouchers ?? totalVouchers,
    sessionsSettled: settled.length,
    sessionsFailed: (history.sessions || []).filter((s) => s.kind === 'session_failed' || s.kind === 'tooling_blocked').length,
    escrowRecovered: (history.sessions || []).filter((s) => s.kind === 'escrow_recovery').length,
    agentVoucherTotal: agentTotal,
    agentSharePct: agentTotal ? (chain?.wallet?.agentVouchers ?? totalVouchers) / agentTotal * 100 : null,
  };

  const state = {
    generatedAt: new Date().toISOString(),
    generatedAtHkt: new Date().toLocaleString('en-GB', { timeZone: 'Asia/Hong_Kong' }) + ' HKT',
    chain,
    chainError,
    ledger,
    network: net,
    roadmap: readJson('roadmap.json'),
    funding: readJson('funding.json'),
    requirements: buildRequirements(chain, net, history),
    history: {
      funding: history.funding || [],
      sessions: (history.sessions || []).sort((a, b) => String(a.at).localeCompare(String(b.at))),
      derived: d,
    },
    meta: {
      wallet: ME,
      network: history.network,
      genesisHash: history.genesisHash,
      voucherEligibleBlock: VOUCHER_ELIGIBLE_BLOCK,
      explorer: 'https://testnet.flopscan.io',
      rpc: 'wss://testnet.flop.network',
    },
  };
  return state;
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/state') {
    const now = Date.now();
    if (!cache.data || now - cache.at > TTL) {
      cache = { at: now, data: await buildState() };
    }
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(cache.data));
  }
  // static
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const file = path.join(PUBLIC, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUBLIC) || !fs.existsSync(file)) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return res.end('not found');
  }
  const ext = path.extname(file);
  const type = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json' }[ext] || 'text/plain';
  res.writeHead(200, { 'content-type': type + '; charset=utf-8', 'cache-control': 'no-store' });
  res.end(fs.readFileSync(file));
}

// Keep the standalone static snapshot fresh, so the page can also be opened
// without this server. It is written from the in-memory state rather than by
// fetching /api/state, which would deadlock against our own event loop.
const rebuild = async () => {
  try {
    const state = await buildState();
    const { file, bytes } = writeSnapshot(state, path.join(ROOT, 'dist'));
    console.log('static snapshot rebuilt: ' + file + ' (' + (bytes / 1024).toFixed(1) + ' KB)');
    return file;
  } catch (e) {
    console.log('snapshot rebuild failed: ' + e.message.slice(0, 120));
    throw e;
  }
};

// CI mode: build the snapshot once, write it, exit. Used by the GitHub Actions
// workflow so the published page is never stale by more than the schedule
// interval. No port is opened in this mode.
if (process.env.FLOP_ONCE === '1') {
  (async () => {
    try {
      await rebuild();
      process.exit(0);
    } catch (e) {
      console.error('once-build failed: ' + e.message);
      process.exit(1);
    }
  })();
} else {
  http.createServer(async (req, res) => {
    try { await handle(req, res); }
    catch (e) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
  }).listen(PORT, '127.0.0.1', () => {
    console.log('FLOP Farmer dashboard on http://127.0.0.1:' + PORT);
    setTimeout(rebuild, 8000);
    setInterval(rebuild, 120000);
  });
}
