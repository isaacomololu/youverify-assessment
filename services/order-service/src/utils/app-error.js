'use strict';

/**
 * An error that carries an intended HTTP status code.
 * Anything thrown that is not an AppError becomes a 500.
 */
class AppError extends Error {
  /**
   * @param {string} message Safe to show the caller.
   * @param {number} statusCode HTTP status to respond with.
   */
  constructor(message, statusCode) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
