// ForexFunView chart engine — a canvas financial chart written from scratch.
// One <canvas>, redrawn on demand (at most once per animation frame).

import {
  PriceScale, TimeScale, clamp, formatCrosshairTime, formatTimeLabel, niceTicks, pickTimeLabels, stepDecimals,
} from './scale';

export interface Theme {
  background: string; grid: string; text: string; axisLine: string; crosshair: string;
  up: string; down: string; font: string; watermark?: string;
}

export const DEFAULT_THEME: Theme = {
  background: '#0e1117', grid: '#1b2130', text: '#9aa4b8', axisLine: '#232b3d', crosshair: '#6b7385',
  up: '#22c39a', down: '#f0506e', font: '11px Inter, system-ui, sans-serif', watermark: 'ForexFunView',
};

export interface CandlePoint { time: number; open: number; high: number; low: number; close: number }
export interface ValuePoint { time: number; value: number; color?: string }
export type SeriesKind = 'candle' | 'line' | 'histogram';
type PointOf<K extends SeriesKind> = K extends 'candle' ? CandlePoint : ValuePoint;

export interface SeriesOptions {
  color?: string;
  lineWidth?: number;
  upColor?: string;
  downColor?: string;
  /** Series sharing a scaleId share a price scale. 'right' is the visible axis. */
  scaleId?: string;
  scaleMargins?: { top: number; bottom: number };
  /** Show a dashed last-price line with an axis label. */
  lastValue?: boolean;
  precision?: number;
}

export interface PriceLineOptions { price: number; color: string; dashed?: boolean; label?: boolean }
export interface PriceLine extends PriceLineOptions { readonly id: number }

let nextId = 1;

export class Series<K extends SeriesKind = SeriesKind> {
  data: PointOf<K>[] = [];
  priceLines: PriceLine[] = [];
  constructor(readonly kind: K, public options: SeriesOptions, readonly pane: number, private onChange: () => void) {}

  setData(data: PointOf<K>[]) { this.data = data.slice().sort((a, b) => a.time - b.time); this.onChange(); }

  /** Replace the last point if it has the same time, otherwise append. Older times are ignored. */
  update(p: PointOf<K>) {
    const last = this.data[this.data.length - 1];
    if (!last || p.time > last.time) this.data.push(p);
    else if (p.time === last.time) this.data[this.data.length - 1] = p;
    else return;
    this.onChange();
  }

  applyOptions(o: Partial<SeriesOptions>) { this.options = { ...this.options, ...o }; this.onChange(); }

  createPriceLine(o: PriceLineOptions): PriceLine {
    const line = { ...o, id: nextId++ };
    this.priceLines.push(line);
    this.onChange();
    return line;
  }

  removePriceLine(line: PriceLine) { this.priceLines = this.priceLines.filter((l) => l.id !== line.id); this.onChange(); }
}

interface PaneLayout { index: number; top: number; height: number; scales: Map<string, PriceScale> }

const AXIS_H = 26;
const MIN_AXIS_W = 56;

export interface ClickInfo { time: number | null; price: number; pane: number }

export class FFChart {
  readonly canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private series: Series[] = [];
  private stretch = new Map<number, number>();
  private ts = new TimeScale();
  private panes: PaneLayout[] = [];
  private w = 0;
  private h = 0;
  private axisW = MIN_AXIS_W;
  private dpr = 1;
  private frame = 0;
  private ro: ResizeObserver;
  private cross: { x: number; y: number } | null = null;
  private crossCbs: ((time: number | null) => void)[] = [];
  private clickCbs: ((c: ClickInfo) => void)[] = [];
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: { x: number; y: number; moved: boolean } | null = null;
  private pinchDist = 0;
  private lastCrossTime: number | null | undefined;
  private wasAtEnd = true;
  private lastCount = 0;

  constructor(private container: HTMLElement, public theme: Theme = DEFAULT_THEME) {
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none', display: 'block' });
    container.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d')!;
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();

    const c = this.canvas;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('pointercancel', this.onUp);
    c.addEventListener('pointerleave', this.onLeave);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    c.addEventListener('dblclick', this.onDblClick);
  }

