'use strict';

const SERVICE = process.env.SERVICE_NAME;

/**
 * @param {'info'|'warn'|'error'} level
 * @param {string} message
 * @param {object} [meta] 
 */
function log(level, message, meta) {
  const line = { level, service: SERVICE, message };
  if (meta) line.meta = meta;
  console[level === 'error' ? 'error' : 'log'](JSON.stringify(line));
}

module.exports = {
  /**
   * @param {string} message
   * @param {object} [meta]
   */
  info: (message, meta) => log('info', message, meta),
  /**
   * @param {string} message
   * @param {object} [meta]
   */
  warn: (message, meta) => log('warn', message, meta),
  /**
   * @param {string} message
   * @param {object} [meta]
   */
  error: (message, meta) => log('error', message, meta),
};
