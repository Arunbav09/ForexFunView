import { describe, expect, it } from 'vitest';
import { bollinger, ema, macd, rsi, sma } from './indicators';
import { parseTimeSeries } from './data/twelvedata';
import { parseKline } from './data/binance';

describe('sma', () => {
  it('averages a rolling window', () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
  });
});

describe('ema', () => {
  it('seeds with SMA then smooths', () => {
    const out = ema([1, 2, 3, 4, 5], 3); // k = 0.5
    expect(out.slice(0, 2)).toEqual([null, null]);
    expect(out[2]).toBeCloseTo(2);
    expect(out[3]).toBeCloseTo(3);
    expect(out[4]).toBeCloseTo(4);
  });
});

describe('rsi', () => {
  it('is 100 for a straight rise and 0 for a straight fall', () => {
    const up = Array.from({ length: 20 }, (_, i) => i);
    expect(rsi(up, 14)[19]).toBe(100);
    expect(rsi(up.slice().reverse(), 14)[19]).toBe(0);
  });
  it('matches a known reference value', () => {
    // Classic Wilder example data (StockCharts): avg gain 0.2386, avg loss 0.1000
    // → RSI 70.46 (StockCharts shows 70.53 because it rounds the averages first).
    const c = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28];
    expect(rsi(c, 14)[14]).toBeCloseTo(70.46, 2);
  });
});

describe('bollinger', () => {
  it('collapses to the mean for flat prices', () => {
    const b = bollinger([5, 5, 5, 5], 2, 2);
    expect(b.upper[3]).toBe(5);
    expect(b.lower[3]).toBe(5);
  });
});

describe('macd', () => {
  it('histogram equals line minus signal', () => {
    const v = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i / 4) * 5);
    const m = macd(v);
    const i = 59;
    expect(m.hist[i]).toBeCloseTo(m.line[i]! - m.signal[i]!);
    expect(m.signal[32]).toBeNull();
    expect(m.signal[33]).not.toBeNull();
  });
});

describe('parsers', () => {
  it('parses Twelve Data rows as UTC, oldest first', () => {
    const bars = parseTimeSeries([
      { datetime: '2026-01-02', open: '2', high: '3', low: '1', close: '2.5' },
      { datetime: '2026-01-01 10:00:00', open: '1', high: '2', low: '0.5', close: '1.5', volume: '9' },
    ]);
    expect(bars[0].time).toBe(Date.UTC(2026, 0, 1, 10) / 1000);
    expect(bars[1].time).toBe(Date.UTC(2026, 0, 2) / 1000);
    expect(bars[0].volume).toBe(9);
  });
  it('parses Binance klines', () => {
    expect(parseKline([1700000000000, '1', '2', '0.5', '1.5', '10'])).toEqual(
      { time: 1700000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 });
  });
});
