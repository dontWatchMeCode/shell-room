import { describe, expect, it } from 'vitest';
import { SerialQueue } from '../src/serialQueue.js';

describe('SerialQueue', () => {
  it('runs rapid mutations in call order without overlapping', async () => {
    const queue = new SerialQueue();
    const order: number[] = [];
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = queue.run(async () => {
      order.push(1);
      await firstGate;
      order.push(2);
      return 'first';
    });
    const second = queue.run(() => {
      order.push(3);
      return Promise.resolve('second');
    });

    await Promise.resolve();
    expect(order).toEqual([1]);
    releaseFirst?.();
    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
    expect(order).toEqual([1, 2, 3]);
  });

  it('keeps an earlier success visible when a later queued mutation fails', async () => {
    const queue = new SerialQueue();
    const applied: string[] = [];
    const first = queue.run(() => Promise.resolve('created')).then((value) => {
      applied.push(value);
      return value;
    });
    const second = queue.run(() => Promise.reject(new Error('failed')));

    await expect(first).resolves.toBe('created');
    await expect(second).rejects.toThrow('failed');
    expect(applied).toEqual(['created']);
  });

  it('continues after a failed mutation', async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    const failed = queue.run(() => {
      order.push('fail');
      return Promise.reject(new Error('expected'));
    });
    const next = queue.run(() => {
      order.push('next');
      return Promise.resolve(42);
    });

    await expect(failed).rejects.toThrow('expected');
    await expect(next).resolves.toBe(42);
    expect(order).toEqual(['fail', 'next']);
  });
});
