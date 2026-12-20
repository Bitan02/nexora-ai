import { AppError } from '@nexora/shared';
import { Prisma } from '@nexora/database';

/** @param {any} logger */
export function errorHandler(logger) {
  // eslint-disable-next-line no-unused-vars
  return (err, req, res, _next) => {
    let status = 500;
    let body = { code: 'internal', message: 'An unexpected error occurred' };

    if (err instanceof AppError) {
      status = err.status;
      body = { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
    } else if (err?.type === 'entity.parse.failed') {
      status = 400;
      body = { code: 'validation_error', message: 'Malformed JSON body' };
    } else if (err?.type === 'entity.too.large') {
      status = 413;
      body = { code: 'validation_error', message: 'Request body too large' };
    } else if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      status = 409;
      body = { code: 'conflict', message: 'A record with these values already exists' };
    }

    if (status >= 500) logger.error({ err, requestId: req.id }, 'request failed');
    res.status(status).json({ error: { ...body, requestId: req.id } });
  };
}

export function notFoundHandler(_req, _res, next) {
  next(new AppError('not_found', 'Route not found'));
}
