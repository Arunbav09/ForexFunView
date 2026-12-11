// User settings persisted in the browser. Wrapped in try/catch because
// storage can be unavailable (private mode, embedded views).

export interface Settings {
  twelveDataKey: string;
  premium: boolean; // replaced by a real subscription check once billing is wired up
  watchlist: string[];
  lastSymbol: string;
  lastTimeframe: string;
  indicators: string[];
}

const DEFAULTS: Settings = {
  // Set VITE_TWELVEDATA_KEY in .env.local to configure the key without the Settings screen.
  twelveDataKey: import.meta.env.VITE_TWELVEDATA_KEY ?? '',
  premium: false,
  watchlist: ['BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'FX:EUR/USD', 'FX:GBP/USD', 'FX:USD/JPY', 'FX:XAU/USD', 'NASDAQ:NDX', 'NASDAQ:QQQ', 'NASDAQ:AAPL', 'NASDAQ:NVDA', 'NASDAQ:TSLA'],
  lastSymbol: 'BINANCE:BTCUSDT',
  lastTimeframe: '1h',
  indicators: ['EMA 20', 'Volume'],
};

const KEY = 'ffv.settings';
let cache: Settings | null = null;

export function getSettings(): Settings {
  if (cache) return cache;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!saved.twelveDataKey) delete saved.twelveDataKey; // fall back to the .env.local key
    cache = { ...DEFAULTS, ...saved };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache!;
}

export function saveSettings(patch: Partial<Settings>): Settings {
  cache = { ...getSettings(), ...patch };
  // A key that came from .env.local stays there; only keys typed into Settings are saved.
  const toSave = { ...cache, twelveDataKey: cache.twelveDataKey === DEFAULTS.twelveDataKey ? '' : cache.twelveDataKey };
  try { localStorage.setItem(KEY, JSON.stringify(toSave)); } catch { /* in-memory only */ }
  return cache;
}
