# Web terminal workbench

A single-user, authenticated terminal workbench for Linux. It runs real shells on the
server host and exposes them through a tiling browser UI.

- Recursive horizontal and vertical splits with draggable, keyboard-resizable dividers.
- Real PTYs owned by the server, independent of browser mounts and layout changes.
- Reconnect after refresh or network loss with a serialized terminal snapshot.
- Workspace and layout persistence with validated JSON state.
- One controlling browser connection; another tab can take over explicitly.
- Search, copy/paste, pane zoom, focus movement, exit status, automatic close of exited
  panes when another remains, and explicit restart.
- Bounded output queues and scrollback, flow control, and process-group cleanup.
- Loopback-first security with cookie auth, origin/host checks, CSRF, and CSP.
- Twelve light and dark themes for the UI and terminal, following the system or a fixed mode.

## Requirements

- Linux (developed and tested on Linux only).
- Node.js 24 or newer. Node 26 is used in this environment.
- Native build prerequisites for `node-pty`: Python 3, `make`, and a C++ compiler.
- A desktop browser with WebSocket and Clipboard API support.

`node-pty` is a native module. The repository's `package.json` records npm install-script
approval for `node-pty` and `esbuild`. If scripts are blocked by your npm configuration:

```bash
npm install-scripts approve node-pty esbuild
npm rebuild node-pty
```

## Install and run

```bash
npm install
npm run build
cp .env.example .env
# edit .env and set a strong TERMINAL_SECRET
npm start
```

Open <http://127.0.0.1:3000/login> and enter the operator secret. The browser receives an
HttpOnly, SameSite=Strict session cookie and is redirected to the workbench.

If port 3000 is already in use, start with another port and use the matching URL, for
example `PORT=3100 npm start` then <http://127.0.0.1:3100/login>.

For development:

```bash
cp .env.example .env
# Set TERMINAL_SECRET in .env to a strong secret (24–512 characters).
PORT=3100 npm run dev
```

Open <http://127.0.0.1:5173/login> and enter your `TERMINAL_SECRET`. Dev mode loads `.env`;
exported variables take precedence. Vite proxies HTTP and WebSocket traffic to the backend's
`PORT` (3000 by default). The example uses 3100 to avoid a conflict on port 3000.

`npm start` loads `.env` when present (`node --env-file-if-exists`). The production server
serves the built `dist/` directory and the API on one port.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `TERMINAL_SECRET` | required | Operator secret, 24–512 characters. |
| `HOST` | `127.0.0.1` | Bind address. Non-loopback binds log a warning. |
| `PORT` | `3000` | HTTP/WebSocket port. |
| `STATE_DIR` | XDG state dir | Private state directory for `state.json`. |
| `SHELL` | login shell | Executable launched for each pane. |
| `TERMINAL_CWD` | `$HOME` | Initial working directory for shells. |
| `ALLOWED_ORIGINS` | loopback origins | Comma-separated exact browser origins. |
| `ALLOWED_HOSTS` | loopback Host values | Comma-separated exact `Host` headers. |
| `COOKIE_SECURE` | `false` | Mark the session cookie `Secure`; use with HTTPS. |
| `SESSION_TTL_HOURS` | `168` | In-memory login lifetime. |
| `MAX_SESSIONS` | `40` | Maximum managed sessions (running and exited panes). |
| `MAX_WORKSPACES` | `20` | Maximum workspaces. |
| `MAX_PANES_PER_WORKSPACE` | `12` | Maximum panes in one workspace. |
| `SCROLLBACK` | `2000` | Bounded headless scrollback rows. |
| `DEV_MODE` | `false` | Allow the Vite dev origin on port 5173. |
| `STATIC_DIR` | `./dist` | Built UI directory. |

Workspace names, pane IDs, layout trees, split ratios, focus, and the active workspace are
stored in `STATE_DIR/state.json` with `0600` permissions. Restored layouts are validated
against the same pane, nesting, and split-ratio limits as live edits. Terminal output and
input are never written to disk.

## Using the workbench

