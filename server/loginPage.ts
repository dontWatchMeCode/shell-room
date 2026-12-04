import { THEME_BOOT_SCRIPT, themeStyleSheet } from '../shared/themes.js';

export function renderLoginPage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Unlock terminal</title>
<script nonce="${nonce}">${THEME_BOOT_SCRIPT}</script>
<style nonce="${nonce}">${themeStyleSheet()}</style>
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    background: var(--background);
    color: var(--foreground);
    font: 13px/1.5 ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace;
    padding: 24px;
  }
  main { width: min(100%, 360px); padding: 22px; background: var(--card); border: 1px solid var(--border); }
  h1 { margin: 0 0 4px; font-size: 15px; font-weight: 600; color: var(--heading); }
  p { margin: 0 0 20px; color: var(--muted-foreground); font-size: 12px; }
  label { display: block; margin-bottom: 6px; font-size: 12px; color: var(--muted-foreground); }
  input {
    width: 100%;
    padding: 8px 10px;
    border: 1px solid var(--input);
    border-radius: 0;
    background: var(--background);
    color: var(--heading);
    font: inherit;
    outline: none;
  }
  input:focus-visible { border-color: var(--primary); outline: 1px solid var(--primary); }
  button {
    width: 100%;
    margin-top: 12px;
    padding: 8px 12px;
    border: 1px solid var(--primary);
    border-radius: 0;
    background: var(--primary);
    color: var(--primary-foreground);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  button:hover { filter: brightness(1.08); }
  button:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
  button:disabled { opacity: 0.6; cursor: wait; }
  #error { min-height: 20px; margin: 12px 0 0; color: var(--destructive); font-size: 12px; }
</style>
</head>
<body>
<main>
  <h1>Web terminal</h1>
  <p>Enter the operator secret to open the workspace.</p>
  <form id="login-form">
    <label for="secret">Operator secret</label>
    <input id="secret" name="secret" type="password" autocomplete="current-password" autofocus required>
    <button id="submit" type="submit">Unlock</button>
    <p id="error" role="alert" aria-live="polite"></p>
  </form>
</main>
<script nonce="${nonce}">
  const form = document.getElementById('login-form');
  const secret = document.getElementById('secret');
  const submit = document.getElementById('submit');
  const error = document.getElementById('error');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      const response = await fetch('/api/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret: secret.value })
      });
      if (!response.ok) {
        let message = 'Login failed';
        try {
          const data = await response.json();
          if (typeof data.error === 'string') message = data.error;
        } catch {}
        throw new Error(message);
      }
      window.location.replace('/');
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : 'Login failed';
      secret.focus();
      secret.select();
    } finally {
      submit.disabled = false;
    }
  });
</script>
</body>
</html>`;
}
