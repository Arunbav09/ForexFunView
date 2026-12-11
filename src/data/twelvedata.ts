import type { AssetClass, Bar, DataProvider, Instrument, Timeframe } from '../types';
import { TIMEFRAME_SECONDS } from '../types';
import { getSettings } from '../settings';
import { RateLimiter, ResponseCache } from './limiter';

// Twelve Data covers forex plus stocks/ETFs/indices on most world exchanges.
// NOTE: for a public release the API key must live on your backend, not in the
// browser. This direct mode is for development.
const REST = 'https://api.twelvedata.com';
const WS = 'wss://ws.twelvedata.com/v1/quotes/price';

// The free Basic plan allows 8 API credits a minute. Set VITE_TWELVEDATA_PER_MIN
// in .env.local to match a paid plan (e.g. 55 on Grow).
const PER_MINUTE = Number(import.meta.env.VITE_TWELVEDATA_PER_MIN) || 8;
const limiter = new RateLimiter(PER_MINUTE, 60_000);
const cache = new ResponseCache();

/** Live polling interval: slower on small plans so the chart never starves the budget. */
const POLL_MS = PER_MINUTE <= 8 ? 30_000 : 10_000;

const INTERVAL: Record<Timeframe, string> = {
  '1m': '1min', '5m': '5min', '15m': '15min', '1h': '1h', '4h': '4h', '1D': '1day', '1W': '1week',
};

const key = () => getSettings().twelveDataKey.trim();

// Master switch: VITE_TWELVEDATA_ENABLED=false in .env.local stops every request,
// even in browsers that saved a key in Settings.
export const TWELVE_DATA_ENABLED = import.meta.env.VITE_TWELVEDATA_ENABLED !== 'false';

/** Twelve Data wants "EUR/USD" for forex and "AAPL" + exchange for stocks. */
function params(inst: Instrument) {
  const p = new URLSearchParams({ symbol: inst.symbol });
  // Forex pairs and indices are looked up by symbol alone.
  if (inst.exchange !== 'FX' && inst.type !== 'index') p.set('exchange', inst.exchange);
  return p;
}

/**
 * Every REST call goes through here: cached for `ttl` ms, identical in-flight
 * requests shared, and paced by the per-minute limiter. A 429 waits for the
 * next minute and retries once.
 */
async function td(path: string, p: URLSearchParams, ttl: number, priority: 'high' | 'low' = 'high') {
  const id = `${path}?${p}`;
  return cache.get(id, ttl, async () => {
    for (let attempt = 0; ; attempt++) {
      await limiter.acquire(priority);
      const res = await fetch(`${REST}/${path}?${p}&apikey=${encodeURIComponent(key())}`);
      const json = await res.json();
      if (json.code === 429 && attempt === 0) { limiter.blockFor(61_000); continue; }
      if (json.status === 'error') throw new Error(`Twelve Data: ${json.message}`);
      return json;
    }
  });
}

interface TDValue { datetime: string; open: string; high: string; low: string; close: string; volume?: string }

export function parseTimeSeries(values: TDValue[]): Bar[] {
  return values
    .map((v) => ({
      // Requested with timezone=UTC, so append Z to parse as UTC.
      time: Math.floor(Date.parse(v.datetime.replace(' ', 'T') + (v.datetime.length > 10 ? 'Z' : 'T00:00:00Z')) / 1000),
      open: +v.open, high: +v.high, low: +v.low, close: +v.close, volume: +(v.volume ?? 0),
    }))
    .sort((a, b) => a.time - b.time);
}

const TYPE_MAP: Record<string, AssetClass> = {
  'Common Stock': 'stock', 'Physical Currency': 'forex', 'ETF': 'etf', 'Index': 'index',
  'Digital Currency': 'crypto', 'Commodity': 'commodity',
};

/** Last candle seen per symbol+timeframe, so live ticks extend it without an extra request. */
const lastBars = new Map<string, Bar>();

export const twelveDataProvider: DataProvider = {
  name: 'Twelve Data',

  supports: (inst) => TWELVE_DATA_ENABLED && inst.exchange !== 'BINANCE' && key().length > 0,

  async history(inst, tf, limit, opts) {
    const p = params(inst);
    p.set('interval', INTERVAL[tf]);
    p.set('outputsize', String(Math.min(limit, 5000)));
    p.set('timezone', 'UTC');
    // Watchlist quotes (daily bars) can be 5 minutes old; chart history 1 minute.
    const ttl = opts?.priority === 'low' ? 300_000 : 60_000;
    const json = await td('time_series', p, ttl, opts?.priority);
    const bars = parseTimeSeries(json.values ?? []);
    if (bars.length) lastBars.set(inst.id + tf, bars[bars.length - 1]);
    return bars;
  },

  subscribe(inst, tf, onBar) {
    // Price ticks are folded into the current candle locally.
    const step = TIMEFRAME_SECONDS[tf];
    let bar: Bar | null = lastBars.get(inst.id + tf) ?? null;
    let closed = false;
    const onPrice = (price: number, ts: number) => {
      if (closed || !Number.isFinite(price)) return;
      const t = Math.floor(ts / step) * step;
      if (!bar || t > bar.time) bar = { time: t, open: price, high: price, low: price, close: price, volume: 0 };
      else bar = { ...bar, high: Math.max(bar.high, price), low: Math.min(bar.low, price), close: price };
      onBar(bar);
    };

    let poll: ReturnType<typeof setInterval> | undefined;
    const startPolling = () => {
      if (poll || closed) return;
      const tick = () => td('price', params(inst), POLL_MS - 1000)
        .then((r) => onPrice(+r.price, Date.now() / 1000))
        .catch(() => { /* keep polling */ });
      poll = setInterval(tick, POLL_MS);
    };

    // WebSocket streaming doesn't use API credits; plans without it fall back to polling.
    const ws = new WebSocket(`${WS}?apikey=${encodeURIComponent(key())}`);
    ws.onopen = () => ws.send(JSON.stringify({
      action: 'subscribe',
      params: { symbols: inst.exchange === 'FX' || inst.type === 'index' ? inst.symbol : `${inst.symbol}:${inst.exchange}` },
    }));
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.event === 'price') onPrice(+m.price, m.timestamp);
      if (m.event === 'subscribe-status' && (m.status !== 'ok' || m.fails?.length)) { ws.close(); startPolling(); }
    };
    ws.onerror = startPolling;
    ws.onclose = startPolling;

    return () => { closed = true; clearInterval(poll); ws.onclose = null; ws.onerror = null; ws.close(); };
  },

  async search(query) {
    if (!query.trim()) return [];
    const p = new URLSearchParams({ symbol: query, outputsize: '30' });
    const json = await td('symbol_search', p, 600_000, 'high');
    return (json.data ?? [])
      .filter((d: { instrument_type: string }) => d.instrument_type !== 'Digital Currency')
      .map((d: { symbol: string; exchange: string; instrument_name: string; instrument_type: string }) => {
        const type = TYPE_MAP[d.instrument_type] ?? 'stock';
        const exchange = type === 'forex' ? 'FX' : d.exchange;
        return { id: `${exchange}:${d.symbol}`, symbol: d.symbol, exchange, name: d.instrument_name, type };
      });
  },
};
