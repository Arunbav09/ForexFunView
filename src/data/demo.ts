import type { Bar, DataProvider, Instrument } from '../types';
import { TIMEFRAME_SECONDS } from '../types';

// Simulated market so the app runs with no API key or network.
// Deterministic per symbol, so the same chart appears on every load.

function rng(seedStr: string) {
  let s = 0;
  for (const c of seedStr) s = (s * 31 + c.charCodeAt(0)) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BASE: Record<string, number> = {
  'EUR/USD': 1.085, 'GBP/USD': 1.27, 'USD/JPY': 151.2, 'AUD/USD': 0.66, 'USD/CHF': 0.88,
  'USD/CAD': 1.36, 'NZD/USD': 0.61, 'XAU/USD': 2650, AAPL: 228, MSFT: 420, NVDA: 140,
  TSLA: 330, AMZN: 205, GOOGL: 170, META: 560, SPY: 595, QQQ: 510, NDX: 20800, IXIC: 19000,
  BTCUSDT: 95000, ETHUSDT: 3400, SOLUSDT: 230, BNBUSDT: 650, XRPUSDT: 1.4, DOGEUSDT: 0.38,
};

function startPrice(inst: Instrument) {
  return BASE[inst.symbol] ?? 10 + rng(inst.symbol)() * 300;
}

export function generateBars(inst: Instrument, step: number, count: number, end = Date.now() / 1000): Bar[] {
  const r = rng(inst.id + step);
  const vol = inst.type === 'forex' ? 0.0015 : 0.012;
  const last = Math.floor(end / step) * step;
  let price = startPrice(inst);
  const bars: Bar[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const open = price;
    const drift = (r() - 0.495) * vol * Math.sqrt(step / 3600);
    const close = open * (1 + drift);
    const wick = Math.abs(drift) * open * (0.3 + r());
    bars.push({
      time: last - i * step,
      open, close,
      high: Math.max(open, close) + wick * r(),
      low: Math.min(open, close) - wick * r(),
      volume: Math.round(1000 + r() * 9000),
    });
    price = close;
  }
  return bars;
}

// Last historical candle per symbol+timeframe, so live ticks continue from it.
const lastBar = new Map<string, Bar>();

export const demoProvider: DataProvider = {
  name: 'Demo (simulated)',
  supports: () => true,

  async history(inst, tf, limit) {
    const bars = generateBars(inst, TIMEFRAME_SECONDS[tf], limit);
    lastBar.set(inst.id + tf, bars[bars.length - 1]);
    return bars;
  },

  subscribe(inst, tf, onBar) {
    const step = TIMEFRAME_SECONDS[tf];
    let bar = lastBar.get(inst.id + tf) ?? generateBars(inst, step, 200).pop()!;
    const r = rng(inst.id + 'live');
    const vol = inst.type === 'forex' ? 0.00008 : 0.0006;
    const id = setInterval(() => {
      const now = Date.now() / 1000;
      const t = Math.floor(now / step) * step;
      const price = bar.close * (1 + (r() - 0.5) * vol);
      bar = t > bar.time
        ? { time: t, open: bar.close, high: price, low: price, close: price, volume: 0 }
        : { ...bar, close: price, high: Math.max(bar.high, price), low: Math.min(bar.low, price), volume: bar.volume + Math.round(r() * 50) };
      onBar(bar);
    }, 1000);
    return () => clearInterval(id);
  },
};
