import type { ISearchOptions } from '@xterm/addon-search';
import type { ITerminalOptions, ITheme } from '@xterm/xterm';

export const TERMINAL_THEME: ITheme = {
  background: '#151c29',
  foreground: '#b6c8dc',
  cursor: '#78a9de',
  cursorAccent: '#151c29',
  selectionBackground: '#2c4664',
  selectionForeground: '#e3ecf5',
  black: '#1b2534',
  red: '#d78787',
  green: '#7fbdad',
  yellow: '#dcae70',
  blue: '#78a9de',
  magenta: '#b49ad6',
  cyan: '#7fbdad',
  white: '#b6c8dc',
  brightBlack: '#5d7187',
  brightRed: '#e09a9a',
  brightGreen: '#9dd4c5',
  brightYellow: '#e8c58f',
  brightBlue: '#9cc2e9',
  brightMagenta: '#c9b4e4',
  brightCyan: '#9dd4c5',
  brightWhite: '#e3ecf5',
};

export const SEARCH_DECORATIONS = {
  matchBackground: '#2b4360',
  activeMatchBackground: '#40648d',
  matchOverviewRuler: '#78a9de',
  activeMatchColorOverviewRuler: '#dcae70',
};

function openSafeLink(text: string): void {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }
  window.open(url.href, '_blank', 'noopener,noreferrer');
}

export const TERMINAL_OPTIONS: ITerminalOptions = {
  // Search result decorations are a proposed xterm API.
  allowProposedApi: true,
  cursorBlink: true,
  cursorStyle: 'bar',
  fontFamily: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
  fontSize: 13,
  lineHeight: 1.2,
  scrollback: 5000,
  screenReaderMode: true,
  theme: TERMINAL_THEME,
  linkHandler: {
    activate: (_event, text) => {
      openSafeLink(text);
    },
  },
};

export const SEARCH_OPTIONS: ISearchOptions = {
  incremental: true,
  decorations: SEARCH_DECORATIONS,
};
