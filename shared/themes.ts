export type ThemeMode = 'light' | 'dark';
export type Appearance = ThemeMode | 'system';

/** Sixteen ANSI colors: black, red, green, yellow, blue, magenta, cyan, white, then bright variants. */
type AnsiPalette = readonly [
  string, string, string, string, string, string, string, string,
  string, string, string, string, string, string, string, string,
];

export interface ThemePalette {
  background: string;
  foreground: string;
  heading: string;
  card: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  success: string;
  warning: string;
  info: string;
  border: string;
  input: string;
  ansi: AnsiPalette;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  mode: ThemeMode;
  palette: ThemePalette;
}

export const THEME_STORAGE_KEY = 'web-terminal-theme';

export const THEMES = [
  {
    id: 'daybreak',
    name: 'Daybreak',
    mode: 'light',
    palette: {
      background: '#f4f3f8', foreground: '#353849', heading: '#282a36', card: '#faf9fd',
      primary: '#7043aa', primaryForeground: '#faf9fd', secondary: '#e9e6f0', mutedForeground: '#626580',
      accent: '#e4dbf2', accentForeground: '#4e287e', destructive: '#aa3549', success: '#27713e',
      warning: '#8c641d', info: '#28758a', border: '#cfccdc', input: '#85819a',
      ansi: [
        '#353849', '#aa3549', '#27713e', '#8c641d', '#3d5fa8', '#7043aa', '#28758a', '#cfccdc',
        '#626580', '#c4475d', '#2f8a4b', '#a87a24', '#4f74c4', '#8656c4', '#328fa8', '#e9e6f0',
      ],
    },
  },
  {
    id: 'parchment',
    name: 'Parchment',
    mode: 'light',
    palette: {
      background: '#f5f0e6', foreground: '#3f3a30', heading: '#2a251c', card: '#fbf8f1',
      primary: '#8c4a23', primaryForeground: '#fbf8f1', secondary: '#e7dfcf', mutedForeground: '#6f6759',
      accent: '#e3d3b8', accentForeground: '#5f3d1e', destructive: '#a83232', success: '#3d7a3d',
      warning: '#8a6d1f', info: '#2f6f7e', border: '#d3c9b4', input: '#8a8172',
      ansi: [
        '#3f3a30', '#a83232', '#3d7a3d', '#8a6d1f', '#2f5f8f', '#8c4a7a', '#2f6f7e', '#d3c9b4',
        '#6f6759', '#c24545', '#4f924f', '#a5851f', '#3f76ab', '#a55f92', '#3d8798', '#e7dfcf',
      ],
    },
  },
  {
    id: 'glacier',
    name: 'Glacier',
    mode: 'light',
    palette: {
      background: '#eef3f6', foreground: '#2e3a44', heading: '#1c2731', card: '#f8fbfd',
      primary: '#1668a0', primaryForeground: '#f8fbfd', secondary: '#dfe8ee', mutedForeground: '#5b6b78',
      accent: '#d3e4ee', accentForeground: '#0f4c75', destructive: '#b23a3a', success: '#2e7d4f',
      warning: '#8a6d1f', info: '#0f7b8a', border: '#c3d2dc', input: '#7d8fa0',
      ansi: [
        '#2e3a44', '#b23a3a', '#2e7d4f', '#8a6d1f', '#1668a0', '#7a4fa0', '#0f7b8a', '#c3d2dc',
        '#5b6b78', '#c94e4e', '#3a955f', '#a3832a', '#2a80bb', '#9165b8', '#1b94a5', '#dfe8ee',
      ],
    },
  },
  {
    id: 'sage',
    name: 'Sage',
    mode: 'light',
    palette: {
      background: '#f0f3ed', foreground: '#354239', heading: '#243229', card: '#f8faf5',
      primary: '#3e684f', primaryForeground: '#f8faf5', secondary: '#e3e9df', mutedForeground: '#647060',
      accent: '#dbe7d7', accentForeground: '#30523b', destructive: '#a33e44', success: '#3e684f',
      warning: '#846321', info: '#3c6d80', border: '#cbd5c5', input: '#7d8c77',
      ansi: [
        '#354239', '#a33e44', '#3e684f', '#846321', '#3c5f80', '#80609a', '#3c6d80', '#cbd5c5',
        '#647060', '#ba5157', '#4f8063', '#9d7829', '#4e7499', '#9775b0', '#4c8499', '#e3e9df',
      ],
    },
  },
  {
    id: 'rose-pine-dawn',
    name: 'Rosé Pine Dawn',
    mode: 'light',
    palette: {
      background: '#faf4ed', foreground: '#575279', heading: '#403b5c', card: '#fffaf3',
      primary: '#705588', primaryForeground: '#fffaf3', secondary: '#f2e9e1', mutedForeground: '#716a86',
      accent: '#eee3ec', accentForeground: '#725589', destructive: '#b13e65', success: '#3c746c',
      warning: '#92611c', info: '#286983', border: '#ddd3d9', input: '#93859c',
      ansi: [
        '#575279', '#b4637a', '#286983', '#ea9d34', '#56949f', '#907aa9', '#d7827e', '#dfdad9',
        '#9893a5', '#b4637a', '#286983', '#ea9d34', '#56949f', '#907aa9', '#d7827e', '#f2e9e1',
      ],
    },
  },
  {
    id: 'porcelain',
    name: 'Porcelain',
    mode: 'light',
    palette: {
      background: '#f5f5f4', foreground: '#3c4048', heading: '#23262c', card: '#ffffff',
      primary: '#404652', primaryForeground: '#ffffff', secondary: '#eaeaea', mutedForeground: '#686c75',
      accent: '#e2e4e8', accentForeground: '#303640', destructive: '#b03e49', success: '#37734f',
      warning: '#87651f', info: '#326b8c', border: '#d1d3d6', input: '#838892',
      ansi: [
        '#3c4048', '#b03e49', '#37734f', '#87651f', '#326b8c', '#7a4f8c', '#2f7a7a', '#d1d3d6',
        '#686c75', '#c4525c', '#458a61', '#a07a28', '#4282a6', '#9064a3', '#3b9191', '#eaeaea',
      ],
    },
  },
  {
    id: 'dracula',
    name: 'Dracula',
    mode: 'dark',
    palette: {
      background: '#282a36', foreground: '#d6d8e8', heading: '#f8f8f2', card: '#2e3040',
      primary: '#bd93f9', primaryForeground: '#282a36', secondary: '#353849', mutedForeground: '#a0aacb',
      accent: '#44405a', accentForeground: '#e0c8ff', destructive: '#ff9a9a', success: '#8ff0a4',
      warning: '#f1df9a', info: '#8be9fd', border: '#44475a', input: '#7b809d',
      ansi: [
        '#21222c', '#ff5555', '#50fa7b', '#f1fa8c', '#bd93f9', '#ff79c6', '#8be9fd', '#f8f8f2',
        '#6272a4', '#ff6e6e', '#69ff94', '#ffffa5', '#d6acff', '#ff92df', '#a4ffff', '#ffffff',
      ],
    },
  },
  {
    id: 'nord',
    name: 'Nord',
    mode: 'dark',
    palette: {
      background: '#2e3440', foreground: '#d8dee9', heading: '#eceff4', card: '#3b4252',
      primary: '#88c0d0', primaryForeground: '#2e3440', secondary: '#434c5e', mutedForeground: '#b4bfd2',
      accent: '#434c5e', accentForeground: '#8fbcbb', destructive: '#e49aa2', success: '#a3be8c',
      warning: '#ebcb8b', info: '#81a1c1', border: '#4c566a', input: '#8592a8',
      ansi: [
        '#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0',
        '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4',
      ],
    },
  },
  {
    id: 'rose-pine',
    name: 'Rosé Pine',
    mode: 'dark',
    palette: {
      background: '#191724', foreground: '#e0def4', heading: '#f1eef9', card: '#1f1d2e',
      primary: '#c4a7e7', primaryForeground: '#191724', secondary: '#26233a', mutedForeground: '#a6a1bd',
      accent: '#40334d', accentForeground: '#ebbcba', destructive: '#eb6f92', success: '#9ccfd8',
      warning: '#f6c177', info: '#9ccfd8', border: '#403d52', input: '#827c9c',
      ansi: [
        '#26233a', '#eb6f92', '#31748f', '#f6c177', '#9ccfd8', '#c4a7e7', '#ebbcba', '#e0def4',
        '#6e6a86', '#eb6f92', '#31748f', '#f6c177', '#9ccfd8', '#c4a7e7', '#ebbcba', '#e0def4',
      ],
    },
  },
  {
    id: 'espresso',
    name: 'Espresso',
    mode: 'dark',
    palette: {
      background: '#201914', foreground: '#e8dcc8', heading: '#f5efe2', card: '#2a211a',
      primary: '#e0a458', primaryForeground: '#201914', secondary: '#3a2d22', mutedForeground: '#b3a48e',
      accent: '#4a3826', accentForeground: '#f2c98a', destructive: '#ff9d8a', success: '#9fe6a8',
      warning: '#eed88a', info: '#8fd8e8', border: '#4a3a2c', input: '#8a7a64',
      ansi: [
        '#3a2d22', '#f08a75', '#a8d49a', '#eed88a', '#8fb4e8', '#d9a0c8', '#8fd8e8', '#e8dcc8',
        '#7a6a58', '#ff9d8a', '#c0eab0', '#f5e3a5', '#a9c8f0', '#e8b8da', '#aee6f0', '#f5efe2',
      ],
    },
  },
  {
    id: 'abyss',
    name: 'Abyss',
    mode: 'dark',
    palette: {
      background: '#0e1620', foreground: '#cfdce8', heading: '#f0f6fa', card: '#152030',
      primary: '#5cc8e6', primaryForeground: '#0e1620', secondary: '#1d2a3a', mutedForeground: '#93a7ba',
      accent: '#23405a', accentForeground: '#bfe6f5', destructive: '#ff9a9a', success: '#8ff0a4',
      warning: '#f1df9a', info: '#8be9fd', border: '#26374a', input: '#5f7488',
      ansi: [
        '#1d2a3a', '#f08080', '#7fd8a0', '#f1df9a', '#6fa8e8', '#c49ae8', '#5cc8e6', '#cfdce8',
        '#5f7488', '#ff9a9a', '#8ff0a4', '#f8eab5', '#8fc0f5', '#d8b4f5', '#8be9fd', '#f0f6fa',
      ],
    },
  },
  {
    id: 'gruvbox',
    name: 'Gruvbox',
    mode: 'dark',
    palette: {
      background: '#282828', foreground: '#ebdbb2', heading: '#fbf1c7', card: '#32302f',
      primary: '#fabd2f', primaryForeground: '#282828', secondary: '#3c3836', mutedForeground: '#bdae93',
      accent: '#504536', accentForeground: '#fabd2f', destructive: '#fb8c78', success: '#b8bb26',
      warning: '#fabd2f', info: '#83a598', border: '#504945', input: '#928374',
      ansi: [
        '#3c3836', '#cc241d', '#98971a', '#d79921', '#458588', '#b16286', '#689d6a', '#a89984',
        '#928374', '#fb4934', '#b8bb26', '#fabd2f', '#83a598', '#d3869b', '#8ec07c', '#ebdbb2',
      ],
    },
  },
] as const satisfies readonly ThemeDefinition[];

