import type { DataProvider, Instrument } from '../types';
import { binanceProvider, CRYPTO_LIST } from './binance';
import { twelveDataProvider } from './twelvedata';
import { demoProvider } from './demo';

// Order matters: the first provider that supports an instrument serves it.
// Add new feeds (your backend, Polygon/Massive, a broker...) here.
const PROVIDERS: DataProvider[] = [binanceProvider, twelveDataProvider, demoProvider];

export function providerFor(inst: Instrument): DataProvider {
  return PROVIDERS.find((p) => p.supports(inst))!;
}

const fx = (pair: string, name: string): Instrument =>
  ({ id: `FX:${pair}`, symbol: pair, exchange: 'FX', name, type: 'forex' });
const stock = (exchange: string, symbol: string, name: string, type: Instrument['type'] = 'stock'): Instrument =>
  ({ id: `${exchange}:${symbol}`, symbol, exchange, name, type });

/** Built-in catalog. With a Twelve Data key, search reaches every listed stock. */
export const CATALOG: Instrument[] = [
  ...CRYPTO_LIST,
  fx('EUR/USD', 'Euro / US Dollar'), fx('GBP/USD', 'British Pound / US Dollar'),
  fx('USD/JPY', 'US Dollar / Japanese Yen'), fx('AUD/USD', 'Australian Dollar / US Dollar'),
  fx('USD/CHF', 'US Dollar / Swiss Franc'), fx('USD/CAD', 'US Dollar / Canadian Dollar'),
  fx('NZD/USD', 'New Zealand Dollar / US Dollar'), fx('EUR/GBP', 'Euro / British Pound'),
  fx('EUR/JPY', 'Euro / Japanese Yen'), fx('GBP/JPY', 'British Pound / Japanese Yen'),
  fx('XAU/USD', 'Gold / US Dollar'), fx('XAG/USD', 'Silver / US Dollar'),
  stock('NASDAQ', 'AAPL', 'Apple Inc'), stock('NASDAQ', 'MSFT', 'Microsoft Corp'),
  stock('NASDAQ', 'NVDA', 'NVIDIA Corp'), stock('NASDAQ', 'TSLA', 'Tesla Inc'),
  stock('NASDAQ', 'AMZN', 'Amazon.com Inc'), stock('NASDAQ', 'GOOGL', 'Alphabet Inc'),
  stock('NASDAQ', 'META', 'Meta Platforms Inc'), stock('NYSE', 'JPM', 'JPMorgan Chase & Co'),
  stock('NYSE', 'V', 'Visa Inc'), stock('NYSE', 'KO', 'Coca-Cola Co'),
  stock('NASDAQ', 'NDX', 'Nasdaq 100 Index', 'index'), stock('NASDAQ', 'IXIC', 'Nasdaq Composite Index', 'index'),
  stock('NASDAQ', 'QQQ', 'Invesco QQQ Trust (tracks Nasdaq 100)', 'etf'), stock('NYSE', 'SPY', 'SPDR S&P 500 ETF', 'etf'),
];

const byId = new Map(CATALOG.map((i) => [i.id, i]));
const extra = new Map<string, Instrument>();

export function rememberInstrument(inst: Instrument) { if (!byId.has(inst.id)) extra.set(inst.id, inst); }

export function instrumentById(id: string): Instrument {
  const known = byId.get(id) ?? extra.get(id);
  if (known) return known;
  const [exchange, ...rest] = id.split(':');
  const symbol = rest.join(':');
  return { id, symbol, exchange, name: symbol, type: exchange === 'FX' ? 'forex' : exchange === 'BINANCE' ? 'crypto' : 'stock' };
}

export async function searchInstruments(query: string): Promise<Instrument[]> {
  const q = query.trim().toUpperCase();
  const local = CATALOG.filter((i) => i.symbol.toUpperCase().includes(q) || i.name.toUpperCase().includes(q));
  let remote: Instrument[] = [];
  if (q.length >= 2 && twelveDataProvider.supports({ id: '', symbol: '', exchange: 'X', name: '', type: 'stock' })) {
    remote = await twelveDataProvider.search!(q).catch(() => []);
  }
  const seen = new Set<string>();
  return [...local, ...remote].filter((i) => !seen.has(i.id) && seen.add(i.id)).slice(0, 40);
}
