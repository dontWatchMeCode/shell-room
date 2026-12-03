import type { ConnectionState } from '../connection.js';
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

function connectionLabel(state: ConnectionState): string {
  switch (state.status) {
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
        {busyAction === null ? null : (
          <span className="busy-action" aria-live="polite">
            {busyAction}…
          </span>
        )}
        <span className={`connection connection-${connection.status}`} aria-live="polite">
          <span className="status-dot" aria-hidden="true" />
          {connectionLabel(connection)}
        </span>
        {connection.status === 'waiting' ? (
          <button type="button" className="btn btn-small" onClick={onTakeOver}>
            Take over
          </button>
        ) : null}
        {connection.status === 'taken-over' || connection.status === 'offline' ? (
          <button type="button" className="btn btn-small" onClick={onReconnect}>
            <RestartIcon size={13} />
            Reconnect
          </button>
        ) : null}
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
