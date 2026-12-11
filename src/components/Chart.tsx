import { useEffect, useRef, useState } from 'react';
import { createChart, type FFChart, type PriceLine, type Series, type SeriesKind } from '../engine/chart';
import type { Bar } from '../types';
import { bollinger, ema, macd, rsi, sma, toPoints, INDICATORS } from '../indicators';

export const COLORS = {
  bg: '#0e1117', grid: '#1b2130', text: '#9aa4b8', up: '#22c39a', down: '#f0506e',
  accent: '#7c5cff', amber: '#f5a524', cyan: '#36c5f0', pink: '#ff6ac1',
};

interface Props {
  bars: Bar[];
  /** Changes when the symbol or timeframe changes, so the view refits. */
  dataKey: string;
  indicators: string[];
  drawMode: 'none' | 'hline';
  lines: number[];
  onAddLine: (price: number) => void;
  digits: number;
}

type Built = { series: Series<SeriesKind>[]; update: (bars: Bar[]) => void };

function buildIndicators(chart: FFChart, ids: string[]): Built {
  const series: Series<SeriesKind>[] = [];
  const updaters: ((bars: Bar[], closes: number[]) => void)[] = [];
  let pane = 1;
  const line = (color: string, p = 0, width = 2) => {
    const s = chart.addSeries('line', { color, lineWidth: width }, p);
    series.push(s);
    return s;
  };

  for (const id of ids) {
    if (id === 'Volume') {
      const v = chart.addSeries('histogram', { scaleId: 'volume', scaleMargins: { top: 0.82, bottom: 0 } }, 0);
      series.push(v);
      updaters.push((b) => v.setData(b.map((x) => ({ time: x.time, value: x.volume, color: x.close >= x.open ? '#22c39a40' : '#f0506e40' }))));
    } else if (id.startsWith('SMA') || id.startsWith('EMA')) {
      const n = +id.split(' ')[1];
      const s = line(id === 'SMA 200' ? COLORS.pink : id === 'SMA 50' ? COLORS.cyan : COLORS.amber);
      const fn = id.startsWith('SMA') ? sma : ema;
      updaters.push((b, c) => s.setData(toPoints(b, fn(c, n))));
    } else if (id === 'Bollinger Bands') {
      const u = line('#7c5cff99', 0, 1), m = line('#7c5cff', 0, 1), l = line('#7c5cff99', 0, 1);
      updaters.push((b, c) => {
        const bb = bollinger(c);
        u.setData(toPoints(b, bb.upper)); m.setData(toPoints(b, bb.mid)); l.setData(toPoints(b, bb.lower));
      });
    } else if (id === 'RSI 14') {
      const p = pane++;
      const s = line(COLORS.accent, p, 1.5);
      s.createPriceLine({ price: 70, color: '#f0506e80', dashed: true, label: false });
      s.createPriceLine({ price: 30, color: '#22c39a80', dashed: true, label: false });
      updaters.push((b, c) => s.setData(toPoints(b, rsi(c, 14))));
    } else if (id === 'MACD') {
      const p = pane++;
      const h = chart.addSeries('histogram', {}, p);
      series.push(h);
      const ml = line(COLORS.cyan, p, 1), sl = line(COLORS.amber, p, 1);
      updaters.push((b, c) => {
        const m = macd(c);
        h.setData(toPoints(b, m.hist).map((x) => ({ ...x, color: x.value >= 0 ? '#22c39a90' : '#f0506e90' })));
        ml.setData(toPoints(b, m.line)); sl.setData(toPoints(b, m.signal));
      });
    }
  }
  return { series, update: (b) => { const c = b.map((x) => x.close); updaters.forEach((u) => u(b, c)); } };
}

export function Chart({ bars, dataKey, indicators, drawMode, lines, onAddLine, digits }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const chartRef = useRef<FFChart | null>(null);
  const candleRef = useRef<Series<'candle'> | null>(null);
  const builtRef = useRef<Built | null>(null);
  const lastKey = useRef('');
  const [legendTime, setLegendTime] = useState<number | null>(null);
  const barsRef = useRef(bars);
  barsRef.current = bars;
  const drawRef = useRef({ drawMode, onAddLine });
  drawRef.current = { drawMode, onAddLine };

  // Create the chart once per mount.
  useEffect(() => {
    const chart = createChart(el.current!, { background: COLORS.bg, grid: COLORS.grid, text: COLORS.text, up: COLORS.up, down: COLORS.down });
    const candle = chart.addSeries('candle', { lastValue: true });
    chart.onCrosshairMove(setLegendTime);
    chart.onClick(({ price, pane }) => {
      if (drawRef.current.drawMode === 'hline' && pane === 0) drawRef.current.onAddLine(price);
    });
    chartRef.current = chart;
    candleRef.current = candle;
    return () => {
      // Everything created on this chart dies with it; reset so a re-mount
      // (React StrictMode does this in development) starts clean.
      chartRef.current = null;
      candleRef.current = null;
      builtRef.current = null;
      lastKey.current = '';
      chart.destroy();
    };
  }, []);

  // Rebuild indicator series when the selection changes.
  const indKey = INDICATORS.map((i) => i.id).filter((id) => indicators.includes(id)).join('|');
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const built = buildIndicators(chart, indKey ? indKey.split('|') : []);
    built.update(barsRef.current);
    builtRef.current = built;
    return () => {
      if (chartRef.current !== chart) return; // chart already destroyed
      built.series.forEach((s) => chart.removeSeries(s));
      if (builtRef.current === built) builtRef.current = null;
    };
  }, [indKey]);

  // Push data: full reset on a new symbol/timeframe, cheap update on live ticks.
  useEffect(() => {
    const candle = candleRef.current, chart = chartRef.current;
    if (!candle || !chart) return;
    if (candle.options.precision !== digits) candle.applyOptions({ precision: digits });
    const last = bars[bars.length - 1];
    const live = lastKey.current === dataKey && last && candle.data.length > 0 && bars.length - candle.data.length <= 1;
    if (live) candle.update({ ...last });
    else candle.setData(bars);
    builtRef.current?.update(bars);
    if (lastKey.current !== dataKey && bars.length) chart.fitContent();
    lastKey.current = dataKey;
  }, [bars, dataKey, digits]);

  // Horizontal lines drawn by the user.
  useEffect(() => {
    const candle = candleRef.current;
    if (!candle) return;
    const created: PriceLine[] = lines.map((price) => candle.createPriceLine({ price, color: COLORS.amber }));
    return () => {
      if (candleRef.current !== candle) return; // series already destroyed
      created.forEach((l) => candle.removePriceLine(l));
    };
  }, [lines]);

  const shown = (legendTime !== null ? bars.find((b) => b.time === legendTime) : undefined) ?? bars[bars.length - 1];
  const chg = shown ? shown.close - shown.open : 0;
  return (
    <div className="chart-wrap" style={{ cursor: drawMode === 'hline' ? 'crosshair' : undefined }}>
      {shown && (
        <div className="legend">
          {(['open', 'high', 'low', 'close'] as const).map((k) => (
            <span key={k}>{k[0].toUpperCase()} <b className={chg >= 0 ? 'up' : 'down'}>{shown[k].toFixed(digits)}</b></span>
          ))}
          <span className={chg >= 0 ? 'up' : 'down'}>{chg >= 0 ? '+' : ''}{((chg / shown.open) * 100).toFixed(2)}%</span>
          {shown.volume > 0 && <span>Vol <b>{Intl.NumberFormat('en', { notation: 'compact' }).format(shown.volume)}</b></span>}
        </div>
      )}
      <div ref={el} className="chart" />
    </div>
  );
}