  // ---------- public API ----------

  addSeries<K extends SeriesKind>(kind: K, options: SeriesOptions = {}, pane = 0): Series<K> {
    const s = new Series(kind, { scaleId: 'right', ...options }, pane, () => this.requestRender());
    this.series.push(s as unknown as Series);
    this.requestRender();
    return s;
  }

  removeSeries(s: Series<SeriesKind>) {
    this.series = this.series.filter((x) => x !== s);
    this.requestRender();
  }

  /** Relative height of a pane (pane 0 holds the price chart). */
  setPaneStretch(pane: number, factor: number) { this.stretch.set(pane, factor); this.requestRender(); }

  fitContent() { this.syncTimeline(); this.ts.fit(); this.requestRender(); }

  onCrosshairMove(cb: (time: number | null) => void) { this.crossCbs.push(cb); }
  onClick(cb: (c: ClickInfo) => void) { this.clickCbs.push(cb); }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    this.canvas.remove();
    this.crossCbs = []; this.clickCbs = [];
  }

  // ---------- timeline ----------

  /** The main series (first candle series, else the longest) defines bar positions. */
  private master(): Series | undefined {
    return this.series.find((s) => s.kind === 'candle') ?? [...this.series].sort((a, b) => b.data.length - a.data.length)[0];
  }

  private times: number[] = [];
  private timeIndex = new Map<number, number>();

  private syncTimeline() {
    const m = this.master();
    const times = m ? m.data.map((p) => p.time) : [];
    const count = times.length;
    // Follow new bars when the user is looking at the latest data.
    if (count > this.lastCount && this.lastCount > 0 && !this.wasAtEnd) this.ts.rightOffset -= count - this.lastCount;
    this.times = times;
    this.timeIndex = new Map(times.map((t, i) => [t, i]));
    this.ts.count = count;
    this.lastCount = count;
  }

  private stepSeconds() {
    const t = this.times;
    if (t.length < 2) return 60;
    const diffs: number[] = [];
    for (let i = Math.max(1, t.length - 20); i < t.length; i++) diffs.push(t[i] - t[i - 1]);
    return diffs.sort((a, b) => a - b)[Math.floor(diffs.length / 2)];
  }

  // ---------- layout & rendering ----------

  private resize() {
    const r = this.container.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = Math.max(0, Math.floor(r.width));
    this.h = Math.max(0, Math.floor(r.height));
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.render();
  }

  requestRender() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); });
  }

  private layout() {
    const ids = [...new Set([0, ...this.series.map((s) => s.pane)])].sort((a, b) => a - b);
    const plotH = Math.max(0, this.h - AXIS_H);
    const total = ids.reduce((a, id) => a + (this.stretch.get(id) ?? (id === 0 ? 3 : 1)), 0);
    let top = 0;
    const old = new Map(this.panes.map((p) => [p.index, p]));
    this.panes = ids.map((id, n) => {
      const height = n === ids.length - 1 ? plotH - top : Math.round((plotH * (this.stretch.get(id) ?? (id === 0 ? 3 : 1))) / total);
      const p: PaneLayout = { index: id, top, height, scales: old.get(id)?.scales ?? new Map() };
      top += height;
      return p;
    });
  }

  private scaleFor(pane: PaneLayout, s: Series): PriceScale {
    const id = s.options.scaleId ?? 'right';
    let sc = pane.scales.get(id);
    if (!sc) { sc = new PriceScale(); pane.scales.set(id, sc); }
    return sc;
  }

  private autoscale(from: number, to: number) {
    for (const pane of this.panes) {
      const ranges = new Map<string, [number, number]>();
      for (const s of this.series) {
        if (s.pane !== pane.index) continue;
        const id = s.options.scaleId ?? 'right';
        const sc = this.scaleFor(pane, s);
        const m = s.options.scaleMargins ?? (s.kind === 'histogram' && id !== 'right' ? { top: 0.8, bottom: 0 } : { top: 0.1, bottom: 0.08 });
        sc.marginTop = m.top; sc.marginBottom = m.bottom;
        sc.top = pane.top; sc.height = pane.height;
        let [lo, hi] = ranges.get(id) ?? [Infinity, -Infinity];
        for (const p of this.visiblePoints(s, from, to)) {
          if (s.kind === 'candle') { const c = p as CandlePoint; lo = Math.min(lo, c.low); hi = Math.max(hi, c.high); }
          else { const v = (p as ValuePoint).value; lo = Math.min(lo, v); hi = Math.max(hi, v); }
        }
        if (s.kind === 'histogram' && lo !== Infinity) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
        ranges.set(id, [lo, hi]);
      }
      for (const [id, [lo, hi]] of ranges) pane.scales.get(id)!.setRange(lo, hi);
    }
  }

  /** Points of `s` whose bar index is within [from, to], paired with that index. */
  private *visiblePoints(s: Series, from: number, to: number): Generator<CandlePoint | ValuePoint> {
    for (const [p] of this.indexed(s, from, to)) yield p;
  }

  private *indexed(s: Series, from: number, to: number): Generator<[CandlePoint | ValuePoint, number]> {
    const data = s.data as (CandlePoint | ValuePoint)[];
    if (!data.length || from > to) return;
    const fromT = this.times[from], toT = this.times[to];
    // Binary search for the first point at or after the first visible time.
    let lo = 0, hi = data.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (data[mid].time < fromT) lo = mid + 1; else hi = mid; }
    for (let k = lo; k < data.length && data[k].time <= toT; k++) {
      const i = this.timeIndex.get(data[k].time);
      if (i !== undefined) yield [data[k], i];
    }
  }

  private render() {
    const { ctx, theme } = this;
    if (!this.w || !this.h) return;
    this.syncTimeline();
    this.layout();
    const ts = this.ts;

    // Axis width follows the widest price label.
    ctx.font = theme.font;
    const main = this.mainSeries();
    const prec = main?.options.precision ?? 2;
    const sample = main && main.data.length ? this.valueOf(main.data[main.data.length - 1]) : 0;
    this.axisW = Math.max(MIN_AXIS_W, Math.ceil(ctx.measureText(sample.toFixed(prec)).width) + 18);
    ts.width = Math.max(0, this.w - this.axisW);
    ts.clampOffset();
    this.wasAtEnd = ts.indexAt(ts.width) >= ts.lastIndex;

    const [from, to] = ts.visibleRange();
    this.autoscale(from, to);

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, this.w, this.h);

    const timeLabels = this.times.length ? pickTimeLabels(this.times, from, to, (i) => ts.x(i), 80) : [];

    for (const pane of this.panes) {
      ctx.save();
      ctx.beginPath(); ctx.rect(0, pane.top, ts.width, pane.height); ctx.clip();
      // Grid.
      ctx.strokeStyle = theme.grid; ctx.lineWidth = 1;
      ctx.beginPath();
      for (const l of timeLabels) { const x = this.crisp(ts.x(l.index)); ctx.moveTo(x, pane.top); ctx.lineTo(x, pane.top + pane.height); }
      const right = pane.scales.get('right');
      if (right) for (const t of this.priceTicks(right)) { const y = this.crisp(right.y(t)); ctx.moveTo(0, y); ctx.lineTo(ts.width, y); }
      ctx.stroke();
      if (pane.index === 0 && theme.watermark) {
        ctx.fillStyle = theme.text + '33'; ctx.font = `600 13px ${theme.font.split(' ').slice(1).join(' ')}`;
        ctx.textBaseline = 'bottom'; ctx.textAlign = 'left';
        ctx.fillText(theme.watermark, 10, pane.top + pane.height - 8);
        ctx.font = theme.font;
      }
      // Series: histograms underneath, then candles, then lines.
      const order: SeriesKind[] = ['histogram', 'candle', 'line'];
      for (const kind of order) for (const s of this.series) if (s.pane === pane.index && s.kind === kind) this.drawSeries(s, pane, from, to);
      // Price lines and last-value lines.
      for (const s of this.series) {
        if (s.pane !== pane.index) continue;
        const sc = this.scaleFor(pane, s);
        for (const l of s.priceLines) this.hLine(sc.y(l.price), l.color, l.dashed ?? false);
        const last = s.data[s.data.length - 1];
        if (s.options.lastValue && last) this.hLine(sc.y(this.valueOf(last)), this.lastColor(s), true);
      }
      ctx.restore();
      if (pane.index !== this.panes[0].index) {
        ctx.fillStyle = theme.axisLine; ctx.fillRect(0, pane.top, this.w, 1);
      }
    }

    this.drawPriceAxis();
    this.drawTimeAxis(timeLabels);
    this.drawCrosshair();
    this.emitCrosshair();
  }

  private mainSeries() { return this.series.find((s) => s.pane === 0 && s.kind === 'candle') ?? this.series.find((s) => s.pane === 0); }

  private valueOf(p: CandlePoint | ValuePoint) { return 'close' in p ? p.close : p.value; }

  private lastColor(s: Series) {
    const last = s.data[s.data.length - 1];
    if (s.kind === 'candle' && last) { const c = last as CandlePoint; return c.close >= c.open ? (s.options.upColor ?? this.theme.up) : (s.options.downColor ?? this.theme.down); }
    return s.options.color ?? this.theme.text;
  }

  private priceTicks(sc: PriceScale) {
    const [lo, hi] = sc.fullRange();
    return niceTicks(lo, hi, Math.max(2, Math.floor(sc.height / 45)));
  }

  /** Snap a 1px line to the device pixel grid so it stays sharp. */
  private crisp(v: number) { return (Math.round(v * this.dpr) + 0.5) / this.dpr; }

  private hLine(y: number, color: string, dashed: boolean) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = color; ctx.lineWidth = 1;
    if (dashed) ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(0, this.crisp(y)); ctx.lineTo(this.ts.width, this.crisp(y)); ctx.stroke();
    ctx.restore();
  }

  private drawSeries(s: Series, pane: PaneLayout, from: number, to: number) {
    const { ctx, ts } = this;
    const sc = this.scaleFor(pane, s);
    const bw = ts.barSpacing;
    const body = Math.max(1, Math.floor(bw * 0.72));
    // Draw one bar beyond each edge so lines don't stop short of the border.
    const a = Math.max(0, from - 1), b = Math.min(ts.lastIndex, to + 1);

    if (s.kind === 'candle') {
      const up = s.options.upColor ?? this.theme.up, down = s.options.downColor ?? this.theme.down;
      for (const color of [up, down]) {
        ctx.fillStyle = color;
        for (const [p, i] of this.indexed(s, a, b)) {
          const c = p as CandlePoint;
          if ((c.close >= c.open ? up : down) !== color) continue;
          const x = ts.x(i);
          const wickX = Math.round((x - 0.5) * this.dpr) / this.dpr;
          const yH = sc.y(c.high), yL = sc.y(c.low);
          ctx.fillRect(wickX, yH, Math.max(1 / this.dpr, 1), Math.max(1 / this.dpr, yL - yH));
          if (body >= 3) {
            const yO = sc.y(c.open), yC = sc.y(c.close);
            const top = Math.min(yO, yC), h = Math.max(1, Math.abs(yC - yO));
            const left = Math.round((x - body / 2) * this.dpr) / this.dpr;
            ctx.fillRect(left, top, body, h);
          }
        }
      }
    } else if (s.kind === 'histogram') {
      const base = sc.y(0);
      for (const [p, i] of this.indexed(s, a, b)) {
        const v = p as ValuePoint;
        ctx.fillStyle = v.color ?? s.options.color ?? this.theme.text;
        const x = ts.x(i), y = sc.y(v.value);
        const left = Math.round((x - body / 2) * this.dpr) / this.dpr;
        ctx.fillRect(left, Math.min(y, base), Math.max(1, body), Math.max(1, Math.abs(base - y)));
      }
    } else {
      ctx.strokeStyle = s.options.color ?? this.theme.text;
      ctx.lineWidth = s.options.lineWidth ?? 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      let started = false;
      for (const [p, i] of this.indexed(s, a, b)) {
        const x = ts.x(i), y = sc.y((p as ValuePoint).value);
        if (started) ctx.lineTo(x, y); else { ctx.moveTo(x, y); started = true; }
      }
      ctx.stroke();
    }
  }

  private axisLabel(y: number, text: string, bg: string, fg = '#fff') {
    const { ctx } = this;
    const h = 18;
    const top = clamp(y - h / 2, 0, this.h - AXIS_H - h);
    ctx.fillStyle = bg;
    ctx.fillRect(this.w - this.axisW + 1, top, this.axisW - 1, h);
    ctx.fillStyle = fg; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(text, this.w - this.axisW + 7, top + h / 2 + 0.5);
  }

  private drawPriceAxis() {
    const { ctx, theme } = this;
    const x0 = this.w - this.axisW;
    ctx.fillStyle = theme.background; ctx.fillRect(x0, 0, this.axisW, this.h);
    ctx.fillStyle = theme.axisLine; ctx.fillRect(x0, 0, 1, this.h);
    ctx.font = theme.font; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';

    for (const pane of this.panes) {
      const right = pane.scales.get('right');
      if (!right) continue;
      const ticks = this.priceTicks(right);
      const step = ticks.length > 1 ? ticks[1] - ticks[0] : 1;
      const dec = stepDecimals(step);
      // Labels drawn over the ticks (price lines, last value) hide ticks underneath.
      const taken: number[] = [];
      for (const s of this.series) {
        if (s.pane !== pane.index || (s.options.scaleId ?? 'right') !== 'right') continue;
        const sc = this.scaleFor(pane, s);
        for (const l of s.priceLines) if (l.label !== false) taken.push(sc.y(l.price));
        const last = s.data[s.data.length - 1];
        if (s.options.lastValue && last) taken.push(sc.y(this.valueOf(last)));
      }
      ctx.fillStyle = theme.text;
      for (const t of ticks) {
        const y = right.y(t);
        if (y < pane.top + 8 || y > pane.top + pane.height - 8) continue;
        if (taken.some((ty) => Math.abs(ty - y) < 14)) continue;
        ctx.fillText(t.toFixed(dec), x0 + 7, y);
      }
      // Price line and last value labels sit on top of the ticks.
      for (const s of this.series) {
        if (s.pane !== pane.index) continue;
        const sc = this.scaleFor(pane, s);
        if ((s.options.scaleId ?? 'right') !== 'right') continue;
        const p = s.options.precision ?? 2;
        for (const l of s.priceLines) if (l.label !== false) this.axisLabel(sc.y(l.price), l.price.toFixed(p), l.color, '#111');
        const last = s.data[s.data.length - 1];
        if (s.options.lastValue && last) this.axisLabel(sc.y(this.valueOf(last)), this.valueOf(last).toFixed(p), this.lastColor(s));
      }
    }
  }

  private drawTimeAxis(labels: { index: number; weight: number }[]) {
    const { ctx, theme, ts } = this;
    const y0 = this.h - AXIS_H;
    ctx.fillStyle = theme.background; ctx.fillRect(0, y0, this.w, AXIS_H);
    ctx.fillStyle = theme.axisLine; ctx.fillRect(0, y0, this.w, 1);
    ctx.font = theme.font; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const l of labels) {
      const x = ts.x(l.index);
      if (x < 15 || x > ts.width - 15) continue;
      ctx.fillStyle = l.weight >= 4 ? '#c9d1e0' : theme.text;
      ctx.fillText(formatTimeLabel(this.times[l.index], l.weight), x, y0 + AXIS_H / 2);
    }
  }

  private crossIndex(): number | null {
    if (!this.cross || !this.times.length) return null;
    return clamp(Math.round(this.ts.indexAt(this.cross.x)), 0, this.ts.lastIndex);
  }

  private drawCrosshair() {
    const c = this.cross, i = this.crossIndex();
    if (!c || i === null || c.x > this.ts.width || c.y > this.h - AXIS_H) return;
    const { ctx, theme, ts } = this;
    const x = this.crisp(ts.x(i)), y = this.crisp(c.y);
    ctx.save();
    ctx.strokeStyle = theme.crosshair; ctx.setLineDash([4, 4]); ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.h - AXIS_H); ctx.moveTo(0, y); ctx.lineTo(ts.width, y); ctx.stroke();
    ctx.restore();
    // Price label for the pane under the cursor.
    const pane = this.paneAt(c.y);
    const sc = pane?.scales.get('right');
    if (pane && sc) {
      const p = pane.index === 0 ? (this.mainSeries()?.options.precision ?? 2) : 2;
      this.axisLabel(c.y, sc.priceAt(c.y).toFixed(p), '#2a3245');
    }
    // Time label.
    const text = formatCrosshairTime(this.times[i], this.stepSeconds());
    ctx.font = theme.font;
    const tw = ctx.measureText(text).width + 16;
    const lx = clamp(ts.x(i) - tw / 2, 0, ts.width - tw);
    ctx.fillStyle = '#2a3245'; ctx.fillRect(lx, this.h - AXIS_H + 1, tw, AXIS_H - 1);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, lx + tw / 2, this.h - AXIS_H / 2);
  }

  private emitCrosshair() {
    const i = this.crossIndex();
    const t = i === null || !this.cross || this.cross.x > this.ts.width ? null : this.times[i];
    if (t === this.lastCrossTime) return;
    this.lastCrossTime = t;
    this.crossCbs.forEach((cb) => cb(t));
  }

  private paneAt(y: number) { return this.panes.find((p) => y >= p.top && y < p.top + p.height); }

  // ---------- interaction ----------

  private pos(e: PointerEvent | WheelEvent | MouseEvent) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent) => {
    const p = this.pos(e);
    this.pointers.set(e.pointerId, p);
    this.canvas.setPointerCapture(e.pointerId);
    if (this.pointers.size === 1) this.drag = { ...p, moved: false };
    if (this.pointers.size === 2) { this.pinchDist = this.pinchDistance(); this.drag = null; }
  };

  private onMove = (e: PointerEvent) => {
    const p = this.pos(e);
    const prev = this.pointers.get(e.pointerId);
    if (prev) this.pointers.set(e.pointerId, p);

    if (this.pointers.size === 2) {
      const d = this.pinchDistance();
      if (this.pinchDist > 0 && d > 0) {
        const [a, b] = [...this.pointers.values()];
        this.ts.zoom(d / this.pinchDist, (a.x + b.x) / 2);
        this.pinchDist = d;
      }
      this.cross = null;
    } else if (this.drag && prev) {
      if (Math.abs(p.x - this.drag.x) + Math.abs(p.y - this.drag.y) > 4) this.drag.moved = true;
      if (this.drag.moved) this.ts.pan(p.x - prev.x);
      this.cross = e.pointerType === 'mouse' ? p : null;
    } else {
      this.cross = p;
    }
    this.canvas.style.cursor = p.x > this.ts.width ? 'ns-resize' : this.drag?.moved ? 'grabbing' : 'crosshair';
    this.requestRender();
  };

  private onUp = (e: PointerEvent) => {
    const p = this.pos(e);
    if (this.drag && !this.drag.moved && this.pointers.size === 1 && p.x <= this.ts.width && p.y < this.h - AXIS_H) {
      const pane = this.paneAt(p.y);
      const sc = pane?.scales.get('right');
      const i = clamp(Math.round(this.ts.indexAt(p.x)), 0, Math.max(0, this.ts.lastIndex));
      if (pane && sc) this.clickCbs.forEach((cb) => cb({ time: this.times[i] ?? null, price: sc.priceAt(p.y), pane: pane.index }));
      // A tap on touch screens also shows the crosshair.
      if (e.pointerType !== 'mouse') this.cross = p;
    }
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) this.drag = null;
    this.pinchDist = 0;
    this.requestRender();
  };

  private onLeave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    this.cross = null;
    this.requestRender();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = this.pos(e);
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) this.ts.pan(-(e.deltaX || e.deltaY));
    else this.ts.zoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), Math.min(p.x, this.ts.width));
    this.requestRender();
  };

  private onDblClick = () => this.fitContent();

  private pinchDistance() {
    const [a, b] = [...this.pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }
}

export function createChart(container: HTMLElement, theme?: Partial<Theme>) {
  return new FFChart(container, { ...DEFAULT_THEME, ...theme });
}
