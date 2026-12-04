import type { ConnectionState, ConnectionStatus } from '../connection.js';
import { useSettledValue } from '../useSettledValue.js';
import { ShortcutSettings } from './ShortcutSettings.js';
import { ThemePicker } from './ThemePicker.js';
import { LogoutIcon, MenuIcon, RestartIcon } from './Icons.js';

interface TopBarProps {
  sidebarOpen: boolean;
  workspaceName: string;
  paneCount: number;
  connection: ConnectionState;
  busyAction: string | null;
  loggingOut: boolean;
  onToggleSidebar: () => void;
  onTakeOver: () => void;
  onReconnect: () => void;
  onLogout: () => void;
}

const isTransientConnection = (status: ConnectionStatus): boolean =>
  status === 'connecting' || status === 'syncing' || status === 'offline';

const isBusy = (action: string | null): boolean => action !== null;

function connectionLabel(status: ConnectionStatus): string {
  switch (status) {
    case 'connecting':
      return 'Connecting';
    case 'syncing':
      return 'Syncing';
    case 'connected':
      return 'Connected';
    case 'waiting':
      return 'Another tab controls';
    case 'taken-over':
      return 'Taken over';
    case 'offline':
      return 'Reconnecting';
  }
}

export function TopBar({
  sidebarOpen,
  workspaceName,
  paneCount,
  connection,
  busyAction,
  loggingOut,
  onToggleSidebar,
  onTakeOver,
  onReconnect,
  onLogout,
}: TopBarProps) {
  const shownConnection = useSettledValue(connection.status, isTransientConnection);
  const shownBusyAction = useSettledValue(busyAction, isBusy);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleSidebar}
          aria-label={sidebarOpen ? 'Hide workspaces' : 'Show workspaces'}
          aria-expanded={sidebarOpen}
          aria-controls="workspace-sidebar"
        >
          <MenuIcon />
        </button>
        <span className="brand">Terminal workbench</span>
        <span className="topbar-separator" aria-hidden="true" />
        <span className="current-workspace" title={workspaceName}>
          {workspaceName}
        </span>
        <span className="current-meta">{paneCount === 1 ? '1 pane' : `${String(paneCount)} panes`}</span>
      </div>
      <div className="topbar-right">
        {shownBusyAction === null ? null : (
          <span key={shownBusyAction} className="busy-action status-fade" aria-live="polite">
            {shownBusyAction}…
          </span>
        )}
        {shownConnection === null ? null : (
          <span
            key={shownConnection}
            className={`connection connection-${shownConnection} status-fade`}
            aria-live="polite"
          >
            <span className="status-dot" aria-hidden="true" />
            {connectionLabel(shownConnection)}
          </span>
        )}
        {connection.status === 'waiting' ? (
          <button type="button" className="btn btn-small" onClick={onTakeOver}>
            Take over
          </button>
        ) : null}
        {shownConnection === 'taken-over' || shownConnection === 'offline' ? (
          <button type="button" className="btn btn-small" onClick={onReconnect}>
            <RestartIcon size={13} />
            Reconnect
          </button>
        ) : null}
        <ThemePicker />
        <ShortcutSettings />
        <button
          type="button"
          className="icon-btn"
          onClick={onLogout}
          aria-label="Log out"
          title="Log out"
          disabled={loggingOut}
        >
          <LogoutIcon />
        </button>
      </div>
    </header>
  );
}
