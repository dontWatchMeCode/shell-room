// @vitest-environment jsdom
import { SearchAddon } from '@xterm/addon-search';
import { Terminal } from '@xterm/xterm';
import { describe, expect, it } from 'vitest';
import { requireTheme } from '../shared/themes.js';
import { TERMINAL_OPTIONS, searchOptions } from '../src/terminalConfig.js';

function write(terminal: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => {
    terminal.write(data, () => {
      resolve();
    });
  });
}

describe('terminal search', () => {
  it('finds and counts decorated search results with the proposed API enabled', async () => {
    expect(TERMINAL_OPTIONS.allowProposedApi).toBe(true);
    const terminal = new Terminal({ ...TERMINAL_OPTIONS, cols: 80, rows: 24 });
    const container = document.createElement('div');
    document.body.append(container);
    terminal.open(container);
    const searchAddon = new SearchAddon();
    terminal.loadAddon(searchAddon);
    let result = { index: -1, count: 0 };
    const subscription = searchAddon.onDidChangeResults((event) => {
      result = { index: event.resultIndex, count: event.resultCount };
    });

    try {
      await write(terminal, 'BROWSER_OK\r\nPID=40455\r\n');
      const found = searchAddon.findNext('BROWSER_OK', searchOptions(requireTheme('daybreak')));
      expect(found).toBe(true);
      expect(result).toEqual({ index: 0, count: 1 });
    } finally {
      subscription.dispose();
      terminal.dispose();
      container.remove();
    }
  });
});
