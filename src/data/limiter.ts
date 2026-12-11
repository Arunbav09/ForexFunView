// Request budgeting for metered market-data APIs.

type Priority = 'high' | 'low';

/**
 * Sliding-window rate limiter: at most `limit` acquisitions per `windowMs`.
 * Waiters are served high priority first, then in arrival order, and low
 * priority may only use `limit − reserve` of the window, so the chart always
 * has room even when the watchlist asks first.
 */
export class RateLimiter {
  private stamps: number[] = [];
  private queue: { priority: Priority; resolve: () => void }[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private blockedUntil = 0;

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private now: () => number = Date.now,
    readonly reserve = Math.min(3, Math.max(0, limit - 1)),
  ) {}

  acquire(priority: Priority = 'high'): Promise<void> {
    return new Promise((resolve) => {
      const item = { priority, resolve };
      // High-priority requests jump ahead of every queued low-priority one.
      const at = priority === 'high' ? this.queue.findIndex((q) => q.priority === 'low') : -1;
      if (at === -1) this.queue.push(item); else this.queue.splice(at, 0, item);
      this.pump();
    });
  }

  /** Stop issuing requests for `ms` (e.g. after the server says the budget is spent). */
  blockFor(ms: number) {
    this.blockedUntil = Math.max(this.blockedUntil, this.now() + ms);
  }

  get pending() { return this.queue.length; }

  private pump() {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (;;) {
      if (!this.queue.length) return;
      const now = this.now();
      this.stamps = this.stamps.filter((t) => now - t < this.windowMs);
      const cap = this.queue[0].priority === 'low' ? this.limit - this.reserve : this.limit;
      let wait = this.blockedUntil - now;
      // stamps are oldest-first; the slot frees when stamps[length − cap] leaves the window.
      if (wait <= 0 && this.stamps.length >= cap) wait = this.stamps[this.stamps.length - cap] + this.windowMs - now;
      if (wait > 0) { this.timer = setTimeout(() => this.pump(), wait + 20); return; }
      this.stamps.push(now);
      this.queue.shift()!.resolve();
    }
  }
}

/** Caches promises by key for `ttl` ms; concurrent identical requests share one promise. Failures aren't cached. */
export class ResponseCache {
  private entries = new Map<string, { at: number; value: Promise<unknown> }>();

  constructor(private now: () => number = Date.now) {}

  get<T>(id: string, ttl: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(id);
    if (hit && this.now() - hit.at < ttl) return hit.value as Promise<T>;
    const value = load();
    this.entries.set(id, { at: this.now(), value });
    value.catch(() => { if (this.entries.get(id)?.value === value) this.entries.delete(id); });
    return value;
  }
}
