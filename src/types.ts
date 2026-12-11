export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1D' | '1W';

export const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1D', '1W'];

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
  '1W': 604800,
};

/** One OHLCV candle. `time` is a UTC unix timestamp in seconds (bar open). */
export interface Bar {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type AssetClass = 'crypto' | 'forex' | 'stock' | 'index' | 'etf' | 'commodity';

/**
 * A tradable instrument. `id` is "PROVIDER_PREFIX:SYMBOL", e.g.
 * "BINANCE:BTCUSDT", "FX:EUR/USD", "NASDAQ:AAPL".
 */
export interface Instrument {
  id: string;
  symbol: string;
  exchange: string;
  name: string;
  type: AssetClass;
}

export type Unsubscribe = () => void;

/** Every market data source implements this, so feeds can be swapped freely. */
export interface DataProvider {
  name: string;
  /** True when the provider can serve this instrument. */
  supports(inst: Instrument): boolean;
  /** `priority: 'low'` marks background requests (watchlist quotes) that may wait behind the chart. */
  history(inst: Instrument, tf: Timeframe, limit: number, opts?: { priority?: 'high' | 'low' }): Promise<Bar[]>;
  /** Calls onBar with the updated (or a new) last candle as prices stream in. */
  subscribe(inst: Instrument, tf: Timeframe, onBar: (bar: Bar) => void): Unsubscribe;
  search?(query: string): Promise<Instrument[]>;
}
