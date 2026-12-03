# Browser QA record

Manual browser QA of the production build from an earlier pass, plus automated checks
from the current tree. The browser scenarios were not rerun for the current review, so
they describe the build at that time. This records results only; it does not add runtime
dependencies.

## Environment

- Isolated instance on `http://127.0.0.1:3100` with a temporary `STATE_DIR` under
  `/tmp/opencode`. The operator secret was supplied through the environment and is not
  recorded here.
- Port 3000 may already be in use; the QA instance used the documented `PORT` override
  instead of taking over that port. See [Configuration](../README.md#configuration).
- The QA instance ran as a standalone process with isolated state.
- Optional screenshots live in `/tmp/opencode/web-terminal-browser-qa`, outside the
  repository. They are evidence for this QA pass, not required to use or verify the app.

## Scenarios verified

| Area | Result |
| --- | --- |
| Real shell input | Actual key presses and clipboard paste events reached the shell; Unicode output rendered. |
| Interrupts | `Ctrl+C` interrupted the foreground job without affecting later input. |
| Alternate screen | Terminal escape sequences entered and left the alternate screen, restoring previous output. |
| Nested splits | Split the focused pane repeatedly to nine panes in one workspace; existing shells kept running. |
| Pane close | Cancel kept the pane; confirm removed it. Process-group cleanup is also covered by real-PTY tests. |
| Workspaces | Create, inline rename, and delete with confirmation all persisted. |
| Zoom | Keyboard zoom filled the workspace and restored the layout. |
| Resizing | Mouse and keyboard divider resizing worked; ratios survived a reload. |
| Refresh | Reloaded during a running shell, kept the same PID, and retained output produced while disconnected. |
| Takeover | A second tab showed the takeover prompt; taking over attached without spawning a shell. |
| Exited shell | Exited panes showed the final screen and restarted on request. |
| Controller permissions | Waiting controls were disabled; direct mutation with valid CSRF but no controller capability returned 403. |
| Stale takeover | Taking over after another tab created a workspace loaded the current workspace list and active layout. |
| Logout revocation | Logout in a waiting tab signed out the active controller sharing its login session. |
| Expired reconnect | Reconnect after another tab logged out returned to login instead of retrying indefinitely. |
| Reauthentication | Re-login in another tab refreshed the old tab's CSRF token on reconnect; logout then revoked the new shared session. |
| Session replacement | Successful login from a separate browser signed out the old controller and waiting tabs; an invalid login left the controller connected. |
| Divider save failure | Aborted the ratio PUT in the browser; an error appeared and the divider returned to its persisted position. |

By design, a server restart does not preserve live sessions. Restored panes appear
**stopped** and require an explicit restart.

## Defects found and fixed

- Mounting a newly nested split crashed in `react-resizable-panels`; the imperative
  initial `setLayout` was removed. External ratio synchronization now waits for panel
  registration instead of writing layout during initial mount.
- A waiting tab dropped its takeover message because normal sends required connected
  status; takeover can now send on an open waiting socket.
- Terminal search used the xterm.js proposed results API without enabling
  `allowProposedApi`; the option is now set and covered by a jsdom regression test.
- Rapid layout and workspace mutations could complete out of order; client mutations now
  run through `SerialQueue` with bounded request timeouts and apply each successful result.
- Narrow pane headers could overflow into neighboring panes; titles and status now
  collapse or wrap within each pane using container queries.

## Automated checks

`npm run check` passes:

- Strict TypeScript, including `noUncheckedIndexedAccess` and
  `exactOptionalPropertyTypes`.
- Type-aware ESLint with zero warnings.
- Vitest, including real-PTY backend/process-group cleanup tests, controller and logout
  security tests, ordered mutations, bounded snapshot fallback and Retry handling,
  Unicode-safe output chunking, login rate limiting, restored split constraints, and
  jsdom xterm search regression.
- Final run: **63 tests passed across 15 files**.
- Production Vite client build and Node server build.

The current review found no P0/P1 blockers. Known non-blocking build warnings: the client
bundle is about 772 kB raw (218 kB gzip), above Vite's chunk-size advisory, and Rollup
reports upstream pure-annotation warnings.

## Not covered

- Input during a pending snapshot and the pane retry overlay in a browser.
- Persistent serializer failure and cleanup of separate job-control groups.
- Reverse-proxy TLS and public-host deployment.
- Non-Linux hosts.
- Multiple operators or user accounts.
- Live process restoration after a server restart, which is intentionally unsupported.
