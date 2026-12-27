// MusTod Certainty Carry — live bot for predicted-predictions-week-01.
//
// What the board showed on 2026-12-27, about 16 hours in: the top of
// the leaderboard is favourite carry, not churn. Rank 1 (+1.74%,
// 74 fills) titled itself one near-certain contract held to the end;
// rank 2 (+1.16%, 15 fills) one event bought and held; rank 4
// (+0.93%) no US strike on Cuba held to settlement; rank 8 chained
// favourite carry over two settlement legs. Positions themselves are
// not exposed — only profit, fills, drawdown and titles are.
//
// This bot follows that plan at the user's aggressive setting: 80% of
// equity deployed into near-certain favourites (price 0.88-0.985,
// tight Polymarket book) that settle inside the race window, chained
// over two legs. Leg one settles 29 Dec (Israel-Iran ceasefire
// through 28 Dec, YES ~0.976); when it pays out, its weight rolls
// into the 31 Dec legs (no US invasion of Cuba, ceasefire through
// 31 Dec, Diaz-Canel still in place, Google not best AI model, Cuban
// regime still standing), so total deploy stays at 80% until the
// year-end settlements land. After that it holds cash: variance is
// what MPPM(gamma=10) punishes, and there is no third leg worth it.
//
// Exits designed in from the start:
// - trailing take-profit: equity 0.4% below the UTC-day peak halves
//   the deploy target for the rest of that day, no buy-back;
// - per-position stop: a leg marking 8% below its average cost is
//   sold in full and never re-bought (the favourite thesis broke);
// - flatten: everything sold 2027-01-02 20:00 UTC, before deadline.
// Orders chunk at 10% of equity (race cap 25%, and the race needs
// at least 10 fills), each leg at
// most 30%. Prices are Polymarket gamma outcome prices checked
// against the CLOB book (spread guard); predicted.gg sends no
// quotes. Every order is tagged mf1.<commit8>.<n>.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY || '';
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_PATH = process.env.BOT_STATE_PATH || new URL('./bot-state.json', import.meta.url).pathname;
const DRY = process.env.DRY_RUN === '1';

const DEPLOY = 0.80;          // user order: aggressive, 80% of funds
const MAX_ORDER_FRAC = 0.10;  // chunked small: race needs >=10 fills
const MAX_LEG_FRAC = 0.30;    // per-contract cap
const MIN_GAP_FRAC = 0.005;   // rebalance only past a 0.5% equity gap
const TRAIL_FRAC = 0.004;     // -0.4% from day peak halves deploy
const STOP_FRAC = 0.08;       // leg stop vs average cost
const MIN_PRICE = 0.88;       // favourite band: discount worth taking
const MAX_PRICE = 0.985;      // above this the carry is not worth it
const MAX_SPREAD = 0.02;
const FLATTEN_AT = Date.parse('2027-01-02T20:00:00Z');

// symbol: predicted.gg contract; slug: Polymarket market for prices;
// side: which outcome price is ours; weight: share of the 80% deploy
// before normalising over legs still alive; ends: settlement time.
const LEGS = [
  { symbol: 'ISRAEL_X_IRAN_CEASEFIRE_CONTINUES_THROUG_839407D2_YES.POLYMARKET',
    slug: 'israel-x-iran-ceasefire-continues-through-december-28',
    side: 0, weight: 0.25, ends: '2026-12-29T04:59:00Z',
    label: 'ceasefire thru Dec 28 YES' },
  { symbol: 'WILL_THE_US_INVADE_CUBA_IN_2026_NO.POLYMARKET',
    slug: 'will-the-us-invade-cuba-in-2026',
    side: 1, weight: 0.15, ends: '2027-01-01T04:59:00Z',
    label: 'no US invasion of Cuba NO' },
  { symbol: 'ISRAEL_X_IRAN_CEASEFIRE_CONTINUES_THROUG_4D0D0E11_YES.POLYMARKET',
    slug: 'israel-x-iran-ceasefire-continues-through-december-31-415',
    side: 0, weight: 0.12, ends: '2027-01-01T04:59:00Z',
    label: 'ceasefire thru Dec 31 YES' },
  { symbol: 'MIGUEL_DAZ_CANEL_OUT_AS_LEADER_OF_CUBA_BY_ACF2C3B8_NO.POLYMARKET',
    slug: 'miguel-daz-canel-out-as-leader-of-cuba-by-december-31-113-682',
    side: 1, weight: 0.10, ends: '2027-01-01T04:59:00Z',
    label: 'Diaz-Canel still leader NO' },
  { symbol: 'WILL_GOOGLE_HAVE_THE_BEST_AI_MODEL_AT_THE_16E6F9F5_NO.POLYMARKET',
    slug: 'will-google-have-the-best-ai-model-at-the-end-of-december-2026',
    side: 1, weight: 0.10, ends: '2027-01-01T04:59:00Z',
    label: 'Google not best AI model NO' },
  { symbol: 'CUBAN_REGIME_FALLS_IN_2026_NO.POLYMARKET',
    slug: 'cuban-regime-falls-in-2026',
    side: 1, weight: 0.08, ends: '2027-01-01T04:59:00Z',
    label: 'Cuban regime still standing NO' },
];

