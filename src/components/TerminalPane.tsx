import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import type { PaneSessionState } from '../../shared/protocol.js';
import type { ConnectionManager } from '../connection.js';
import { TERMINAL_OPTIONS, searchOptions, terminalTheme } from '../terminalConfig.js';
import { getShortcuts, matchShortcut, shortcutTitle, useShortcuts } from '../shortcuts.js';
import { useTheme } from '../theme.js';
import { useSettledValue } from '../useSettledValue.js';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  RestartIcon,
  RestoreIcon,
  SearchIcon,
  SplitHorizontalIcon,
  SplitVerticalIcon,
  ZoomIcon,
} from './Icons.js';

type PaneStatus = PaneSessionState['status'] | 'connecting';

const isConnecting = (status: PaneStatus): boolean => status === 'connecting';
const PANE_DRAG_TYPE = 'application/x-web-terminal-pane';

function statusLabel(status: PaneStatus, exitCode: number | null): string {
  switch (status) {
    case 'connecting':
      return 'connecting';
    case 'running':
      return 'running';
    case 'exited':
      return exitCode === null ? 'exited' : `exited ${String(exitCode)}`;
    case 'stopped':
      return 'stopped';
  }
}

/** Shows "Pane 2" as "[2]" in the header; accessible names keep the full label. */
function compactPaneLabel(label: string): string {
  const number = /^Pane (\d+)$/.exec(label)?.[1];
  return number === undefined ? label : `[${number}]`;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

interface TerminalPaneProps {
  paneId: string;
  label: string;
  focused: boolean;
  zoomed: boolean;
  canClose: boolean;
  mutationsDisabled: boolean;
  connection: ConnectionManager;
  onFocus: () => void;
  onSplit: (axis: 'row' | 'column') => void;
  onToggleZoom: () => void;
  onRequestClose: () => void;
  onRestart: () => void;
  onExited: () => void;
  swap?: {
    selected: boolean;
    canDrop: boolean;
    select: () => void;
    cancel: () => void;
    startDrag: () => void;
    endDrag: () => void;
    drop: () => void;
  } | undefined;
}

export function TerminalPane({
  paneId,
  label,
  focused,
  zoomed,
  canClose,
  mutationsDisabled,
  connection,
  onFocus,
  onSplit,
  onToggleZoom,
  onRequestClose,
  onRestart,
  onExited,
  swap,
}: TerminalPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const snapshotAppliedRef = useRef(false);
  const focusedRef = useRef(focused);

  const [status, setStatus] = useState<PaneStatus>('connecting');
  const [attachError, setAttachError] = useState<string | null>(null);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [signal, setSignal] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResult, setSearchResult] = useState({ index: -1, count: 0 });
  const shownStatus = useSettledValue<PaneStatus>(status, isConnecting);
  const { theme } = useTheme();
  const shortcuts = useShortcuts();
  const handleExited = useEffectEvent(onExited);

  focusedRef.current = focused;

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) {
      return;
    }

    snapshotAppliedRef.current = false;
    const terminal = new Terminal({ ...TERMINAL_OPTIONS });
    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    terminal.loadAddon(fitAddon);
    terminal.loadAddon(searchAddon);
    terminal.open(host);
    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;

    let frame: number | null = null;
    const fit = (): void => {
      if (host.clientWidth === 0 || host.clientHeight === 0) {
        return;
      }
      try {
        fitAddon.fit();
      } catch {
        return;
      }
      if (snapshotAppliedRef.current) {
        connection.sendResize(paneId, clamp(terminal.cols, 20, 500), clamp(terminal.rows, 5, 300));
      }
    };
    const scheduleFit = (): void => {
      if (frame !== null) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = null;
        fit();
      });
    };

    const resizeObserver = new ResizeObserver(scheduleFit);
    resizeObserver.observe(host);
    window.addEventListener('resize', scheduleFit);
    fit();

    const dataSubscription = terminal.onData((data) => {
      if (snapshotAppliedRef.current) {
        connection.sendInput(paneId, data);
      }
    });
    const titleSubscription = terminal.onTitleChange((nextTitle) => {
      setTitle(nextTitle.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 80));
    });
    const searchResultsSubscription = searchAddon.onDidChangeResults((event) => {
      setSearchResult({ index: event.resultIndex, count: event.resultCount });
    });

    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown') {
        return true;
      }
      const action = matchShortcut(event, getShortcuts());
      if (action === 'copy' && terminal.hasSelection()) {
        void navigator.clipboard.writeText(terminal.getSelection()).catch(() => undefined);
        return false;
      }
      if (action === 'paste') {
        void navigator.clipboard
          .readText()
          .then((text) => {
            if (text.length > 0) {
              terminal.paste(text);
            }
          })
          .catch(() => undefined);
        return false;
      }
      return true;
    });

    const unsubscribe = connection.subscribePane(paneId, {
      onSnapshot: (message) => {
        snapshotAppliedRef.current = false;
        setAttachError(null);
        setStatus(message.state.status);
        setExitCode(message.state.exitCode);
        setSignal(message.state.signal);
        terminal.reset();
        terminal.resize(message.cols, message.rows);
        const finish = (): void => {
          snapshotAppliedRef.current = true;
          terminal.scrollToBottom();
          fit();
          if (focusedRef.current) {
            terminal.focus();
          }
        };
        if (message.data.length === 0) {
          finish();
        } else {
          terminal.write(message.data, finish);
        }
      },
      onOutput: (message) => {
        terminal.write(message.data);
      },
      onExit: (message) => {
        setStatus(message.state.status);
        setExitCode(message.state.exitCode);
        setSignal(message.state.signal);
        handleExited();
      },
      onClosed: () => {
        snapshotAppliedRef.current = false;
        setAttachError(null);
        setStatus('stopped');
        setExitCode(null);
        setSignal(null);
      },
      onAttachError: (message) => {
        snapshotAppliedRef.current = false;
        setAttachError(message);
      },
    });

    return () => {
      unsubscribe();
      resizeObserver.disconnect();
      window.removeEventListener('resize', scheduleFit);
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }
      dataSubscription.dispose();
      titleSubscription.dispose();
      searchResultsSubscription.dispose();
      terminal.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
    };
  }, [connection, paneId]);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (terminal !== null) {
      terminal.options.theme = terminalTheme(theme);
    }
    // Re-run after the terminal is recreated for a new pane or connection.
  }, [connection, paneId, theme]);

  useEffect(() => {
    if (focused && !searchOpen) {
      terminalRef.current?.focus();
    }
  }, [focused, searchOpen]);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!focused) {
      return;
    }
    const handler = (event: KeyboardEvent): void => {
      if (document.querySelector('dialog[open]') !== null) {
        return;
      }
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('[data-shortcut-ignore]') !== null) {
        return;
      }
      if (!event.repeat && matchShortcut(event, getShortcuts()) === 'search') {
        event.preventDefault();
        event.stopPropagation();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handler, true);
    return () => {
      window.removeEventListener('keydown', handler, true);
    };
  }, [focused]);

  const runSearch = (value: string, direction: 'next' | 'previous'): void => {
    const searchAddon = searchAddonRef.current;
    if (searchAddon === null) {
      return;
    }
    if (value.length === 0) {
      searchAddon.clearDecorations();
      setSearchResult({ index: -1, count: 0 });
      return;
    }
    if (direction === 'next') {
      searchAddon.findNext(value, searchOptions(theme));
    } else {
      searchAddon.findPrevious(value, searchOptions(theme));
    }
  };

  const closeSearch = (): void => {
    searchAddonRef.current?.clearDecorations();
    setSearchOpen(false);
    setQuery('');
    setSearchResult({ index: -1, count: 0 });
    terminalRef.current?.focus();
  };

  const resultLabel =
    query.length === 0
      ? ''
      : searchResult.count === 0
        ? 'No matches'
        : `${String(searchResult.index + 1)} / ${String(searchResult.count)}`;

  return (
    <section
      className={`pane${focused ? ' pane-focused' : ''}${zoomed ? ' pane-zoomed' : ''}`}
      aria-label={`${label} terminal`}
      data-pane-drop-target={swap?.canDrop && dragOver ? '' : undefined}
      onMouseDown={onFocus}
      onDragOverCapture={(event) => {
        if (event.dataTransfer.types.includes(PANE_DRAG_TYPE)) {
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = swap?.canDrop ? 'move' : 'none';
          setDragOver(swap?.canDrop === true);
        }
      }}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
          setDragOver(false);
        }
      }}
      onDropCapture={(event) => {
        if (event.dataTransfer.types.includes(PANE_DRAG_TYPE)) {
          event.preventDefault();
          event.stopPropagation();
          setDragOver(false);
          if (swap?.canDrop) {
            swap.drop();
          }
        }
      }}
    >
      <header className="pane-header">
        <div className="pane-heading">
          {swap === undefined ? (
            <span className="pane-label" title={label}>{compactPaneLabel(label)}</span>
          ) : (
            <button
              type="button"
              className="pane-label pane-swap-handle"
              title="Drag to swap, or select two panes"
              aria-label={`Swap ${label}`}
              aria-pressed={swap.selected}
              draggable
              onMouseDown={(event) => {
                event.stopPropagation();
              }}
              onClick={swap.select}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  swap.cancel();
                }
              }}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData(PANE_DRAG_TYPE, '');
                swap.startDrag();
              }}
              onDragEnd={swap.endDrag}
            >
              <svg width="5" height="13" viewBox="0 0 5 13" fill="currentColor" aria-hidden="true">
                <circle cx="2.5" cy="2.5" r="1" />
                <circle cx="2.5" cy="6.5" r="1" />
                <circle cx="2.5" cy="10.5" r="1" />
              </svg>
              {compactPaneLabel(label)}
            </button>
          )}
          <span className="pane-title" title={title.length > 0 ? title : 'Shell'}>
            {title.length > 0 ? title : 'Shell'}
          </span>
          {shownStatus === null ? (
            <span className="pane-status pane-status-pending" aria-hidden="true" />
          ) : (
            <span key={shownStatus} className={`pane-status pane-status-${shownStatus} status-fade`}>
              <span className="status-dot" aria-hidden="true" />
              {statusLabel(shownStatus, exitCode)}
              {signal === null ? null : <span className="pane-signal"> · signal {String(signal)}</span>}
            </span>
          )}
        </div>
        <div className="pane-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={`Search ${label}`}
            title={shortcutTitle('Search', shortcuts.search)}
            onClick={() => {
              setSearchOpen((value) => !value);
            }}
          >
            <SearchIcon size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Split ${label} to the right`}
            title={shortcutTitle('Split right', shortcuts.splitRight)}
            onClick={() => {
              onSplit('row');
            }}
            disabled={mutationsDisabled}
          >
            <SplitHorizontalIcon size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Split ${label} downward`}
            title={shortcutTitle('Split down', shortcuts.splitDown)}
            onClick={() => {
              onSplit('column');
            }}
            disabled={mutationsDisabled}
          >
            <SplitVerticalIcon size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={zoomed ? 'Restore pane layout' : `Zoom ${label}`}
            title={shortcutTitle(zoomed ? 'Restore layout' : 'Zoom pane', shortcuts.toggleZoom)}
            onClick={onToggleZoom}
            disabled={mutationsDisabled}
          >
            {zoomed ? <RestoreIcon size={15} /> : <ZoomIcon size={15} />}
          </button>
          {status === 'exited' || status === 'stopped' ? (
            <button
              type="button"
              className="icon-btn"
              aria-label={`Restart ${label}`}
              title="Restart shell"
              onClick={onRestart}
              disabled={mutationsDisabled}
            >
              <RestartIcon size={15} />
            </button>
          ) : null}
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            aria-label={`Close ${label}`}
            title={canClose ? shortcutTitle('Close pane', shortcuts.closePane) : 'The last pane cannot be closed'}
            onClick={onRequestClose}
            disabled={!canClose || mutationsDisabled}
          >
            <CloseIcon size={15} />
          </button>
        </div>
      </header>
      <div className="pane-body">
        <div ref={hostRef} className="terminal-host" />
        {searchOpen ? (
          <div className="search-bar" role="search" data-shortcut-ignore>
            <SearchIcon size={14} />
            <input
              ref={searchInputRef}
              aria-label="Search terminal"
              value={query}
              placeholder="Find"
              onChange={(event) => {
                const next = event.target.value;
                setQuery(next);
                runSearch(next, 'next');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  runSearch(query, event.shiftKey ? 'previous' : 'next');
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  closeSearch();
                }
              }}
            />
            <span className="search-count" aria-live="polite">
              {resultLabel}
            </span>
            <button
              type="button"
              className="icon-btn small"
              aria-label="Previous match"
              title="Previous match"
              onClick={() => {
                runSearch(query, 'previous');
              }}
            >
              <ChevronLeftIcon size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              aria-label="Next match"
              title="Next match"
              onClick={() => {
                runSearch(query, 'next');
              }}
            >
              <ChevronRightIcon size={14} />
            </button>
            <button
              type="button"
              className="icon-btn small"
              aria-label="Close search"
              title="Close search"
              onClick={closeSearch}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        ) : null}
        {attachError !== null ? (
          <div className="pane-exit" role="status">
            <span>{attachError}</span>
            <button
              type="button"
              onClick={() => {
                const terminal = terminalRef.current;
                if (terminal !== null) {
                  connection.sendResize(paneId, clamp(terminal.cols, 20, 500), clamp(terminal.rows, 5, 300));
                }
                connection.retryPane(paneId);
              }}
              disabled={mutationsDisabled}
            >
              Retry pane
            </button>
          </div>
        ) : status === 'exited' || status === 'stopped' ? (
          <div className="pane-exit" role="status">
            <span>
              {status === 'stopped'
                ? 'Could not start a shell. Free a session slot or check the server logs, then retry.'
                : `Shell exited${exitCode === null ? '' : ` with code ${String(exitCode)}`}.`}
            </span>
            <button
              type="button"
              className="btn btn-small"
              onClick={onRestart}
              disabled={mutationsDisabled}
            >
              <RestartIcon size={13} />
              Restart
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