export type Theme = (typeof THEMES)[number];
export type ThemeId = Theme['id'];

export const DEFAULT_THEMES: Readonly<Record<ThemeMode, ThemeId>> = { light: 'daybreak', dark: 'dracula' };

export function findTheme(id: string): Theme | undefined {
  return THEMES.find((theme) => theme.id === id);
}

export function requireTheme(id: ThemeId): Theme {
  const theme = findTheme(id);
  if (theme === undefined) {
    throw new Error(`Unknown theme ${id}`);
  }
  return theme;
}

function cssVariables(theme: ThemeDefinition): string {
  const p = theme.palette;
  const variables: Record<string, string> = {
    'color-scheme': theme.mode,
    '--background': p.background,
    '--foreground': p.foreground,
    '--heading': p.heading,
    '--card': p.card,
    '--primary': p.primary,
    '--primary-foreground': p.primaryForeground,
    '--secondary': p.secondary,
    '--muted-foreground': p.mutedForeground,
    '--accent': p.accent,
    '--accent-foreground': p.accentForeground,
    '--destructive': p.destructive,
    '--success': p.success,
    '--warning': p.warning,
    '--info': p.info,
    '--border': p.border,
    '--input': p.input,
  };
  return Object.entries(variables).map(([name, value]) => `${name}:${value}`).join(';');
}

