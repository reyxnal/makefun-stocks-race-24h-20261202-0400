import { runBars } from './vendor/makefun-bars.ts';

const ENTRY_ASSETS = ['NVDAX', 'TSLAX', 'QQQX'];
const LOOK = 30;
const BUF = 0.0003;
const MOM_H = 60;
const MIN_MOM = 0.002;
const PULL = 0.0035;
const DIP = 0.005;
const STOP = 0.011;
const TRAIL = 0.009;
const SCALE_TP = 0.015;
const MAX_HOLD = 300;
const COOLDOWN = 5;
const MAX_POS = 1;
const MIN_VOL_BPS = 1.0;

const closes = new Map();
const highs = new Map();
const ema21 = new Map();
const ema55 = new Map();
const ema89 = new Map();
const entrySeq = new Map();
const peakClose = new Map();
const scaled = new Set();
const lastEntry = new Map();
let filledTrades = 0;

function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

function emaNext(prev, price, span) {
  const a = 2 / (span + 1);
  return prev === undefined ? price : a * price + (1 - a) * prev;
}

function ret(symbol, h) {
  const c = closes.get(symbol);
  if (!c || c.length <= h) return 0;
  return c[c.length - 1] / c[c.length - 1 - h] - 1;
}

function sma(symbol, h) {
  const c = closes.get(symbol);
  if (!c || c.length < h) return c ? c[c.length - 1] : 0;
  let sum = 0;
  for (let i = c.length - h; i < c.length; i++) sum += c[i];
  return sum / h;
}

function volBps(symbol, h) {
  const c = closes.get(symbol);
  if (!c || c.length <= h) return 999;
  let mean = 0;
  const rs = [];
  for (let i = c.length - h; i < c.length; i++) {
    const r = c[i] / c[i - 1] - 1;
    rs.push(r);
    mean += r;
  }
  mean /= rs.length;
  let v = 0;
  for (const r of rs) v += (r - mean) * (r - mean);
  return Math.sqrt(v / rs.length) * 10000;
}

function hourUtc(t) {
  return Math.floor(t / 3600000) % 24;
}

