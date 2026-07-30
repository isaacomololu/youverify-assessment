'use strict';

const logger = require('../utils/logger');

/**
 * Resolve the status for a non-operational (non-AppError) error. A
 * well-formed 4xx set by an upstream layer — e.g. express.json()'s
 * body-parse SyntaxError, which carries `status: 400` — is honoured as-is:
 * it describes a client mistake, not a server fault. Anything else,
 * including a missing status or a 5xx one, is not a "client status" and
 * falls through to the opaque 500 below.
 * @param {Error} err
 * @returns {number|null} The 4xx status to use, or null if none applies.
 */
function resolveClientStatus(err) {
  const candidate = err.status || err.statusCode;
  return Number.isInteger(candidate) && candidate >= 400 && candidate < 500
    ? candidate
    : null;
}

/**
 * Terminal Express error handler. Renders AppError with its own status and
 * message. A non-AppError 4xx (e.g. a malformed JSON request body rejected
 * by express.json()) renders with its own status too, since that reports a
 * client mistake, not a server fault. Anything else becomes an opaque 500
 * so internals do not leak.
 */
// eslint-disable-next-line no-unused-vars
function errorMiddleware(err, req, res, next) {
  let statusCode;
  let message;

  if (err.isOperational) {
    statusCode = err.statusCode;
    message = err.message;
  } else {
    const clientStatus = resolveClientStatus(err);
    statusCode = clientStatus || 500;
    message = clientStatus ? err.message : 'Internal server error';
  }

  logger.error('Request failed', {
    method: req.method,
    path: req.originalUrl,
    statusCode,
    error: err.message,
  });

  res.status(statusCode).json({ message });
}

module.exports = errorMiddleware;
