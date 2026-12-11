import type { Instrument } from './types';

/** Decimal places that suit the instrument (5 for EUR/USD, 3 for USD/JPY, 2 for stocks...). */
export function digitsFor(inst: Instrument, price: number): number {
  if (inst.type === 'forex') return inst.symbol.includes('JPY') ? 3 : price > 100 ? 2 : 5;
  if (price >= 1000) return 2;
  if (price >= 1) return inst.type === 'crypto' ? 3 : 2;
  if (price >= 0.01) return 5;
  return 8;
}
