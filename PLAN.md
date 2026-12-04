# Web tiling terminal — research and plan

## Recommendation

Build a single-user, Linux-first web application: React + TypeScript UI,
xterm.js terminals, resizable split panes, and a Node.js PTY/WebSocket backend.
One long-running server serves both the built UI and API on one port.

Assumptions: shells run on the server host, under its OS user; desktop browser;
personal use rather than a shared hosting service. Confirm these before implementation.

A static web server cannot launch host shells. Serverless/short-lived hosting is
also unsuitable for persistent PTYs and WebSockets.

## Research findings

| Option | Strength | Limitation for this project |
| --- | --- | --- |
| cmux | Reference UX: workspace sidebar, nested splits, keyboard navigation, attention indicators | Native application built on Ghostty; not a drop-in web frontend |
| ttyd | Ready-made web terminal; authentication, TLS, origin checking, custom command | Best shortcut if terminal-rendered tmux tiling is sufficient; custom GUI workspace/pane management still needs work |
| WeTTY | Browser terminal with SSH/login support | Better fit for SSH access than a purpose-built local tiling workspace |
| xterm.js + node-pty | Established browser emulator and real interactive PTYs; full control over workspace UX | We own session lifecycle, reconnect synchronization, flow control, and security |
| tmux | Keeps programs alive independently of web clients and the web application | Extra dependency/integration; not necessary merely to survive browser refresh |

**Decision:** custom UI using established terminal/panel components, not a terminal emulator
written from scratch. If graphical pane controls are unnecessary, ttyd + tmux is
the smallest existing solution and may eliminate the need to build this application.

## MVP experience

- Compact workspace sidebar; create, rename, switch, and delete workspaces.
- Each workspace starts with one real shell.
- Split focused pane left/right or top/bottom; nested splits and draggable dividers.
- Visible focus, pane title, connection status, shell exit status.
- Keyboard actions: split, focus adjacent pane, switch workspace, zoom pane, close pane.
  Avoid browser-reserved shortcuts; retain clickable controls for every action.
- Copy/paste, selection, scrollback, terminal search, full-screen TUI support.
- Reconnect after refresh/network loss without spawning replacement shells.
- Explicit close terminates the pane's managed process group, with confirmation;
  a browser disconnect or workspace switch does not terminate it.
- Persist workspace names, pane IDs, layout tree, and split ratios on the server.

Not MVP: embedded browser, agent orchestration, SSH connection manager, port discovery,
file manager, collaboration, multiple user accounts, drag-and-drop docking, plugins,
or live process restoration after server/machine restart.

## Architecture

```text
Browser
  React workspace UI + react-resizable-panels
  xterm.js + fit/search addons per terminal pane
        | same-origin HTTP + WebSocket
Node.js server
  authentication / origin checks / validated messages
  workspace store + session registry
  node-pty + headless xterm/serialize state per live session
        |
  user's shell and child programs
```

- Frontend build: Vite; no SSR needed. Production uses the Node server, not the dev server.
- Backend: small HTTP application with a maintained WebSocket library; no external broker.
- Layout: recursive split node `{ id, axis, ratio, children }` or terminal leaf
  `{ paneId, sessionId }`; keep layout operations separate from terminal IO.
- State: validated JSON file with atomic replacement in a private application-state
  directory. No database needed for this single-user scope. Exclude terminal output
  from disk by default because it can contain secrets.
- Keep terminal/session identity independent of React mounting and layout changes.
- One controlling browser connection initially; a second tab shows a takeover prompt.
  This avoids competing terminal sizes and conflicting layout edits.

### Session and reconnect contract

- Server owns PTYs, not WebSocket connections. Disconnected sessions remain running
  until explicitly closed or the server stops; expose a session list and set a cap.
- Headless xterm maintains bounded screen/scrollback state while clients are absent.
- Reattach using a serialized snapshot at its original dimensions, then resize.
  Establish an ordered snapshot/live-output boundary so output is neither missed nor duplicated.
- Serialize after pending terminal writes have been parsed. Handle exit during reattach.
- Bounded IO queues and high/low-watermark flow control prevent fast output from
  exhausting memory. A disconnected client must not leave a shell permanently paused;
  continue draining output into bounded headless state.
- On clean server shutdown, stop managed process groups. On restart, restore layout
  and start fresh shells when panes first attach. Reattaching to a shell exited during
  the current server run does not restart it.
- If live sessions must survive application restarts, decide before implementation:
  use tmux as session owner from the start rather than bolting on a second PTY system.
  tmux itself does not preserve live processes across a machine reboot.

## Security and deployment

This application grants shell access with the server user's permissions.

- Bind loopback by default. Require authentication for UI, APIs, and WebSocket upgrade,
  including local use; validate Host and browser Origin against explicit allowed values.
- Use an operator-supplied strong secret exchanged for an HttpOnly, SameSite session
  cookie; Secure cookie over HTTPS. No bearer secrets in URLs or browser localStorage.
- Protect mutating HTTP requests against CSRF; reject unauthorized session access.
- Validate message type, pane/session ID, integer terminal dimensions, input lengths,
  and creation limits. Launch a configured shell using executable/argument arrays.
- Treat titles, shell metadata, hyperlinks, and terminal escape sequences as untrusted.
  No raw HTML rendering or automatic clipboard-write escape handling; permit safe link schemes only.
- Run unprivileged; never as root. No transcript/input logging by default.
- Initial access: localhost or SSH tunnel. Remote deployment additionally needs HTTPS
  and a correctly configured authenticated proxy or private network, including WebSockets.
- Prefer a host service when host tools/files are required. Docker shells run inside
  the container, not automatically on the host; avoid privileged mode and Docker socket mounts.
