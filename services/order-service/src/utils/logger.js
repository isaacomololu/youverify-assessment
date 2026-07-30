'use strict';

const SERVICE = process.env.SERVICE_NAME || 'order-service';

/**
 * Emit one structured log line.
 * @param {'info'|'warn'|'error'} level
 * @param {string} message
 * @param {object} [meta] Extra fields to serialise alongside the message.
 */
function log(level, message, meta) {
  const line = { level, service: SERVICE, message };
  if (meta) line.meta = meta;
  // eslint-disable-next-line no-console
  console[level === 'error' ? 'error' : 'log'](JSON.stringify(line));
}

module.exports = {
  /**
   * @param {string} message
   * @param {object} [meta] Extra fields to serialise alongside the message.
   */
  info: (message, meta) => log('info', message, meta),
  /**
   * @param {string} message
   * @param {object} [meta] Extra fields to serialise alongside the message.
   */
  warn: (message, meta) => log('warn', message, meta),
  /**
   * @param {string} message
   * @param {object} [meta] Extra fields to serialise alongside the message.
   */
  error: (message, meta) => log('error', message, meta),
};