- Create workspaces in the sidebar; rename inline with the pencil action; delete with confirmation.
- Split the focused pane to the right or downward; drag dividers to resize.
- Click a pane to focus it. The focus outline in the theme's accent color wraps the whole
  pane, header included.
- Pane headers show compact `[N]` labels. Each pane region is named `Pane N terminal` for
  assistive technology; the handle's accessible name is `Swap Pane N`.
- In a split workspace, drag a header's three-dot `[N]` handle onto another pane, or select
  two handles in turn. Enter selects a focused handle; Escape on a handle cancels. Positions
  are saved, and split sizes and running shells survive the swap. View-local UI such as an
  open search may reset.
- Zoom the focused pane to fill the workspace; restore with the same button.
- Search uses the focused pane's search control.
- The palette button in the top bar picks Light, Dark, or System mode and a theme per mode.
  The choice is stored in the browser and applied before first paint.
- After a server restart, restored panes start fresh shells when first opened. A live
  shell exit, at any status code, closes its pane automatically when the workspace has
  another pane; the workspace is never deleted. The last pane keeps its final output and a
  **Restart** action, as does a pane that exited before you reattach.
- Manually closing a pane or deleting a workspace asks for confirmation and signals termination of
  the managed shell process group. The close pane dialog focuses **Close pane** once it
  opens and is enabled; Enter confirms and Escape cancels. Closing the browser does not
  terminate shells.

### Keyboard shortcuts

These are handled before the terminal receives the key. Avoid browser-reserved shortcuts.
Change, clear, or reset any of them under **Settings** (the cog in the top bar); bindings
must include Ctrl, Alt, or Meta, or use F1–F12. Assigning a combination already in use
moves it to the new action. Bindings are stored in the browser. Defaults:

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+S` | Split focused pane right |
| `Alt+Shift+V` | Split focused pane down |
| `Alt+Shift+H/J/K/L` | Focus pane left/down/up/right |
| `Alt+Shift+Z` | Toggle pane zoom |
| `Alt+Shift+W` | Close focused pane (confirmation) |
| `Alt+Shift+F` | Search focused pane |
| `Alt+Shift+N` | New workspace |
| `Alt+Shift+1…9` | Switch workspace by sidebar order |
| `Ctrl+Shift+C` | Copy terminal selection |
| `Ctrl+Shift+V` | Paste into the terminal |

Not configurable:

| Shortcut | Action |
| --- | --- |
| `Enter` / `Shift+Enter` | Search next / previous (in search field) |
| `Escape` | Close search |

## Security

This application grants shell access with the server user's permissions. Treat the secret
and the state directory as sensitive.

- The server refuses to run as root and binds to loopback by default.
- All UI pages except the login page, all APIs, static assets, and WebSocket upgrades
  require an authenticated session cookie.
- Authentication uses an operator secret and an HttpOnly, SameSite=Strict cookie. Secrets
  are never put in URLs or browser storage.
- Successful login replaces all existing operator sessions and signs out their tabs.
  Invalid login attempts and unauthenticated API probes do not clear cookies or revoke
  sessions. Tabs in the current login can still share the session cookie and explicitly
  take over control.
- Mutating requests require an exact `Origin` and a CSRF token. `Host` headers are
  allowlisted. WebSocket upgrades check authentication, `Origin`, and `Host`.
- Workspace and pane mutations also require an `x-controller-token` capability bound
  to the active WebSocket and authenticated session. Waiting tabs cannot mutate state;
  takeover rotates the capability and refreshes the latest workspace state.
- Logout and session expiry revoke associated WebSockets (close code `4003`), including
  waiting tabs. An expired connection cannot take over or continue shell input. If the
  logout HTTP response is lost after the socket reports revocation, the tab still signs
  out.
- The UI is served with a restrictive CSP; OSC 8 links are restricted to `http`/`https`;
  no clipboard-write escape sequence addon is loaded.
- JSON bodies are bounded, WebSocket payloads are bounded, and terminal dimensions,
  message types, IDs, names, and layouts are validated with Zod.
- Output queues, headless scrollback, and session/workspace/pane counts are bounded. PTY
  output is paused above a high watermark and resumes below a low watermark.
- Explicit pane close and server shutdown signal the PTY process group, with a SIGKILL
  fallback even if its shell leader has already exited. Shutdown rejects new work before
  awaiting process-group cleanup. Shell environments omit `TERMINAL_SECRET`.
- Login attempts are rate limited by client address once a valid request body has been
  read; the check and failure count run synchronously. The in-memory address table is
  bounded, and when full, unseen addresses are refused until entries expire. Session
  tokens are kept in memory; restarting the server requires logging in again.

For remote use, terminate TLS at a trusted reverse proxy, set `COOKIE_SECURE=true`, and
configure `ALLOWED_ORIGINS` and `ALLOWED_HOSTS` for the public hostname, including
WebSocket forwarding. Do not expose the Node server directly to the internet.

## Tests and checks

```bash
npm run typecheck   # strict TypeScript including noUncheckedIndexedAccess
npm run lint        # type-aware flat ESLint
npm test            # Vitest unit + real-PTY backend integration tests
npm run build       # Vite client + Node server
npm run check       # all of the above
```

The integration tests start the real HTTP/WebSocket server on loopback with temporary
state, authenticate, spawn real `bash` PTYs, exercise input, Unicode, Ctrl-C, resize,
snapshots, reconnect, process survival, takeover, malformed messages, restart, and
security rejection paths. Regression coverage includes HUP-ignoring child cleanup,
retained exited panes, controller capabilities, logout revocation including a lost logout
response, ordered mutations, bounded snapshots and Unicode-safe output chunks, login rate
limiting, restored split constraints, pane exit handling, and jsdom xterm search. The
latest validated suite has 86 tests across 20 files.
Browser QA results are recorded in [docs/QA.md](docs/QA.md).

The production build emits non-blocking warnings: the client bundle is about 772 kB raw
(218 kB gzip), above Vite's chunk-size advisory, and Rollup reports upstream
pure-annotation warnings. Neither affects the passing checks.

## Architecture

```text
Browser
  React + react-resizable-panels + xterm.js (fit/search)
        | same-origin HTTP + WebSocket
