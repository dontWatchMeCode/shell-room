import { useEffect, useId, useRef, useState } from 'react';
import { THEMES, type Appearance, type ThemeMode } from '../../shared/themes.js';
import { selectTheme, setAppearance, useTheme } from '../theme.js';
import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from './Icons.js';

const APPEARANCES = [
  { value: 'light', label: 'Light', Icon: SunIcon },
  { value: 'dark', label: 'Dark', Icon: MoonIcon },
  { value: 'system', label: 'System', Icon: MonitorIcon },
] as const satisfies readonly { value: Appearance; label: string; Icon: typeof SunIcon }[];

const GROUPS: readonly { mode: ThemeMode; label: string }[] = [
  { mode: 'light', label: 'Light themes' },
  { mode: 'dark', label: 'Dark themes' },
];

export function ThemePicker() {
  const { preference, theme } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target) !== true) {
        setOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointer);
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointer);
      document.removeEventListener('keydown', handleKey, true);
    };
  }, [open]);

  return (
    <div className="theme-picker" ref={rootRef}>
      <button
        ref={toggleRef}
        type="button"
        className={open ? 'icon-btn icon-btn-active' : 'icon-btn'}
        aria-label="Choose theme"
        title={`Theme: ${theme.name}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <PaletteIcon />
      </button>
      {open ? (
        <div id={panelId} className="theme-panel" role="dialog" aria-label="Theme" data-shortcut-ignore>
          <div className="appearance-tabs" role="group" aria-label="Appearance">
            {APPEARANCES.map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                className="appearance-tab"
                aria-pressed={preference.appearance === value}
                onClick={() => {
                  setAppearance(value);
                }}
              >
                <Icon size={14} />
                {label}
              </button>
            ))}
          </div>
          {GROUPS.map((group) => (
            <div key={group.mode} className="theme-group" role="radiogroup" aria-label={group.label}>
              <p className="theme-group-label" aria-hidden="true">
                {group.label}
              </p>
              <div className="theme-grid">
                {THEMES.filter((option) => option.mode === group.mode).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    className="theme-option"
                    aria-checked={preference[group.mode] === option.id}
                    data-current={theme.id === option.id ? '' : undefined}
                    onClick={() => {
                      selectTheme(option.id);
                    }}
                  >
                    <span className="theme-swatches" aria-hidden="true">
                      {[option.palette.background, option.palette.primary, option.palette.accent].map(
                        (color) => (
                          <span key={color} style={{ backgroundColor: color }} />
                        ),
                      )}
                    </span>
                    <span className="theme-name">{option.name}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
