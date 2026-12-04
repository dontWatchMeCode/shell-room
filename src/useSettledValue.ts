import { useEffect, useState } from 'react';

export const TRANSIENT_STATUS_DELAY_MS = 400;

/**
 * Shows settled values immediately but delays transient ones, so brief
 * transitions (reattach, sync, quick actions) do not flash in the UI.
 * Returns null while a transient value is pending and nothing has settled yet.
 */
export function useSettledValue<T>(
  value: T,
  isTransient: (value: T) => boolean,
  delayMs = TRANSIENT_STATUS_DELAY_MS,
): T | null {
  const transient = isTransient(value);
  const [settled, setSettled] = useState<T | null>(transient ? null : value);
  const [revealed, setRevealed] = useState<T | null>(null);

  if (!transient && !Object.is(settled, value)) {
    setSettled(value);
  }
  if (!transient && revealed !== null) {
    setRevealed(null);
  }

  useEffect(() => {
    if (!transient) {
      return;
    }
    const timer = window.setTimeout(() => {
      setRevealed(() => value);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [delayMs, transient, value]);

  if (!transient) {
    return value;
  }
  return revealed !== null && Object.is(revealed, value) ? value : settled;
}