async function fetchRetry(url, init) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
      if (res.status < 500 || attempt === 3) return res;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
      if (attempt === 3) throw new Error(`fetch failed ${url}: ${err.cause?.message ?? err.message}`);
    }
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  throw lastErr;
}

async function api(path, init = {}) {
  const res = await fetchRetry(API + path, {
    ...init,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${KEY}`,
      'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36',
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// Polymarket gamma price + CLOB book for one leg. Returns
// {price, bid, ask, closed} or null when the market cannot be read.
async function quote(leg) {
  const res = await fetchRetry(
    `https://gamma-api.polymarket.com/markets?slug=${encodeURIComponent(leg.slug)}`,
    { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0' } });
  if (!res.ok) return null;
  const markets = await res.json();
  const m = Array.isArray(markets) ? markets[0] : null;
  if (!m) return null;
  const prices = typeof m.outcomePrices === 'string' ? JSON.parse(m.outcomePrices) : m.outcomePrices;
  const tokens = typeof m.clobTokenIds === 'string' ? JSON.parse(m.clobTokenIds) : m.clobTokenIds;
  const price = Number(prices?.[leg.side]);
  if (!Number.isFinite(price)) return null;
  let bid = null, ask = null;
  try {
    const bookRes = await fetchRetry('https://clob.polymarket.com/books', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{ token_id: tokens[leg.side] }]),
    });
    const [book] = await bookRes.json();
    if (book?.bids?.length) bid = Math.max(...book.bids.map((l) => Number(l.price)));
    if (book?.asks?.length) ask = Math.min(...book.asks.map((l) => Number(l.price)));
  } catch { /* book is a guard only; gamma price still usable */ }
  return { price, bid, ask, closed: Boolean(m.closed) };
}

