// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TerminalPane } from '../src/components/TerminalPane.js';
import { ConnectionManager } from '../src/connection.js';

it('retains an exited snapshot and requests a close only on live exit', () => {
  const connection = new ConnectionManager();
  const subscribe = vi.spyOn(connection, 'subscribePane');
  const paneId = 'p_000000000001';
  const onExited = vi.fn();
  render(
    <TerminalPane
      paneId={paneId}
      label="Pane 1"
      focused={false}
      zoomed={false}
      canClose
      mutationsDisabled={false}
      connection={connection}
      onFocus={vi.fn()}
      onSplit={vi.fn()}
      onToggleZoom={vi.fn()}
      onRequestClose={vi.fn()}
      onRestart={vi.fn()}
      onExited={onExited}
    />,
  );
  expect(screen.getByText('[1]')).toBeTruthy();
  const handlers = subscribe.mock.calls[0]?.[1];
  if (handlers === undefined) {
    throw new Error('Expected the terminal pane to subscribe');
  }
  const state = { status: 'exited', exitCode: 130, signal: null } as const;
  act(() => {
    handlers.onSnapshot({ type: 'snapshot', paneId, state, data: '', cols: 80, rows: 24 });
  });
  expect(screen.getByText('Shell exited with code 130.')).toBeTruthy();
  expect(onExited).not.toHaveBeenCalled();

  act(() => {
    handlers.onExit({ type: 'exit', paneId, state });
  });
  expect(onExited).toHaveBeenCalledOnce();
});