/** Palette custom properties for every theme; the default dark theme also covers an unset root. */
export function themeStyleSheet(): string {
  const fallback = requireTheme(DEFAULT_THEMES.dark);
  return [
    `:root{${cssVariables(fallback)}}`,
    ...THEMES.map((theme) => `[data-theme="${theme.id}"]{${cssVariables(theme)}}`),
  ].join('');
}

const themeIdsByMode = {
  light: THEMES.filter((theme) => theme.mode === 'light').map((theme) => theme.id),
  dark: THEMES.filter((theme) => theme.mode === 'dark').map((theme) => theme.id),
};

/**
 * Pre-paint script that applies the stored theme before the app renders.
 * It must stay a fixed string: the server allows it by CSP hash.
 */
export const THEME_BOOT_SCRIPT = [
  '(function(){',
  `var ids=${JSON.stringify(themeIdsByMode)},fallback=${JSON.stringify(DEFAULT_THEMES)},p=null;`,
  `try{p=JSON.parse(localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})||"null")}catch(e){}`,
  'if(p===null||typeof p!=="object")p={};',
  'var dark=p.appearance==="dark"||(p.appearance!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);',
  'var mode=dark?"dark":"light";',
  'document.documentElement.dataset.theme=ids[mode].indexOf(p[mode])>=0?p[mode]:fallback[mode];',
  '})();',
].join('');
