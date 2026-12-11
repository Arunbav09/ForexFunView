import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter, ResponseCache } from './limiter';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('RateLimiter', () => {
  it('lets `limit` requests through, then waits for the window', async () => {
    const rl = new RateLimiter(8, 60_000, Date.now, 0);
    const done: number[] = [];
    for (let i = 0; i < 10; i++) rl.acquire().then(() => done.push(i));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveLength(8);
    await vi.advanceTimersByTimeAsync(59_000);
    expect(done).toHaveLength(8);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(done).toHaveLength(10);
  });

  it('serves high priority before queued low priority', async () => {
    const rl = new RateLimiter(1, 1000, Date.now, 0);
    const order: string[] = [];
    rl.acquire('high').then(() => order.push('first'));
    rl.acquire('low').then(() => order.push('watchlist'));
    rl.acquire('high').then(() => order.push('chart'));
    await vi.advanceTimersByTimeAsync(3000);
    expect(order).toEqual(['first', 'chart', 'watchlist']);
  });

  it('keeps slots free for the chart when the watchlist asks first', async () => {
    const rl = new RateLimiter(8, 60_000); // reserve 3
    let low = 0, high = 0;
    for (let i = 0; i < 8; i++) rl.acquire('low').then(() => low++);
    await vi.advanceTimersByTimeAsync(0);
    expect(low).toBe(5);
    for (let i = 0; i < 3; i++) rl.acquire('high').then(() => high++);
    await vi.advanceTimersByTimeAsync(0);
    expect(high).toBe(3);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(low).toBe(8);
  });

  it('pauses everything after blockFor', async () => {
    const rl = new RateLimiter(100, 60_000);
    rl.blockFor(5000);
    let ok = false;
    rl.acquire().then(() => (ok = true));
    await vi.advanceTimersByTimeAsync(4900);
    expect(ok).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(ok).toBe(true);
  });
});

describe('ResponseCache', () => {
  it('shares in-flight requests and reuses results within the ttl', async () => {
    const c = new ResponseCache();
    const load = vi.fn(async () => 42);
    const [a, b] = await Promise.all([c.get('k', 1000, load), c.get('k', 1000, load)]);
    expect(a).toBe(42); expect(b).toBe(42);
    expect(load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1500);
    await c.get('k', 1000, load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not cache failures', async () => {
    const c = new ResponseCache();
    await expect(c.get('k', 1000, () => Promise.reject(new Error('x')))).rejects.toThrow();
    expect(await c.get('k', 1000, async () => 'ok')).toBe('ok');
  });
});
