'use strict';

const mongoose = require('mongoose');
const logger = require('./logger');

/**
 * Connect to MongoDB, retrying with linear backoff so container start
 * order does not matter.
 * @param {string} uri MongoDB connection string.
 * @param {{ retries?: number, delayMs?: number }} [opts]
 * @returns {Promise<void>}
 */
async function connectWithRetry(uri, opts = {}) {
  const retries = opts.retries ?? 10;
  const delayMs = opts.delayMs ?? 3000;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      logger.info('Connected to MongoDB');
      return;
    } catch (err) {
      logger.warn('MongoDB connection failed', {
        attempt,
        retries,
        error: err.message,
      });
      if (attempt === retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

module.exports = { connectWithRetry };
