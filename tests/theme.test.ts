// @vitest-environment jsdom
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appContentSecurityPolicy } from '../server/http.js';
import { renderLoginPage } from '../server/loginPage.js';
import { THEME_BOOT_SCRIPT, THEME_STORAGE_KEY, THEMES, themeStyleSheet } from '../shared/themes.js';
import { initializeTheme, parsePreference, resolveTheme, selectTheme, setAppearance } from '../src/theme.js';
import type { AppConfig } from '../server/config.js';

function setSystemDark(matches: boolean): void {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches, media: query }) as MediaQueryList,
  );
}

function runBootScript(): string | undefined {
  delete document.documentElement.dataset['theme'];
  runInNewContext(THEME_BOOT_SCRIPT, { window, document, localStorage });
  return document.documentElement.dataset['theme'];
}

describe('themes', () => {
  afterEach(() => {
    localStorage.clear();
  });

  it('defines unique themes with #rrggbb colors for xterm decorations', () => {
    expect(new Set(THEMES.map((theme) => theme.id)).size).toBe(THEMES.length);
    for (const theme of THEMES) {
      const { ansi, ...colors } = theme.palette;
      expect(ansi).toHaveLength(16);
      for (const color of [...ansi, ...Object.values(colors)]) {
        expect(color).toMatch(/^#[0-9a-f]{6}$/);
      }
      expect(themeStyleSheet()).toContain(`[data-theme="${theme.id}"]{color-scheme:${theme.mode};`);
    }
  });

  it.each([
    [null, false],
    [null, true],
    ['not json', true],
    [JSON.stringify({ appearance: 'light', light: 'sage', dark: 'nord' }), true],
    [JSON.stringify({ appearance: 'dark', light: 'sage', dark: 'nord' }), false],
    [JSON.stringify({ appearance: 'system', light: 'glacier', dark: 'gruvbox' }), true],
    [JSON.stringify({ appearance: 'dark', dark: 'sage' }), false],
    [JSON.stringify({ appearance: 'bogus', light: 'nord' }), false],
  ])('applies the same theme before paint as the app for %s (system dark %s)', (raw, dark) => {
    setSystemDark(dark);
    if (raw !== null) {
      localStorage.setItem(THEME_STORAGE_KEY, raw);
    }
    expect(runBootScript()).toBe(resolveTheme(parsePreference(raw), dark).id);
  });

  it('remembers a selected palette for its mode and switches to that mode', () => {
    setSystemDark(false);
    initializeTheme();
    selectTheme('nord');
    expect(document.documentElement.dataset['theme']).toBe('nord');
    setAppearance('light');
    expect(document.documentElement.dataset['theme']).toBe('daybreak');
    expect(parsePreference(localStorage.getItem(THEME_STORAGE_KEY))).toEqual({
      appearance: 'light',
      light: 'daybreak',
      dark: 'nord',
    });
  });

  it('allows the boot script by hash in the app and by nonce on the login page', () => {
    const hash = createHash('sha256').update(THEME_BOOT_SCRIPT).digest('base64');
    const config = { allowedOrigins: new Set<string>() } as unknown as AppConfig;
    expect(appContentSecurityPolicy(config)).toContain(`script-src 'self' 'sha256-${hash}'`);
    expect(renderLoginPage('n0nce')).toContain(`<script nonce="n0nce">${THEME_BOOT_SCRIPT}</script>`);
  });
});
