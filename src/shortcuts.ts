import { useSyncExternalStore } from 'react';

export const SHORTCUT_STORAGE_KEY = 'web-terminal-shortcuts';

export const SHORTCUT_GROUPS = ['Panes', 'Focus', 'Workspaces', 'Terminal'] as const;

export const SHORTCUT_ACTIONS = [
  { id: 'splitRight', label: 'Split pane right', group: 'Panes', binding: 'Alt+Shift+KeyS' },
  { id: 'splitDown', label: 'Split pane down', group: 'Panes', binding: 'Alt+Shift+KeyV' },
  { id: 'toggleZoom', label: 'Toggle pane zoom', group: 'Panes', binding: 'Alt+Shift+KeyZ' },
  { id: 'closePane', label: 'Close pane', group: 'Panes', binding: 'Alt+Shift+KeyW' },
  { id: 'search', label: 'Search pane', group: 'Panes', binding: 'Alt+Shift+KeyF' },
  { id: 'focusLeft', label: 'Focus pane left', group: 'Focus', binding: 'Alt+Shift+KeyH' },
  { id: 'focusDown', label: 'Focus pane below', group: 'Focus', binding: 'Alt+Shift+KeyJ' },
  { id: 'focusUp', label: 'Focus pane above', group: 'Focus', binding: 'Alt+Shift+KeyK' },
  { id: 'focusRight', label: 'Focus pane right', group: 'Focus', binding: 'Alt+Shift+KeyL' },
  { id: 'newWorkspace', label: 'New workspace', group: 'Workspaces', binding: 'Alt+Shift+KeyN' },
  { id: 'workspace1', label: 'Switch to workspace 1', group: 'Workspaces', binding: 'Alt+Shift+Digit1' },
  { id: 'workspace2', label: 'Switch to workspace 2', group: 'Workspaces', binding: 'Alt+Shift+Digit2' },
  { id: 'workspace3', label: 'Switch to workspace 3', group: 'Workspaces', binding: 'Alt+Shift+Digit3' },
  { id: 'workspace4', label: 'Switch to workspace 4', group: 'Workspaces', binding: 'Alt+Shift+Digit4' },
  { id: 'workspace5', label: 'Switch to workspace 5', group: 'Workspaces', binding: 'Alt+Shift+Digit5' },
  { id: 'workspace6', label: 'Switch to workspace 6', group: 'Workspaces', binding: 'Alt+Shift+Digit6' },
  { id: 'workspace7', label: 'Switch to workspace 7', group: 'Workspaces', binding: 'Alt+Shift+Digit7' },
  { id: 'workspace8', label: 'Switch to workspace 8', group: 'Workspaces', binding: 'Alt+Shift+Digit8' },
  { id: 'workspace9', label: 'Switch to workspace 9', group: 'Workspaces', binding: 'Alt+Shift+Digit9' },
  { id: 'copy', label: 'Copy selection', group: 'Terminal', binding: 'Ctrl+Shift+KeyC' },
  { id: 'paste', label: 'Paste', group: 'Terminal', binding: 'Ctrl+Shift+KeyV' },
] as const satisfies readonly {
  id: string;
  label: string;
  group: (typeof SHORTCUT_GROUPS)[number];
  binding: string;
}[];

export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number]['id'];
export type ShortcutMap = Readonly<Record<ShortcutAction, string | null>>;

export const WORKSPACE_SHORTCUTS = [
  'workspace1', 'workspace2', 'workspace3', 'workspace4', 'workspace5',
  'workspace6', 'workspace7', 'workspace8', 'workspace9',
] as const satisfies readonly ShortcutAction[];

const DEFAULT_SHORTCUTS = Object.fromEntries(
  SHORTCUT_ACTIONS.map((action) => [action.id, action.binding]),
) as Readonly<Record<ShortcutAction, string>>;

const MODIFIERS = ['Ctrl', 'Alt', 'Shift', 'Meta'] as const;
const MODIFIER_KEYS = new Set(['Control', 'Alt', 'AltGraph', 'Shift', 'Meta', 'OS']);
const BINDING_PATTERN = /^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?[A-Za-z][A-Za-z0-9]*$/;

function isShortcutAction(value: string): value is ShortcutAction {
  return Object.hasOwn(DEFAULT_SHORTCUTS, value);
}

/** Bindings use physical key codes so they survive Shift and keyboard-layout changes. */
export function bindingFromEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key) || event.code === '') {
    return null;
  }
  const code = event.code.replace(/^Numpad(\d)$/, 'Digit$1');
  const flags = [event.ctrlKey, event.altKey, event.shiftKey, event.metaKey];
  return [...MODIFIERS.filter((_, index) => flags[index]), code].join('+');
}

