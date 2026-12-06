# Shell Room

A self-hosted web terminal for one operator on Linux. Split, resize, swap, and zoom
panes across saved workspaces. Search terminal output, customize keyboard shortcuts,
and choose from twelve light and dark themes.

![Dracula workbench with three terminal panes and the workspace sidebar](docs/screenshots/workbench.png)

Shells keep running when you close the browser or lose your connection. One tab
controls the workbench at a time; another can take over. After a server restart,
layouts come back, but shells start fresh and previous output is gone.

## Install and run

Use Linux with Node.js 24 (24.15.0 or later) or 26+. Building `node-pty` requires
Python 3, `make`, and a C++ compiler.

```bash
npm ci
npm run build
cp .env.example .env
# Set TERMINAL_SECRET in .env to a strong secret (24–512 characters).
npm start
```

Open <http://127.0.0.1:3000/login> and enter your secret. If port 3000 is taken,
run `PORT=3100 npm start` and open <http://127.0.0.1:3100/login>.

If npm skips dependency build scripts, run `npm install-scripts approve node-pty esbuild`
and `npm rebuild node-pty esbuild`, then run `npm run build`.

## Panes and shortcuts

Drag a pane's numbered handle onto another pane to swap them without restarting the
shells. With the keyboard, focus a handle and press Enter, then do the same on the
other handle. Escape cancels the swap.

An exiting shell closes its pane if the workspace has another pane. If it's the last
pane, or if the shell exited while you were detached, the pane keeps its output and offers
**Restart**. Closing a pane or deleting a workspace attempts to stop the managed
shell process groups. Jobs in separate process groups may survive.

In **Settings**, you can change or clear the shortcuts. Defaults include
`Alt+Shift+S` to split right, `Alt+Shift+V` to split down, and `Alt+Shift+F` to search.

![Daybreak workbench with the light and dark theme picker open](docs/screenshots/themes.png)

## Configuration

See [`.env.example`](.env.example) for settings, including the shell, working directory,
and workspace limits. Layouts are saved to `state.json` in `STATE_DIR` (by default
`$XDG_STATE_HOME/web-terminal` or `~/.local/state/web-terminal`). Terminal input and
output aren't written to disk by the workbench.

### Remote access

The app grants shell access with the server user's permissions. It refuses to run as
root and binds to `127.0.0.1` by default. Keep the Node server off the public internet.
For remote access, use a trusted HTTPS reverse proxy that forwards WebSockets, set
`COOKIE_SECURE=true`, and configure `ALLOWED_ORIGINS` and `ALLOWED_HOSTS` to match
the browser origin and forwarded Host header.

## Development

With `.env` set up, run `npm run dev` and open <http://127.0.0.1:5173/login>.
Vite proxies API and WebSocket traffic to the backend on `PORT` (3000 by default).

Run `npm run check` for type checks, lint, tests (including real PTYs), and production
builds. See [browser QA](docs/QA.md).

## License

[MIT](LICENSE)
