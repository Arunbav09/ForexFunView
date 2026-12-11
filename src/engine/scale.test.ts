import { describe, expect, it } from 'vitest';
import { PriceScale, TimeScale, niceTicks, pickTimeLabels, stepDecimals, timeWeight } from './scale';

describe('niceTicks', () => {
  it('picks round steps', () => {
    expect(niceTicks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    expect(niceTicks(1.08123, 1.09877, 4)).toEqual([1.085, 1.09, 1.095]);
  });
  it('has no float noise', () => {
    for (const t of niceTicks(0.1, 0.9, 8)) expect(String(t).length).toBeLessThan(6);
  });
  it('handles empty ranges', () => {
    expect(niceTicks(5, 5, 4)).toEqual([]);
  });
});

describe('stepDecimals', () => {
  it('matches the step size', () => {
    expect(stepDecimals(1000)).toBe(0);
    expect(stepDecimals(0.5)).toBe(1);
    expect(stepDecimals(0.0005)).toBe(4);
  });
});

describe('PriceScale', () => {
  it('maps prices to pixels and back', () => {
    const s = new PriceScale();
    s.top = 0; s.height = 100; s.marginTop = 0; s.marginBottom = 0;
    s.setRange(10, 20);
    expect(s.y(20)).toBe(0);
    expect(s.y(10)).toBe(100);
    expect(s.priceAt(50)).toBeCloseTo(15);
  });
  it('respects margins', () => {
    const s = new PriceScale();
    s.top = 0; s.height = 100; s.marginTop = 0.1; s.marginBottom = 0.1;
    s.setRange(0, 1);
    expect(s.y(1)).toBeCloseTo(10);
    expect(s.y(0)).toBeCloseTo(90);
  });
  it('widens a flat range instead of dividing by zero', () => {
    const s = new PriceScale();
    s.top = 0; s.height = 100;
    s.setRange(5, 5);
    expect(Number.isFinite(s.y(5))).toBe(true);
  });
});

describe('TimeScale', () => {
  const make = () => { const t = new TimeScale(); t.width = 1000; t.count = 500; t.barSpacing = 10; t.rightOffset = 0; return t; };

  it('places the last bar half a bar from the right edge', () => {
    expect(make().x(499)).toBe(995);
  });
  it('inverts x ↔ index', () => {
    const t = make();
    expect(t.indexAt(t.x(420))).toBeCloseTo(420);
  });
  it('reports the visible range', () => {
    expect(make().visibleRange()).toEqual([399, 499]);
  });
  it('pans by whole bars', () => {
    const t = make();
    t.pan(100); // drag right 100px = 10 bars back in time
    expect(t.rightOffset).toBe(-10);
  });
  it('zooms around the anchor', () => {
    const t = make();
    const before = t.indexAt(300);
    t.zoom(2, 300);
    expect(t.barSpacing).toBe(20);
    expect(t.indexAt(300)).toBeCloseTo(before);
  });
  it('fits all bars on screen', () => {
    const t = make();
    t.fit();
    const [from, to] = t.visibleRange();
    expect(from).toBe(0);
    expect(to).toBe(499);
  });
  it('never lets the data scroll fully off screen', () => {
    const t = make();
    t.pan(1e7);
    expect(t.visibleRange()[1]).toBeGreaterThanOrEqual(0);
    t.pan(-1e7);
    expect(t.x(499)).toBeLessThan(t.width);
  });
});

describe('time labels', () => {
  // Mid-November: no daylight-saving change inside the test window.
  const day = (d: number, h = 0) => new Date(2026, 10, d, h).getTime() / 1000;
  it('ranks day changes above hours', () => {
    expect(timeWeight(day(2, 0), day(1, 23))).toBe(4);
    expect(timeWeight(day(1, 7), day(1, 6))).toBe(2);
    expect(timeWeight(new Date(2026, 11, 1).getTime() / 1000, day(30, 23))).toBe(5);
  });
  it('keeps labels apart and prefers important ones', () => {
    const times = Array.from({ length: 48 }, (_, i) => day(15) + i * 3600);
    const picked = pickTimeLabels(times, 0, 47, (i) => i * 10, 60);
    for (let k = 1; k < picked.length; k++) expect((picked[k].index - picked[k - 1].index) * 10).toBeGreaterThanOrEqual(60);
    expect(picked.some((p) => p.index === 24 && p.weight === 4)).toBe(true); // midnight of the 16th
  });
});
