import { useState, type SyntheticEvent } from 'react';
import { TerminalIcon } from './Icons.js';

interface LoginScreenProps {
  busy: boolean;
  error: string | null;
  onLogin: (secret: string) => Promise<void>;
}

export function LoginScreen({ busy, error, onLogin }: LoginScreenProps) {
  const [secret, setSecret] = useState('');

  const submit = async (): Promise<void> => {
    if (secret.length === 0) {
      return;
    }
    await onLogin(secret);
  };

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submit();
  };

  return (
    <main className="login-shell">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="login-mark">
          <TerminalIcon size={22} />
        </div>
        <h1 id="login-title">Web terminal</h1>
        <p className="login-subtitle">Enter the operator secret to open the workspace.</p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="operator-secret">Operator secret</label>
          <input
            id="operator-secret"
            type="password"
            autoComplete="current-password"
            value={secret}
            onChange={(event) => {
              setSecret(event.target.value);
            }}
            autoFocus
            required
            data-shortcut-ignore
          />
          <button type="submit" className="btn btn-primary login-submit" disabled={busy || secret.length === 0}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
          <p className="login-error" role="alert" aria-live="polite">
            {error ?? ''}
          </p>
        </form>
        <p className="login-note">Shells run on this host as the server user.</p>
      </section>
    </main>
  );
}
