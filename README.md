# Web terminal workbench

A self-hosted web terminal for one operator on Linux. Shells run on the server and stay
running when you refresh the browser or lose your connection.

![Dracula workbench with three terminal panes, drag handles, and the workspace sidebar](docs/screenshots/workbench.png)

- Split, resize, swap, and zoom panes. The server saves your workspace layouts.
- Reconnect to running shells and restore the terminal screen. One browser tab controls
  the workbench at a time; another can take over.
- Search and copy terminal output, customize keyboard shortcuts, and choose from twelve
  light and dark themes.

## Install and run

You need Linux, Node.js 24 or newer, and a desktop browser with WebSocket and Clipboard
API support. Building `node-pty` requires Python 3, `make`, and a C++ compiler.

```bash
npm install
npm run build
cp .env.example .env
# edit .env and set a strong TERMINAL_SECRET
npm start
```

Open <http://127.0.0.1:3000/login> and enter the operator secret.

If port 3000 is in use, run `PORT=3100 npm start` and open
<http://127.0.0.1:3100/login>. The server loads `.env` if present and serves `dist/`
and the API on the same port.

### If npm blocks build scripts

The repository's `package.json` records install-script approval for `node-pty` and
`esbuild`. If your npm configuration still blocks the scripts:

```bash
npm install-scripts approve node-pty esbuild
npm rebuild node-pty
```

### Development

```bash
cp .env.example .env
# Set TERMINAL_SECRET in .env to a strong secret (24–512 characters).
PORT=3100 npm run dev
```

Open <http://127.0.0.1:5173/login> and enter your `TERMINAL_SECRET`. Vite proxies HTTP
and WebSocket traffic to the backend's `PORT` (3000 by default). Development mode loads
`.env`; exported variables take precedence.

## Using the workbench

### Workspaces and panes

- Create workspaces in the sidebar; rename inline with the pencil action; delete with confirmation.
- Split a pane right or down. Resize with the divider by dragging or using the arrow keys.
- Click a pane to focus it. The theme's accent color outlines the pane and its header.
- Drag the three-dot `[N]` handle onto another pane to swap positions. You can also select
  two handles: Enter selects the focused handle; Escape cancels. The swap saves the new
  positions and keeps split sizes and shells. An open search may reset.
- Zoom the focused pane to fill the workspace; restore with the same button.
- Use the pane's search button to find text in its output.

### Closing panes and restarting shells

When a live shell exits, its pane closes if the workspace has another pane. The last
pane stays open with its final output and a **Restart** button, as does a pane whose
shell exited while you were detached. After a server restart, restored panes start fresh
shells when first opened.

Closing a pane manually or deleting a workspace asks for confirmation and signals the
managed shell process group. In the close dialog, Enter confirms once **Close pane**
is enabled and focused; Escape cancels.

### Appearance

Use the palette button in the top bar to choose Light, Dark, or System and a theme for
each mode. The browser saves your choice and applies it before the page draws.

![Daybreak workbench with the theme picker open, showing six light and six dark palettes](docs/screenshots/themes.png)

### Keyboard shortcuts

Use **Settings** (the cog in the top bar) to change, clear, or reset the shortcuts below.
Use Ctrl, Alt, or Meta in a combination, or choose a function key. Avoid shortcuts your
browser reserves. Reusing a shortcut moves it to the new action. The browser saves your
bindings.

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

The server saves workspace names, pane IDs, layouts, split ratios, focus, and the active
workspace in `STATE_DIR/state.json` with `0600` permissions. It checks restored layouts
against the same limits as live edits. It does not write terminal input or output to disk.

## Security

This application grants shell access with the server user's permissions. Treat the secret
and the state directory as sensitive.

- The server refuses to run as root and binds to loopback by default.
- The workbench, its bundled assets, and WebSocket upgrades require an authenticated
  session cookie. The login page, login endpoint, session check, and favicon are public.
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
limiting, restored split constraints, pane exit handling, pane swaps, and terminal search.
See [browser QA results](docs/QA.md).

The production build can emit chunk-size and upstream pure-annotation warnings.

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

- Windows and macOS have not been tested.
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