Node server
  auth, origin/host checks, CSRF, Zod validation, bounded queues
  workspace store + session registry + single-controller hub
  node-pty + headless @xterm/headless + serialize addon
        |
  operator's shell and child programs
```

Layouts are recursive `leaf` or `split` nodes. The server owns sessions, while the browser
owns rendering. Every mounted terminal subscribes to its pane; unmounting detaches the
client but leaves the PTY and headless screen running. Reattaching waits for all queued
output to be parsed before serializing a snapshot, then forwards later output in order.
Snapshots reduce scrollback as needed to fit the 8,000,000-character cap. If no snapshot
can be serialized, the pane shows the error and a **Retry pane** action, and accepts no
input until a snapshot applies. Retry is manual; the pane does not retry on its own. If
retries keep failing, open another pane or workspace to continue.
To close the failed pane without deleting its workspace, split it first if it is the
only pane. Closing it terminates the managed shell process group on a best-effort basis.

## Known limitations

- Linux-first; Windows and macOS are not validated.
- Shell processes survive browser refresh and network loss, but not a server restart.
  Layouts are restored, but each reopened pane starts a fresh shell without prior scrollback.
- Process-group cleanup is best effort and bounded. It does not reach jobs that moved into
  a separate job-control group, and a small race remains between checking that the group
  exists and signaling it.
- Single operator, single controlling browser connection. There are no user accounts or
  shared sessions.
- TLS is not built in; use a trusted reverse proxy.
- Session tokens are memory-only, so a server restart also invalidates browser sessions.
- No transcript/input logging, port discovery, SSH connection management, file manager,
  or collaboration features.
- Full-screen TUI support depends on the programs installed on the host; the PTY is
  spawned as `xterm-256color`.
- Some Linux desktops use `Alt+Shift` for keyboard-layout switching. If a shortcut is
  intercepted, every action is also available as a clickable control.
