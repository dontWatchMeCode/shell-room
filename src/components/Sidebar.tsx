import { useState, type SyntheticEvent } from 'react';
import type { Workspace } from '../../shared/protocol.js';
import { PencilIcon, PlusIcon, TrashIcon } from './Icons.js';

interface SidebarProps {
  open: boolean;
  workspaces: readonly Workspace[];
  activeWorkspaceId: string;
  paneCounts: Readonly<Record<string, number>>;
  disabled: boolean;
  onCreate: () => void;
  onSelect: (workspaceId: string) => void;
  onRename: (workspaceId: string, name: string) => void;
  onDelete: (workspace: Workspace) => void;
}

export function Sidebar({
  open,
  workspaces,
  activeWorkspaceId,
  paneCounts,
  disabled,
  onCreate,
  onSelect,
  onRename,
  onDelete,
}: SidebarProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const beginRename = (workspace: Workspace): void => {
    if (disabled) {
      return;
    }
    setRenamingId(workspace.id);
    setRenameValue(workspace.name);
  };

  const finishRename = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (renamingId === null) {
      return;
    }
    const name = renameValue.trim();
    if (name.length > 0) {
      onRename(renamingId, name);
    }
    setRenamingId(null);
  };

  return (
    <aside id="workspace-sidebar" className={open ? 'sidebar sidebar-open' : 'sidebar'} aria-label="Workspaces">
      <div className="sidebar-heading">
        <span>Workspaces</span>
        <button
          type="button"
          className="icon-btn"
          onClick={onCreate}
          aria-label="New workspace"
          title="New workspace"
          disabled={disabled}
        >
          <PlusIcon />
        </button>
      </div>
      <nav className="workspace-list" aria-label="Workspace list">
        {workspaces.map((workspace) => {
          const active = workspace.id === activeWorkspaceId;
          const paneCount = paneCounts[workspace.id] ?? 0;
          if (workspace.id === renamingId) {
            return (
              <form key={workspace.id} className="workspace-rename" onSubmit={finishRename}>
                <label className="sr-only" htmlFor={`rename-${workspace.id}`}>
                  Workspace name
                </label>
                <input
                  id={`rename-${workspace.id}`}
                  value={renameValue}
                  onChange={(event) => {
                    setRenameValue(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      event.preventDefault();
                      setRenamingId(null);
                    }
                  }}
                  onBlur={() => {
                    setRenamingId(null);
                  }}
                  autoFocus
                  maxLength={64}
                  data-shortcut-ignore
                  disabled={disabled}
                />
              </form>
            );
          }
          return (
            <div key={workspace.id} className={active ? 'workspace-row active' : 'workspace-row'}>
              <button
                type="button"
                className="workspace-select"
                onClick={() => {
                  onSelect(workspace.id);
                }}
                aria-current={active ? 'page' : undefined}
                title={workspace.name}
                disabled={disabled}
              >
                <span className="workspace-name">{workspace.name}</span>
                <span className="workspace-meta">{paneCount === 1 ? '1 pane' : `${String(paneCount)} panes`}</span>
              </button>
              <div className="workspace-actions">
                <button
                  type="button"
                  className="icon-btn small"
                  onClick={() => {
                    beginRename(workspace);
                  }}
                  aria-label={`Rename ${workspace.name}`}
                  title="Rename workspace"
                  disabled={disabled}
                >
                  <PencilIcon size={14} />
                </button>
                <button
                  type="button"
                  className="icon-btn small"
                  onClick={() => {
                    onDelete(workspace);
                  }}
                  aria-label={`Delete ${workspace.name}`}
                  title={workspaces.length === 1 ? 'At least one workspace is required' : 'Delete workspace'}
                  disabled={disabled || workspaces.length === 1}
                >
                  <TrashIcon size={14} />
                </button>
              </div>
            </div>
          );
        })}
      </nav>
      <div className="sidebar-footer">
        <button type="button" className="btn sidebar-new" onClick={onCreate} disabled={disabled}>
          <PlusIcon size={14} />
          New workspace
        </button>
      </div>
    </aside>
  );
}