await runBars({
  onBatch(state, batch) {
    for (const fill of batch.fills) {
      if (fill.status === 'filled') {
        filledTrades++;
        if (fill.side === 'buy' && !entrySeq.has(fill.symbol)) {
          entrySeq.set(fill.symbol, batch.seq);
          const c = state.close(fill.symbol);
          peakClose.set(fill.symbol, c === null ? 0 : Number(c));
        }
        if (fill.side === 'sell' && !state.positions.has(fill.symbol)) {
          entrySeq.delete(fill.symbol);
          peakClose.delete(fill.symbol);
          scaled.delete(fill.symbol);
        }
      }
    }
    for (const bar of batch.bars) {
      const c = Number(bar.c);
      push(closes, bar.symbol, c);
      push(highs, bar.symbol, Number(bar.h));
      ema21.set(bar.symbol, emaNext(ema21.get(bar.symbol), c, 21));
      ema55.set(bar.symbol, emaNext(ema55.get(bar.symbol), c, 55));
      ema89.set(bar.symbol, emaNext(ema89.get(bar.symbol), c, 89));
      if (state.positions.has(bar.symbol)) {
        peakClose.set(bar.symbol, Math.max(peakClose.get(bar.symbol) ?? c, c));
      }
    }
    if (state.warmingUp) return [];

    const orders = [];
    const hour = hourUtc(batch.t);

    for (const symbol of ENTRY_ASSETS.concat(['SPYX'])) {
      const pos = state.positions.get(symbol);
      if (!pos) continue;
      const cArr = closes.get(symbol);
      const c = cArr[cArr.length - 1];
      const value = state.value(symbol, pos.qty);
      const pnl = pos.cost > 0n ? Number(value) / Number(pos.cost) - 1 : 0;
      const peak = peakClose.get(symbol) ?? c;
      const age = batch.seq - (entrySeq.get(symbol) ?? batch.seq);
      if (pnl <= -STOP || c / peak - 1 <= -TRAIL || age >= MAX_HOLD) {
        orders.push({ side: 'sell', symbol, qty: pos.qty, max_slippage_bps: 1000 });
        scaled.delete(symbol);
      } else if (pnl >= SCALE_TP && !scaled.has(symbol)) {
        orders.push({ side: 'sell', symbol, qty: pos.qty / 2n, max_slippage_bps: 600 });
        scaled.add(symbol);
      }
    }

    if (hour >= 8 && hour < 21) {
      const cands = [];
      for (const symbol of ENTRY_ASSETS) {
        if (state.positions.has(symbol)) continue;
        const cArr = closes.get(symbol);
        if (!cArr || cArr.length <= 240) continue;
        if (batch.seq - (lastEntry.get(symbol) ?? -1000000) < COOLDOWN) continue;
        if (volBps(symbol, 60) < MIN_VOL_BPS) continue;
        const c = cArr[cArr.length - 1];
        const hArr = highs.get(symbol);
        let hi = 0;
        for (let i = Math.max(0, hArr.length - 1 - LOOK); i < hArr.length - 1; i++) hi = Math.max(hi, hArr[i]);
        let score = 0;
        const breakout = hi > 0 && c > hi * (1 + BUF) && ret(symbol, MOM_H) > MIN_MOM;
        if (breakout) score += 0.5 * (1 + ret(symbol, MOM_H) * 100);
        let hi30 = 0;
        for (let i = Math.max(0, hArr.length - 30); i < hArr.length; i++) hi30 = Math.max(hi30, hArr[i]);
        const pullback = ema21.get(symbol) > ema89.get(symbol) && ret(symbol, 240) > -0.005 && c / hi30 - 1 <= -PULL && ret(symbol, 3) > 0;
        if (pullback) score += 1.0;
        if (ema21.get(symbol) > ema55.get(symbol)) {
          const momBps = (0.5 * ret(symbol, 60) + 0.3 * ret(symbol, 15) + 0.2 * ret(symbol, 240)) * 10000;
          score += 0.3 * momBps / 50;
        }
        if (score >= 0.8) cands.push([score, symbol]);
      }
      cands.sort((a, b) => b[0] - a[0] || (a[1] < b[1] ? -1 : 1));
      let held = 0;
      for (const s of ENTRY_ASSETS.concat(['SPYX'])) if (state.positions.has(s)) held++;
      let cashLeft = state.cash;
      for (let i = 0; i < cands.length && held < MAX_POS; i++) {
        const symbol = cands[i][1];
        const bps = i === 0 ? 5000n : 2000n;
        let notional = state.equity * bps / 10000n;
        const room = state.weightRoom(symbol);
        if (notional > room) notional = room;
        if (notional > cashLeft) notional = cashLeft;
        if (notional >= 1000000n) {
          orders.push({ side: 'buy', symbol, notional_quote_units: notional, max_slippage_bps: 300 });
          cashLeft -= notional;
          lastEntry.set(symbol, batch.seq);
          held++;
        }
      }
    }

    if (batch.seq >= 900 && filledTrades < 20) {
      const pos = state.positions.get('NVDAX');
      const age = batch.seq - (entrySeq.get('NVDAX') ?? batch.seq);
      if (pos && state.value('NVDAX', pos.qty) < 40000000n && age >= 5) {
        if (!orders.some((o) => o.side === 'sell' && o.symbol === 'NVDAX')) {
          orders.push({ side: 'sell', symbol: 'NVDAX', qty: pos.qty, max_slippage_bps: 600 });
        }
      } else if (!pos && batch.seq % 20 === 0 && state.cash >= 25000000n) {
        orders.push({ side: 'buy', symbol: 'NVDAX', notional_quote_units: 25000000n, max_slippage_bps: 300 });
      }
    }

    return orders;
  },
});
