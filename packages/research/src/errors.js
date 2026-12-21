/** `fatal` means every further call would fail too (bad key, no credits left), so the run should stop. */
export class WebError extends Error {
  constructor(message, { fatal = false } = {}) { super(message); this.name = 'WebError'; this.fatal = fatal; }
}
