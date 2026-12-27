import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCodes, ReviewError, withRetry, withTimeout } from '../src/utils/error-handler.js';

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5); // 50 ms of jitter
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('withRetry', () => {
  it('returns the first success without waiting', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    await expect(withRetry(fn)).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('doubles the delay after each failure and adds jitter', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('1'))
      .mockRejectedValueOnce(new Error('2'))
      .mockResolvedValue('ok');
    const result = withRetry(fn, 3, 1000);

    await vi.advanceTimersByTimeAsync(1049);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2049);
    expect(fn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe('ok');
  });

  it('throws RETRY_EXHAUSTED with the last error, without a final wait', async () => {
    const last = new Error('second');
    const fn = vi.fn().mockRejectedValueOnce(new Error('first')).mockRejectedValue(last);
    const result = expect(withRetry(fn, 2, 10)).rejects.toMatchObject({
      name: 'ReviewError',
      code: ErrorCodes.RETRY_EXHAUSTED,
      metadata: { attempts: 2, lastError: last }
    });
    await vi.advanceTimersByTimeAsync(60);
    await result;
    expect(fn).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rethrows errors that should not be retried', async () => {
    const error = new ReviewError('missing', ErrorCodes.PR_NOT_FOUND);
    const fn = vi.fn().mockRejectedValue(error);
    await expect(withRetry(fn, 3, 10, () => false)).rejects.toBe(error);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs at least once', async () => {
    await expect(withRetry(async () => 'ok', 0)).resolves.toBe('ok');
  });
});

describe('withTimeout', () => {
  it('returns the result and clears the timer', async () => {
    await expect(withTimeout(async () => 'ok', 1000)).resolves.toBe('ok');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes on errors and clears the timer', async () => {
    await expect(withTimeout(async () => { throw new Error('boom'); }, 1000)).rejects.toThrow('boom');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects with AGENT_TIMEOUT when the time is up', async () => {
    const result = expect(withTimeout(() => new Promise(() => {}), 1000, 'too slow')).rejects.toMatchObject({
      code: ErrorCodes.AGENT_TIMEOUT,
      message: 'too slow',
      metadata: { timeoutMs: 1000 }
    });
    await vi.advanceTimersByTimeAsync(1000);
    await result;
  });
});
