/** Error codes mapped to HTTP status. Kept in one place so API and worker agree. */
export const ERROR_STATUS = /** @type {const} */ ({
  validation_error: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  internal: 500,
  unavailable: 503,
});

/** @typedef {keyof typeof ERROR_STATUS} ErrorCode */

export class AppError extends Error {
  /**
   * @param {ErrorCode} code
   * @param {string} message
   * @param {unknown} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_STATUS[code] ?? 500;
    this.details = details;
  }
}

export const notFound = (what = 'Resource') => new AppError('not_found', `${what} not found`);
export const forbidden = (msg = 'You do not have permission to do this') => new AppError('forbidden', msg);
export const conflict = (msg) => new AppError('conflict', msg);
