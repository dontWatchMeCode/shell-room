// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ShortcutSettings } from '../src/components/ShortcutSettings.js';
import {
  SHORTCUT_STORAGE_KEY,
  bindingFromEvent,
  getShortcuts,
  matchShortcut,
  parseShortcuts,
  resetAllShortcuts,
  setShortcut,
} from '../src/shortcuts.js';

function key(code: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { code, key: code.replace(/^Key|^Digit/, ''), ...init });
}

describe('shortcut bindings', () => {
  afterEach(() => {
    resetAllShortcuts();
    localStorage.clear();
  });

  it('builds bindings from physical keys and ignores lone modifiers', () => {
    expect(bindingFromEvent(key('KeyS', { altKey: true, shiftKey: true }))).toBe('Alt+Shift+KeyS');
    expect(bindingFromEvent(key('Numpad3', { ctrlKey: true, metaKey: true }))).toBe('Ctrl+Meta+Digit3');
    expect(bindingFromEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft', key: 'Shift', shiftKey: true }))).toBeNull();
  });

  it('matches defaults, including numpad digits for workspace switching', () => {
    const map = getShortcuts();
    expect(matchShortcut(key('KeyS', { altKey: true, shiftKey: true }), map)).toBe('splitRight');
    expect(matchShortcut(key('Numpad2', { altKey: true, shiftKey: true }), map)).toBe('workspace2');
    expect(matchShortcut(key('KeyS', { altKey: true }), map)).toBeNull();
  });

  it('rejects unsafe or malformed stored bindings and duplicate assignments', () => {
    const parsed = parseShortcuts(
      JSON.stringify({ splitRight: 'KeyA', splitDown: 'Ctrl+Alt+KeyP', toggleZoom: 'Ctrl+Alt+KeyP', search: null, bogus: 'F2', closePane: 'F5' }),
    );
    expect(parsed.splitRight).toBe('Alt+Shift+KeyS');
    expect(parsed.splitDown).toBe('Ctrl+Alt+KeyP');
    expect(parsed.toggleZoom).toBeNull();
    expect(parsed.search).toBeNull();
    expect(parsed.closePane).toBe('F5');
    expect(parseShortcuts('not json').search).toBe('Alt+Shift+KeyF');
  });

  it('moves a binding from its previous action and stores only overrides', () => {
    expect(setShortcut('search', 'Alt+Shift+KeyS')).toBe('splitRight');
    expect(getShortcuts().splitRight).toBeNull();
    expect(JSON.parse(localStorage.getItem(SHORTCUT_STORAGE_KEY) ?? '{}')).toEqual({
      search: 'Alt+Shift+KeyS',
      splitRight: null,
    });
  });
});

describe('shortcut settings dialog', () => {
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
    resetAllShortcuts();
    localStorage.clear();
  });

  it('records a new combination and refuses keys without a modifier', () => {
    render(<ShortcutSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const binding = screen.getByRole('button', { name: /^Split pane right:/ });
    fireEvent.click(binding);

    fireEvent.keyDown(binding, { code: 'KeyP', key: 'p' });
    expect(screen.getByRole('alert').textContent).toContain('Include Ctrl, Alt, or Meta');
    expect(getShortcuts().splitRight).toBe('Alt+Shift+KeyS');

    fireEvent.keyDown(binding, { code: 'KeyP', key: 'p', ctrlKey: true, altKey: true });
    expect(getShortcuts().splitRight).toBe('Ctrl+Alt+KeyP');
    expect(binding.textContent).toBe('Ctrl+Alt+P');
  });
});
