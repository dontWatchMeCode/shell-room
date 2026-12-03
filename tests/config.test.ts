import { describe, expect, it } from 'vitest';
import { loadConfig } from '../server/config.js';

describe('configuration bounds', () => {
  it('rejects operator secrets longer than the login protocol maximum', () => {
    expect(() =>
      loadConfig({
        TERMINAL_SECRET: 'x'.repeat(513),
        HOST: '127.0.0.1',
        PORT: '3000',
      }),
    ).toThrow('TERMINAL_SECRET must be at most 512 characters');
  });
});
