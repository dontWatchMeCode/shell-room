export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code = 'request-error') {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}
