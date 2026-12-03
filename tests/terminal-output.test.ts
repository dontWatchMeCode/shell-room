import { describe, expect, it } from 'vitest';
import { boundedSnapshot, outputChunks } from '../server/terminalOutput.js';

describe('terminal output bounds', () => {
  it('reserializes with less history without clipping terminal sequences', () => {
    const calls: number[] = [];
    const data = boundedSnapshot((rows) => {
      calls.push(rows);
      return 'row\n'.repeat(rows) + '\x1b[H';
    }, 8, 12);
    expect(calls).toEqual([8, 4, 2]);
    expect(data).toBe('row\nrow\n\x1b[H');
  });

  it('reports an oversized viewport rather than returning a partial snapshot', () => {
    expect(boundedSnapshot(() => '123456789', 0, 8)).toBeNull();
  });

  it('keeps output ordered without splitting Unicode surrogate pairs', () => {
    expect([...outputChunks('abc😀def', 4)]).toEqual(['abc', '😀de', 'f']);
  });
});
