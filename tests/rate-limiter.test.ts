import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimiter, withRateLimit } from '../src/utils/rate-limiter.js';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Start acquire() and report whether it has finished */
const track = (limiter: RateLimiter, tokens?: number) => {
  const state = { done: false };
  void limiter.acquire(tokens).then(() => { state.done = true; });
  return state;
};
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('RateLimiter', () => {
  it('records each request and frees the slot on release', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 10, maxTokensPerMinute: 1000 });
    await limiter.acquire(300);
    expect(limiter.getStatus()).toEqual({
      activeRequests: 1, requestsInWindow: 1, tokensInWindow: 300, availableRequests: 9, availableTokens: 700
    });
    limiter.release(500);
    expect(limiter.getStatus()).toMatchObject({ activeRequests: 0, requestsInWindow: 1, tokensInWindow: 500 });
  });

  it('checks each of the three limits', async () => {
    const concurrent = new RateLimiter({ maxConcurrent: 1 });
    await concurrent.acquire(1);
    expect(concurrent.canProceed(1)).toBe(false);
    concurrent.release();
    expect(concurrent.canProceed(1)).toBe(true);

    const requests = new RateLimiter({ maxRequestsPerMinute: 1 });
    await requests.acquire(1);
    requests.release();
    expect(requests.canProceed(1)).toBe(false);

    const tokens = new RateLimiter({ maxTokensPerMinute: 100 });
    await tokens.acquire(60);
    expect(tokens.canProceed(40)).toBe(true);
    expect(tokens.canProceed(41)).toBe(false);
  });

  it('uses a sliding window: each request expires 60 seconds after it was made', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 2 });
    await limiter.acquire(1);
    await vi.advanceTimersByTimeAsync(30_000);
    await limiter.acquire(1);
    const third = track(limiter, 1);

    await vi.advanceTimersByTimeAsync(29_000);
    expect(third.done).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(third.done).toBe(true);
    expect(limiter.getStatus().requestsInWindow).toBe(2);
  });

  it('never exceeds maxConcurrent when many callers arrive at once', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 2 });
    let running = 0;
    let mostRunning = 0;
    const jobs = Array.from({ length: 6 }, (_, i) =>
      withRateLimit(limiter, async () => {
        mostRunning = Math.max(mostRunning, ++running);
        await new Promise(resolve => setTimeout(resolve, 10));
        running--;
        return i;
      })
    );
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(Promise.all(jobs)).resolves.toEqual([0, 1, 2, 3, 4, 5]);
    expect(mostRunning).toBe(2);
  });

  it('never exceeds the request limit when many callers arrive at once', async () => {
    const limiter = new RateLimiter({ maxRequestsPerMinute: 2 });
    const callers = Array.from({ length: 4 }, () => track(limiter, 1));
    await flush();
    expect(callers.filter(caller => caller.done)).toHaveLength(2);
    limiter.release();
    limiter.release();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(callers.every(caller => caller.done)).toBe(true);
  });

  it('runs a request larger than the whole budget once the window is empty', async () => {
    const limiter = new RateLimiter({ maxTokensPerMinute: 100 });
    await limiter.acquire(10);
    limiter.release();
    const large = track(limiter, 500);
    await flush();
    expect(large.done).toBe(false);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(large.done).toBe(true);
  });
});

describe('withRateLimit', () => {
  it('releases the slot when the function fails', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 1 });
    await expect(withRateLimit(limiter, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    expect(limiter.getStatus().activeRequests).toBe(0);
  });
});