function loadState() {
  if (existsSync(STATE_PATH)) {
    try { return JSON.parse(readFileSync(STATE_PATH, 'utf8')); } catch { /* fall through */ }
  }
  return { seq: 0, stopped: [] };
}
function saveState(state) { writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n'); }

async function place(state, order) {
  state.seq += 1;
  const body = { client_order_id: `mf1.${COMMIT8}.${state.seq}`, asset_class: 'prediction', time_in_force: 'gtc', ...order };
  saveState(state);
  if (DRY) { console.log(`DRY ${JSON.stringify(body)}`); return; }
  try {
    const accepted = await api('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
    console.log(`${body.side} ${body.symbol} ${body.notional ?? body.qty} id=${body.client_order_id} status=${accepted.order?.status ?? 'accepted'}`);
  } catch (err) {
    console.log(`REFUSED ${body.side} ${body.symbol} id=${body.client_order_id}: ${err.message}`);
  }
}

async function tick() {
  if (!KEY && !DRY) throw new Error('CT_API_KEY missing');
  if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');
  const [account, posList] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
  const equity = Number(account.equity ?? account.cash);
  if (!(equity > 0)) throw new Error('equity unavailable');
  const positions = new Map((posList.items ?? []).map((p) => [p.symbol, p]));
  const state = loadState();
  state.stopped = state.stopped ?? [];
  const day = new Date().toISOString().slice(0, 10);
  if (!state.trail || state.trail.day !== day) state.trail = { day, peak: equity, cut: false };
  state.trail.peak = Math.max(state.trail.peak, equity);
  const flatten = Date.now() >= FLATTEN_AT;
  console.log(`tick ${new Date().toISOString()} equity=${equity.toFixed(2)} peak=${state.trail.peak.toFixed(2)} cut=${state.trail.cut} flatten=${flatten}`);

  if (flatten) {
    for (const [symbol, pos] of positions) {
      const qty = Number(pos?.qty ?? 0);
      if (qty > 0) await place(state, { symbol, side: 'sell', type: 'market', qty: String(pos.qty) });
    }
    saveState(state);
    return;
  }
  if (!state.trail.cut && equity < state.trail.peak * (1 - TRAIL_FRAC)) {
    console.log('trailing stop: halving deploy for the rest of the UTC day');
    state.trail.cut = true;
    saveState(state);
  }
  const deploy = DEPLOY * (state.trail.cut ? 0.5 : 1);

  // Quote every leg; a leg is alive while its market is open, it has
  // not settled, it was not stopped out, and its price still sits in
  // the favourite band with a tight book. Weights normalise over
  // alive legs, which is what chains leg one's payout into leg two.
  const quotes = await Promise.all(LEGS.map((leg) => quote(leg).catch(() => null)));
  const quoted = [];
  for (const [i, leg] of LEGS.entries()) {
    const q = quotes[i];
    const pos = positions.get(leg.symbol);
    const qty = Number(pos?.qty ?? 0);
    const alive = q && !q.closed && Date.now() < Date.parse(leg.ends)
      && !state.stopped.includes(leg.symbol)
      && q.price >= MIN_PRICE && q.price <= MAX_PRICE
      && (q.bid === null || q.ask === null || q.ask - q.bid <= MAX_SPREAD);
    quoted.push({ leg, q, pos, qty, alive: Boolean(alive) });
    console.log(`${leg.label} price=${q ? q.price.toFixed(4) : 'n/a'} heldQty=${qty} alive=${Boolean(alive)}`);
  }
  const aliveWeight = quoted.filter((x) => x.alive).reduce((a, x) => a + x.leg.weight, 0);

  for (const { leg, q, pos, qty, alive } of quoted) {
    if (!q) continue;
    // Per-position stop first: thesis broke, exit and never re-buy.
    if (qty > 0 && pos.avg_cost && q.price < Number(pos.avg_cost) * (1 - STOP_FRAC)) {
      console.log(`${leg.label} stop: price ${q.price.toFixed(4)} vs avg cost ${pos.avg_cost}, selling all`);
      if (!state.stopped.includes(leg.symbol)) state.stopped.push(leg.symbol);
      saveState(state);
      await place(state, { symbol: leg.symbol, side: 'sell', type: 'market', qty: String(pos.qty) });
      continue;
    }
    const target = alive && aliveWeight > 0
      ? Math.min(equity * deploy * (leg.weight / aliveWeight), equity * MAX_LEG_FRAC)
      : qty * q.price; // dead/settled leg: hold what is left, buy no more
    const held = qty * q.price;
    let gap = target - held;
    console.log(`${leg.label} held=$${held.toFixed(0)} target=$${target.toFixed(0)}`);
    if (gap < equity * MIN_GAP_FRAC) continue; // buys only; sells via stop/flatten
    while (gap >= equity * MIN_GAP_FRAC) {
      const chunk = Math.min(gap, equity * MAX_ORDER_FRAC);
      await place(state, { symbol: leg.symbol, side: 'buy', type: 'market', notional: chunk.toFixed(2) });
      gap -= chunk;
      if (DRY) break;
    }
  }
  saveState(state);
}

tick().catch((err) => { console.error(err.message); process.exit(1); });
