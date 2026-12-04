// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRANSIENT_STATUS_DELAY_MS, useSettledValue } from '../src/useSettledValue.js';

const isTransient = (value: string): boolean => value === 'connecting';

describe('useSettledValue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hides a brief transient value behind the last settled value', () => {
    const { result, rerender } = renderHook(({ value }) => useSettledValue(value, isTransient), {
      initialProps: { value: 'running' },
    });
    rerender({ value: 'connecting' });
    act(() => {
      vi.advanceTimersByTime(TRANSIENT_STATUS_DELAY_MS - 1);
    });
    expect(result.current).toBe('running');
    rerender({ value: 'running' });
    act(() => {
      vi.advanceTimersByTime(TRANSIENT_STATUS_DELAY_MS);
    });
    expect(result.current).toBe('running');
  });

  it('reveals a persistent transient value after the delay and settles immediately', () => {
    const { result, rerender } = renderHook(({ value }) => useSettledValue(value, isTransient), {
      initialProps: { value: 'connecting' },
    });
    expect(result.current).toBeNull();
    act(() => {
      vi.advanceTimersByTime(TRANSIENT_STATUS_DELAY_MS);
    });
    expect(result.current).toBe('connecting');
    rerender({ value: 'exited' });
    expect(result.current).toBe('exited');
    rerender({ value: 'connecting' });
    expect(result.current).toBe('exited');
  });
});
