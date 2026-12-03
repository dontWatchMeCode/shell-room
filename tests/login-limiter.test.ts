import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginLimiter } from '../server/auth.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('login limiter', () => {
  it('retains active blocks when capacity is reached and reclaims expired entries', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const limiter = new LoginLimiter(1, 1000, 2);
    limiter.recordFailure('first');
    vi.advanceTimersByTime(500);
    limiter.recordFailure('second');
    expect(limiter.isBlocked('first')).toBe(true);
    expect(limiter.isBlocked('third')).toBe(true);
    vi.advanceTimersByTime(500);
    expect(limiter.isBlocked('third')).toBe(false);
    expect(limiter.isBlocked('second')).toBe(true);
    limiter.reset('second');
    expect(limiter.isBlocked('second')).toBe(false);
  });

  it('moves a renewed entry behind addresses that will expire first', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const limiter = new LoginLimiter(1, 1000, 2);
    limiter.recordFailure('first');
    vi.advanceTimersByTime(500);
    limiter.recordFailure('second');
    vi.advanceTimersByTime(500);
    limiter.recordFailure('first');
    vi.advanceTimersByTime(500);
    expect(limiter.isBlocked('third')).toBe(false);
    expect(limiter.isBlocked('first')).toBe(true);
  });
});
