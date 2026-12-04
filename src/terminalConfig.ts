import type { ISearchOptions } from '@xterm/addon-search';
import type { ITerminalOptions, ITheme } from '@xterm/xterm';
import type { Theme } from '../shared/themes.js';

export function terminalTheme(theme: Theme): ITheme {
  const { palette } = theme;
  const [
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
  ] = palette.ansi;
  return {
    background: palette.background,
    foreground: palette.foreground,
    cursor: palette.primary,
    cursorAccent: palette.background,
    selectionBackground: palette.accent,
    selectionForeground: palette.heading,
    black, red, green, yellow, blue, magenta, cyan, white,
    brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite,
  };
}

/** Search decorations require #RRGGBB colors, which every palette uses. */
export function searchOptions(theme: Theme): ISearchOptions {
  const { palette } = theme;
  return {
    incremental: true,
    decorations: {
      matchBackground: palette.secondary,
      activeMatchBackground: palette.accent,
      activeMatchBorder: palette.primary,
      matchOverviewRuler: palette.info,
      activeMatchColorOverviewRuler: palette.primary,
    },
  };
}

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
  linkHandler: {
    activate: (_event, text) => {
      openSafeLink(text);
    },
  },
};
