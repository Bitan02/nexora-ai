import { randomUUID } from 'node:crypto';

const VALID = /^[A-Za-z0-9._-]{8,128}$/;

/** Accepts a well-formed inbound X-Request-Id, otherwise generates one. */
export function requestId(req, res, next) {
  const inbound = req.get('x-request-id');
  req.id = inbound && VALID.test(inbound) ? inbound : randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}