function keyLabel(code: string): string {
  return code.replace(/^Key|^Digit/, '').replace(/^Arrow(\w+)$/, '$1 arrow');
}

export function formatBinding(binding: string): string {
  const parts = binding.split('+');
  const code = parts.pop() ?? '';
  return [...parts, keyLabel(code)].join('+');
}

/** Returns why a binding cannot be used, or null when it is acceptable. */
export function bindingProblem(binding: string): string | null {
  const parts = binding.split('+');
  const code = parts.at(-1) ?? '';
  const isFunctionKey = /^F\d{1,2}$/.test(code);
  if (!isFunctionKey && !parts.some((part) => part === 'Ctrl' || part === 'Alt' || part === 'Meta')) {
    return 'Include Ctrl, Alt, or Meta (or use F1–F12) so normal typing keeps working.';
  }
  return null;
}

/** Ctrl with a letter and no other modifier is a terminal control character. */
export function bindingWarning(binding: string): string | null {
  return /^Ctrl\+Key[A-Z]$/.test(binding)
    ? 'This replaces a terminal control key such as Ctrl+C in every pane.'
    : null;
}

export function parseShortcuts(raw: string | null): ShortcutMap {
  let value: unknown = null;
  try {
    value = raw === null ? null : JSON.parse(raw);
  } catch {
    return DEFAULT_SHORTCUTS;
  }
  if (value === null || typeof value !== 'object') {
    return DEFAULT_SHORTCUTS;
  }
  const result: Record<ShortcutAction, string | null> = { ...DEFAULT_SHORTCUTS };
  for (const [action, binding] of Object.entries(value as Record<string, unknown>)) {
    if (!isShortcutAction(action)) {
      continue;
    }
    if (binding === null) {
      result[action] = null;
    } else if (typeof binding === 'string' && BINDING_PATTERN.test(binding) && bindingProblem(binding) === null) {
      result[action] = binding;
    }
  }
  return withoutDuplicates(result);
}

/** Keeps the first action per binding so one key never triggers two actions. */
function withoutDuplicates(map: Record<ShortcutAction, string | null>): ShortcutMap {
  const seen = new Set<string>();
  for (const { id } of SHORTCUT_ACTIONS) {
    const binding = map[id];
    if (binding === null) {
      continue;
    }
    if (seen.has(binding)) {
      map[id] = null;
    } else {
      seen.add(binding);
    }
  }
  return map;
}

export function matchShortcut(event: KeyboardEvent, map: ShortcutMap): ShortcutAction | null {
  const binding = bindingFromEvent(event);
  if (binding === null) {
    return null;
  }
  for (const { id } of SHORTCUT_ACTIONS) {
    if (map[id] === binding) {
      return id;
    }
  }
  return null;
}

export function shortcutTitle(label: string, binding: string | null): string {
  return binding === null ? label : `${label} (${formatBinding(binding)})`;
}

const listeners = new Set<() => void>();
let current: ShortcutMap | null = null;

function persist(next: ShortcutMap): void {
  current = next;
  const overrides = Object.fromEntries(
    SHORTCUT_ACTIONS.filter(({ id }) => next[id] !== DEFAULT_SHORTCUTS[id]).map(({ id }) => [id, next[id]]),
  );
  try {
    window.localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    // Storage may be unavailable; the change still applies for this page.
  }
  for (const listener of listeners) {
    listener();
  }
}

export function getShortcuts(): ShortcutMap {
  if (current === null) {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(SHORTCUT_STORAGE_KEY);
    } catch {
      raw = null;
    }
    current = parseShortcuts(raw);
  }
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useShortcuts(): ShortcutMap {
  return useSyncExternalStore(subscribe, getShortcuts);
}

/** Assigns a binding and returns the action it was taken from, if any. */
export function setShortcut(action: ShortcutAction, binding: string | null): ShortcutAction | null {
  const map: Record<ShortcutAction, string | null> = { ...getShortcuts() };
  let displaced: ShortcutAction | null = null;
  if (binding !== null) {
    for (const { id } of SHORTCUT_ACTIONS) {
      if (id !== action && map[id] === binding) {
        map[id] = null;
        displaced = id;
      }
    }
  }
  map[action] = binding;
  persist(map);
  return displaced;
}

export function resetShortcut(action: ShortcutAction): ShortcutAction | null {
  return setShortcut(action, DEFAULT_SHORTCUTS[action]);
}

export function resetAllShortcuts(): void {
  persist(DEFAULT_SHORTCUTS);
}

export function defaultShortcut(action: ShortcutAction): string {
  return DEFAULT_SHORTCUTS[action];
}

export function shortcutLabel(action: ShortcutAction): string {
  return SHORTCUT_ACTIONS.find(({ id }) => id === action)?.label ?? action;
}
