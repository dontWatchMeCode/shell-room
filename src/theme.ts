import { useSyncExternalStore } from 'react';
import {
  DEFAULT_THEMES,
  THEME_STORAGE_KEY,
  findTheme,
  requireTheme,
  type Appearance,
  type Theme,
  type ThemeId,
  type ThemeMode,
} from '../shared/themes.js';

export interface ThemePreference {
  appearance: Appearance;
  light: ThemeId;
  dark: ThemeId;
}

export interface ThemeSnapshot {
  preference: ThemePreference;
  theme: Theme;
}

const DEFAULT_PREFERENCE: ThemePreference = { appearance: 'system', ...DEFAULT_THEMES };

function themeIdFor(value: unknown, mode: ThemeMode): ThemeId {
  const theme = typeof value === 'string' ? findTheme(value) : undefined;
  return theme?.mode === mode ? theme.id : DEFAULT_THEMES[mode];
}

export function parsePreference(raw: string | null): ThemePreference {
  let value: unknown = null;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return DEFAULT_PREFERENCE;
  }
  if (value === null || typeof value !== 'object') {
    return DEFAULT_PREFERENCE;
  }
  const record = value as Record<string, unknown>;
  const appearance = record['appearance'];
  return {
    appearance: appearance === 'light' || appearance === 'dark' ? appearance : 'system',
    light: themeIdFor(record['light'], 'light'),
    dark: themeIdFor(record['dark'], 'dark'),
  };
}

export function resolveTheme(preference: ThemePreference, systemDark: boolean): Theme {
  const mode: ThemeMode =
    preference.appearance === 'system' ? (systemDark ? 'dark' : 'light') : preference.appearance;
  return requireTheme(preference[mode]);
}

function readStoredPreference(): ThemePreference {
  try {
    return parsePreference(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

const darkQuery = (): MediaQueryList => window.matchMedia('(prefers-color-scheme: dark)');

const listeners = new Set<() => void>();
let snapshot: ThemeSnapshot | null = null;

function applyToDocument(theme: Theme): void {
  document.documentElement.dataset['theme'] = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.palette.card);
}

function update(preference: ThemePreference): ThemeSnapshot {
  const next = { preference, theme: resolveTheme(preference, darkQuery().matches) };
  snapshot = next;
  applyToDocument(next.theme);
  for (const listener of listeners) {
    listener();
  }
  return next;
}

function persist(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(preference));
  } catch {
    // Storage may be unavailable; the choice still applies for this page.
  }
  update(preference);
}

function getSnapshot(): ThemeSnapshot {
  return snapshot ?? update(readStoredPreference());
}

function handleSystemChange(): void {
  update(getSnapshot().preference);
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    darkQuery().addEventListener('change', handleSystemChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      darkQuery().removeEventListener('change', handleSystemChange);
    }
  };
}

export function initializeTheme(): void {
  getSnapshot();
}

export function useTheme(): ThemeSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot);
}

export function setAppearance(appearance: Appearance): void {
  persist({ ...getSnapshot().preference, appearance });
}

/** Selecting a palette remembers it for its mode and switches to that mode. */
export function selectTheme(id: ThemeId): void {
  const theme = requireTheme(id);
  persist({ ...getSnapshot().preference, [theme.mode]: id, appearance: theme.mode });
}
