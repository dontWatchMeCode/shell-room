// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../src/components/Modal.js';

describe('confirm dialog', () => {
  beforeAll(() => {
    // jsdom does not implement modal dialogs.
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = true;
        },
      },
      close: {
        configurable: true,
        value(this: HTMLDialogElement) {
          this.open = false;
        },
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('focuses the confirm button each time it opens so Enter confirms', () => {
    const props = { title: 'Close pane?', message: 'Close Pane 2?', confirmLabel: 'Close pane', focusConfirm: true, onConfirm: vi.fn(), onCancel: vi.fn() };
    const { rerender } = render(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open busy />);
    rerender(<ConfirmDialog {...props} open />);
    const close = screen.getByRole('button', { name: 'Close pane' });
    expect(document.activeElement).toBe(close);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    rerender(<ConfirmDialog {...props} open busy />);
    rerender(<ConfirmDialog {...props} open />);
    expect(document.activeElement).not.toBe(close);
    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close pane', hidden: true }));
  });
});
