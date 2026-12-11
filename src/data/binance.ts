import type { Bar, DataProvider, Instrument, Timeframe } from '../types';

// Binance's public market-data mirrors: no API key, CORS-enabled, and
// reachable from regions where binance.com itself is blocked.
const REST = 'https://data-api.binance.vision/api/v3';
const WS = 'wss://data-stream.binance.vision/ws';

const INTERVAL: Record<Timeframe, string> = {
  '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1D': '1d', '1W': '1w',
};

type RawKline = [number, string, string, string, string, string, ...unknown[]];

export function parseKline(k: RawKline): Bar {
  return {
    time: Math.floor(k[0] / 1000),
    open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5],
  };
}

export const binanceProvider: DataProvider = {
  name: 'Binance',

  supports: (inst) => inst.exchange === 'BINANCE',

  async history(inst, tf, limit) {
    const url = `${REST}/klines?symbol=${inst.symbol}&interval=${INTERVAL[tf]}&limit=${Math.min(limit, 1000)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Binance ${res.status}: ${await res.text()}`);
    return ((await res.json()) as RawKline[]).map(parseKline);
  },

  subscribe(inst, tf, onBar) {
    let ws: WebSocket | null = null;
    let closed = false;
    let gotMessage = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;

    // Fallback when WebSockets are blocked (firewalls, proxies, some embedded
    // browsers): fetch the latest candle over plain HTTPS every 3 seconds.
    const startPolling = () => {
      if (poll || closed) return;
      const tick = async () => {
        try {
          const res = await fetch(`${REST}/klines?symbol=${inst.symbol}&interval=${INTERVAL[tf]}&limit=1`);
          if (res.ok) {
            const [k] = (await res.json()) as RawKline[];
            if (k && !closed) onBar(parseKline(k));
          }
        } catch { /* try again next tick */ }
      };
      tick();
      poll = setInterval(tick, 3000);
    };

    const connect = () => {
      ws = new WebSocket(`${WS}/${inst.symbol.toLowerCase()}@kline_${INTERVAL[tf]}`);
      ws.onmessage = (ev) => {
        gotMessage = true;
        failures = 0;
        const k = JSON.parse(ev.data).k;
        if (!k) return;
        onBar({ time: Math.floor(k.t / 1000), open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v });
      };
      ws.onclose = () => {
        if (closed) return;
        // Never got data, or keeps dropping: switch to polling for good.
        if (!gotMessage || ++failures >= 3) startPolling();
        else retry = setTimeout(connect, 3000);
      };
    };
    connect();

    return () => { closed = true; clearTimeout(retry); clearInterval(poll); if (ws) { ws.onclose = null; ws.close(); } };
  },

  async search(query) {
    const q = query.trim().toUpperCase();
    if (!q) return [];
    return CRYPTO_LIST.filter((i) => i.symbol.includes(q) || i.name.toUpperCase().includes(q));
  },
};

const crypto = (symbol: string, name: string): Instrument =>
  ({ id: `BINANCE:${symbol}`, symbol, exchange: 'BINANCE', name, type: 'crypto' });

export const CRYPTO_LIST: Instrument[] = [
  crypto('BTCUSDT', 'Bitcoin / Tether'),
  crypto('ETHUSDT', 'Ethereum / Tether'),
  crypto('SOLUSDT', 'Solana / Tether'),
  crypto('BNBUSDT', 'BNB / Tether'),
  crypto('XRPUSDT', 'XRP / Tether'),
  crypto('ADAUSDT', 'Cardano / Tether'),
  crypto('DOGEUSDT', 'Dogecoin / Tether'),
  crypto('AVAXUSDT', 'Avalanche / Tether'),
  crypto('LINKUSDT', 'Chainlink / Tether'),
  crypto('DOTUSDT', 'Polkadot / Tether'),
  crypto('LTCUSDT', 'Litecoin / Tether'),
  crypto('TRXUSDT', 'TRON / Tether'),
];
