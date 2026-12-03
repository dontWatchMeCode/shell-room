import { randomBytes } from 'node:crypto';
import { constantTimeEqual } from './secureCompare.js';

/** Owns the single HTTP mutation capability for the current controller. */
export class ControllerAuthority {
  private token: string | null = null;
  private authToken: string | null = null;

  issue(authToken: string): string {
    const token = randomBytes(24).toString('base64url');
    this.token = token;
    this.authToken = authToken;
    return token;
  }

  validate(token: string | undefined, authToken: string): boolean {
    if (token === undefined || this.token === null || this.authToken === null) {
      return false;
    }
    return (
      constantTimeEqual(token, this.token) &&
      constantTimeEqual(authToken, this.authToken)
    );
  }

  clear(token: string | null): void {
    if (token !== null && this.token === token) {
      this.token = null;
      this.authToken = null;
    }
  }

  clearCurrent(): void {
    this.token = null;
    this.authToken = null;
  }
}
