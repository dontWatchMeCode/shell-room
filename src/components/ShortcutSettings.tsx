import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  SHORTCUT_ACTIONS,
  SHORTCUT_GROUPS,
  bindingFromEvent,
  bindingProblem,
  bindingWarning,
  defaultShortcut,
  formatBinding,
  resetAllShortcuts,
  resetShortcut,
  setShortcut,
  shortcutLabel,
  useShortcuts,
  type ShortcutAction,
} from '../shortcuts.js';
import { SettingsIcon } from './Icons.js';
import { Modal } from './Modal.js';

interface Notice {
  action: ShortcutAction;
  tone: 'error' | 'info';
  text: string;
}

function assignmentNotice(action: ShortcutAction, binding: string | null, displaced: ShortcutAction | null): Notice | null {
  const parts = [
    displaced === null ? null : `Removed from “${shortcutLabel(displaced)}”.`,
    binding === null ? null : bindingWarning(binding),
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : { action, tone: 'info', text: parts.join(' ') };
}

export function ShortcutSettings() {
  const shortcuts = useShortcuts();
  const [open, setOpen] = useState(false);
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const close = (): void => {
    if (recording !== null) {
      setRecording(null);
      return;
    }
    setOpen(false);
    setNotice(null);
  };

  const record = (action: ShortcutAction, event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    if (recording !== action) {
      return;
    }
    const plain = !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey;
    if (plain && event.key === 'Tab') {
      setRecording(null);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (plain && event.key === 'Escape') {
      setRecording(null);
      return;
    }
    const binding = bindingFromEvent(event.nativeEvent);
    if (binding === null) {
      return;
    }
    const problem = bindingProblem(binding);
    if (problem !== null) {
      setNotice({ action, tone: 'error', text: `${formatBinding(binding)}: ${problem}` });
      return;
    }
    setNotice(assignmentNotice(action, binding, setShortcut(action, binding)));
    setRecording(null);
  };

  return (
    <>
      <button
        type="button"
        className={open ? 'icon-btn icon-btn-active' : 'icon-btn'}
        aria-label="Settings"
        title="Settings"
        onClick={() => {
          setOpen(true);
        }}
      >
        <SettingsIcon />
      </button>
      <Modal open={open} title="Settings" onClose={close} className="modal-settings">
        <section className="settings-section" aria-labelledby="shortcut-settings-title">
          <div className="settings-section-heading">
            <h3 id="shortcut-settings-title">Keyboard shortcuts</h3>
            <p>Click a shortcut, then press the new key combination. Stored in this browser.</p>
          </div>
          <div className="shortcut-list">
            {SHORTCUT_GROUPS.map((group) => (
              <div key={group} className="shortcut-group" role="group" aria-label={group}>
                <p className="shortcut-group-label" aria-hidden="true">
                  {group}
                </p>
                {SHORTCUT_ACTIONS.filter((action) => action.group === group).map(({ id, label }) => {
                  const binding = shortcuts[id];
                  const isRecording = recording === id;
                  const rowNotice = notice?.action === id ? notice : null;
                  return (
                    <div key={id} className="shortcut-row">
                      <span className="shortcut-label">{label}</span>
                      <button
                        type="button"
                        className={isRecording ? 'shortcut-key shortcut-key-recording' : 'shortcut-key'}
                        aria-label={`${label}: ${binding === null ? 'not set' : formatBinding(binding)}. ${isRecording ? 'Press the new keys, or Escape to cancel.' : 'Change shortcut.'}`}
                        onClick={() => {
                          setNotice(null);
                          setRecording(isRecording ? null : id);
                        }}
                        onKeyDown={(event) => {
                          record(id, event);
                        }}
                        onBlur={() => {
                          if (isRecording) {
                            setRecording(null);
                          }
                        }}
                      >
                        {isRecording ? 'Press keys…' : binding === null ? 'Not set' : <kbd>{formatBinding(binding)}</kbd>}
                      </button>
                      <span className="shortcut-actions">
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={binding === defaultShortcut(id)}
                          aria-label={`Reset ${label}`}
                          onClick={() => {
                            setNotice(assignmentNotice(id, defaultShortcut(id), resetShortcut(id)));
                          }}
                        >
                          Reset
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={binding === null}
                          aria-label={`Clear ${label}`}
                          onClick={() => {
                            setShortcut(id, null);
                            setNotice(null);
                          }}
                        >
                          Clear
                        </button>
                      </span>
                      {rowNotice === null ? null : (
                        <p
                          className={`shortcut-notice shortcut-notice-${rowNotice.tone}`}
                          role={rowNotice.tone === 'error' ? 'alert' : 'status'}
                        >
                          {rowNotice.text}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
        <div className="modal-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              resetAllShortcuts();
              setRecording(null);
              setNotice(null);
            }}
          >
            Reset all
          </button>
          <button type="button" className="btn btn-primary" onClick={close}>
            Done
          </button>
        </div>
      </Modal>
    </>
  );
}
