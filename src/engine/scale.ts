// Pure math for the ForexFunView chart engine: no DOM, fully unit-testable.

/** "Nice" round tick values covering [min, max] with roughly `target` ticks. */
export function niceTicks(min: number, max: number, target: number): number[] {
  if (!(max > min) || target < 1) return [];
  const raw = (max - min) / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const ticks: number[] = [];
  // Round to the step's own precision so 0.1 + 0.2 style float noise never shows.
  const decimals = Math.max(0, -Math.floor(Math.log10(step)) + 2);
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) ticks.push(+v.toFixed(decimals));
  return ticks;
}

/** Decimal places that make a tick step readable (step 0.0005 → 4). */
export function stepDecimals(step: number): number {
  if (!(step > 0)) return 2;
  return Math.min(10, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
}

/**
 * Horizontal (time) axis. Bars are laid out by index, evenly spaced, so
 * weekends and closed sessions never leave gaps.
 *
 *   x(i) = width − (lastIndex + rightOffset − i + 0.5) · barSpacing
 */
export class TimeScale {
  barSpacing = 8;
  /** Empty space to the right of the last bar, in bars. */
  rightOffset = 5;
  width = 0;
  count = 0;

  static readonly MIN_SPACING = 0.5;
  static readonly MAX_SPACING = 60;

  get lastIndex() { return this.count - 1; }

  x(i: number) { return this.width - (this.lastIndex + this.rightOffset - i + 0.5) * this.barSpacing; }
  indexAt(x: number) { return this.lastIndex + this.rightOffset + 0.5 - (this.width - x) / this.barSpacing; }

  /** Inclusive index range of bars at least partly on screen, clamped to the data. */
  visibleRange(): [number, number] {
    const from = Math.max(0, Math.floor(this.indexAt(0)));
    const to = Math.min(this.lastIndex, Math.ceil(this.indexAt(this.width)));
    return [from, to];
  }

  fit() {
    if (this.count === 0 || this.width === 0) return;
    this.rightOffset = 3;
    this.barSpacing = clamp(this.width / (this.count + this.rightOffset), TimeScale.MIN_SPACING, TimeScale.MAX_SPACING);
    this.clampOffset();
  }

  /** Drag: positive dx moves the content right (towards older bars). */
  pan(dx: number) {
    this.rightOffset -= dx / this.barSpacing;
    this.clampOffset();
  }

  /** Zoom by `factor` (>1 zooms in) keeping the bar under `anchorX` fixed. */
  zoom(factor: number, anchorX: number) {
    const anchor = this.indexAt(anchorX);
    this.barSpacing = clamp(this.barSpacing * factor, TimeScale.MIN_SPACING, TimeScale.MAX_SPACING);
    this.rightOffset = (this.width - anchorX) / this.barSpacing - this.lastIndex + anchor - 0.5;
    this.clampOffset();
  }

  /** Keep at least a few bars on screen whichever way the user drags. */
  clampOffset() {
    const keep = Math.min(5, Math.max(1, this.count));
    const maxRight = this.width / this.barSpacing - keep;
    const minRight = -(this.count - keep);
    this.rightOffset = clamp(this.rightOffset, Math.min(minRight, maxRight), Math.max(minRight, maxRight));
  }
}

/** Vertical price scale for one pane (or an overlay inside it, e.g. volume). */
export class PriceScale {
  min = 0;
  max = 1;
  top = 0;
  height = 0;
  marginTop = 0.1;
  marginBottom = 0.1;

  setRange(min: number, max: number) {
    if (!Number.isFinite(min) || !Number.isFinite(max)) { min = 0; max = 1; }
    if (max - min < 1e-12) {
      const pad = Math.abs(max) * 0.01 || 1;
      min -= pad; max += pad;
    }
    this.min = min; this.max = max;
  }

  private get inner() { return this.height * (1 - this.marginTop - this.marginBottom); }
  private get innerTop() { return this.top + this.height * this.marginTop; }

  y(p: number) { return this.innerTop + (1 - (p - this.min) / (this.max - this.min)) * this.inner; }
  priceAt(y: number) { return this.min + (1 - (y - this.innerTop) / this.inner) * (this.max - this.min); }

  /** Price range covered by the whole pane height, margins included. */
  fullRange(): [number, number] { return [this.priceAt(this.top + this.height), this.priceAt(this.top)]; }
}

export function clamp(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)); }

/** Weight of a time-axis label at `t` given the previous bar `prev` (local time). Higher = more important. */
export function timeWeight(t: number, prev: number): number {
  const a = new Date(t * 1000), b = new Date(prev * 1000);
  if (a.getFullYear() !== b.getFullYear()) return 6;
  if (a.getMonth() !== b.getMonth()) return 5;
  if (a.getDate() !== b.getDate()) return 4;
  if (a.getHours() % 6 === 0 && a.getHours() !== b.getHours()) return 3;
  if (a.getHours() !== b.getHours()) return 2;
  return a.getMinutes() % 15 === 0 ? 1 : 0;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad2 = (n: number) => String(n).padStart(2, '0');

export function formatTimeLabel(t: number, weight: number): string {
  const d = new Date(t * 1000);
  if (weight >= 6) return String(d.getFullYear());
  if (weight === 5) return MONTHS[d.getMonth()];
  if (weight === 4) return String(d.getDate());
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Crosshair time label: date always, clock time only for intraday bars. */
export function formatCrosshairTime(t: number, stepSeconds: number): string {
  const d = new Date(t * 1000);
  const date = `${d.getDate()} ${MONTHS[d.getMonth()]} '${String(d.getFullYear()).slice(2)}`;
  return stepSeconds >= 86400 ? date : `${date}  ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Choose which bars get time labels: most important first, never closer than `minGap` px. */
export function pickTimeLabels(
  times: number[], from: number, to: number, x: (i: number) => number, minGap: number,
): { index: number; weight: number }[] {
  const cands: { index: number; weight: number; x: number }[] = [];
  for (let i = Math.max(1, from); i <= to; i++) cands.push({ index: i, weight: timeWeight(times[i], times[i - 1]), x: x(i) });
  cands.sort((a, b) => b.weight - a.weight || a.index - b.index);
  const picked: typeof cands = [];
  for (const c of cands) if (picked.every((p) => Math.abs(p.x - c.x) >= minGap)) picked.push(c);
  return picked.sort((a, b) => a.index - b.index).map(({ index, weight }) => ({ index, weight }));
}
