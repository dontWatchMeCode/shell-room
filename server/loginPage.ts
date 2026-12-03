export function renderLoginPage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Unlock terminal</title>
<style nonce="${nonce}">
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    background: #151c29;
    color: #b6c8dc;
    font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    padding: 24px;
  }
  main { width: min(100%, 340px); }
  h1 { margin: 0 0 4px; font-size: 17px; font-weight: 600; color: #e3ecf5; letter-spacing: -0.01em; }
  p { margin: 0 0 22px; color: #8499af; font-size: 13px; }
  label { display: block; margin-bottom: 6px; font-size: 12px; color: #94a9bf; }
  input {
    width: 100%;
    padding: 9px 11px;
    border: 1px solid #33445a;
    border-radius: 5px;
    background: #1b2534;
    color: #e3ecf5;
    font: inherit;
    outline: none;
  }
  input:focus-visible { border-color: #78a9de; box-shadow: 0 0 0 1px #78a9de; }
  button {
    width: 100%;
    margin-top: 12px;
    padding: 9px 12px;
    border: 1px solid #3f6690;
    border-radius: 5px;
    background: #294f76;
    color: #eaf2fa;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  button:hover { background: #305c88; }
  button:focus-visible { outline: 2px solid #78a9de; outline-offset: 2px; }
  button:disabled { opacity: 0.6; cursor: wait; }
  #error { min-height: 20px; margin: 12px 0 0; color: #dcae70; font-size: 12px; }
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