- Document native node-pty build prerequisites and a supported Node LTS version.

## Delivery sequence and acceptance

1. **Working terminal vertical slice**
   - One authenticated server, one browser terminal, shell input/output, resize, exit.
   - Verify shell editing, Ctrl-C, Unicode, paste, and a full-screen TUI.
2. **Tiling**
   - Recursive splits, resize, focus, zoom, close, minimum pane sizes.
   - Unit tests for split/remove/tree normalization and focus selection.
   - Splitting/remounting must not restart existing shells.
3. **Workspaces and reliable reconnect**
   - Server-persisted layouts, session registry, headless snapshots, takeover behavior.
   - Refresh during a running job preserves its process and readable screen.
   - Test reconnect with concurrent output, alternate-screen TUI, exit, and resize.
4. **Operational hardening and packaging**
   - Resource limits, flow control, process-group cleanup, startup/shutdown behavior.
   - Reject unauthorized/cross-origin requests; test oversized and malformed messages.
   - Test rapid split/close, high-volume output, hidden workspaces, disconnected output,
     and sustained use with 8–12 panes. Check memory remains bounded.
   - Production build/start commands, sample environment file, service/proxy documentation.

Each phase ends with a working application. Add cmux-style bell/unread indicators,
shell-reported working directory, and notification integration only after this baseline.
Do not infer “agent needs attention” reliably from output inactivity.

## Decisions to confirm

1. Host shells or SSH to other machines? Default: host shells on Linux.
2. Local/private access or public internet? Default: local/private, one user.
3. Browser refresh persistence or server-restart persistence too? Default: refresh only.
4. Custom graphical panes essential? Default: yes; otherwise trial ttyd + tmux first.

## Sources

- [cmux product/features](https://cmux.com/)
- [ttyd README and options](https://github.com/tsl0922/ttyd)
- [WeTTY README](https://github.com/butlerx/wetty)
- [xterm.js and headless terminal](https://github.com/xtermjs/xterm.js)
- [xterm.js serialization addon](https://github.com/xtermjs/xterm.js/tree/master/addons/addon-serialize)
- [xterm.js flow control](https://xtermjs.org/docs/guides/flowcontrol/)
- [node-pty lifecycle, security, flow control](https://github.com/microsoft/node-pty)
- [react-resizable-panels](https://github.com/bvaughn/react-resizable-panels)
- [tmux overview](https://github.com/tmux/tmux/wiki)

Library-specific recommendations checked against current Context7 documentation.
Package versions and platform support must be verified when implementation begins.

## Implementation status

Implemented in this repository as a single-user Linux-first application:

- React/Vite TypeScript workbench with xterm.js fit/search, recursive
  `react-resizable-panels` splits, focus, zoom, close confirmations, restart,
  search, copy/paste, and compact responsive workspace sidebar.
- Node HTTP/WebSocket server with cookie authentication, CSRF, exact
  Host/Origin allowlists, CSP, bounded JSON and WebSocket payloads, rate-limited
  login, Zod validation, and loopback binding by default.
- `node-pty` session registry with `@xterm/headless` + serialize snapshots,
  ordered snapshot/live boundaries, bounded output queues, watermark flow
  control, process-group termination, and bounded server shutdown cleanup.
- Persisted validated layouts, split ratios, focus, workspace CRUD, and active
  workspace selection in an atomic private JSON state file.
- Single controlling connection with explicit takeover and automatic promotion
  when the controller disconnects.
- Strict TypeScript (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`),
  type-aware flat ESLint, and Vitest tests covering layout, connection,
  serial queueing, security, the real-PTY backend, and jsdom pane/search rendering.
  Scripts: `typecheck`, `lint`, `test`, `build`, and `check`.
- Browser QA of the built application (an earlier manual pass, not rerun for the current
  automated review) covered real shell input and clipboard paste, Unicode, Ctrl-C,
  alternate-screen programs, restart of exited shells, nested splits through nine panes,
  pane close and workspace CRUD confirmations, zoom and resize persistence, refresh
  reattachment, and takeover. Results and fixed defects are in `docs/QA.md`.
- README, `.env.example`, `.gitignore`, and setup/security/shortcut/test docs.

Acceptance notes:

- Browser refresh reattaches to live sessions with a serialized screen snapshot;
  after a server restart, restored panes start fresh shells on first attach.
- High-volume output is bounded by queue limits, scrollback limits, and PTY
  pause/resume. Slow WebSocket clients are disconnected rather than buffered
  without limit.
- Tests cover split/remove/normalization, focus adjacency, layout validation,
  authentication hardening, CSRF/origin rejection, workspace CRUD, PTY input,
  Unicode, Ctrl-C, resize, reconnect/process survival, takeover, malformed
  messages, server-restart restoration, bounded snapshots and output chunks,
  login rate limiting, retained-pane cleanup, restored split constraints, xterm
  search with the proposed API, and nested pane-tree updates.
- Session tokens are intentionally memory-only; a server restart requires a new
  login. TLS remains the responsibility of a reverse proxy, as planned.
- Review hardening adds server-enforced controller capabilities for HTTP mutations,
  auth-session WebSocket revocation, refreshed takeover state, serialized focus/ratio
  updates, process-group escalation after leader exit, and shutdown acceptance gates.
- Follow-up hardening caps snapshots by reducing scrollback, adds a Retry action when no
  snapshot can be rendered, chunks output without splitting surrogate pairs, bounds the
  login address table, honors socket-confirmed logout after a lost HTTP response, and
  aligns restored split constraints with the UI.
- Invalid-state backup failures abort startup rather than overwriting the original file.
- Successful operator login revokes previous login sessions; tabs sharing the current
  session can take over. Failed divider saves restore authoritative persisted ratios.
