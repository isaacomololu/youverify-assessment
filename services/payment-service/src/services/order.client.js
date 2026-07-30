'use strict';

const axios = require('axios');
const config = require('../config');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * Confirm the order exists. Unknown ids are 404.
 * @param {string} orderId
 * @returns {Promise<object>}
 */
async function fetchOrder(orderId) {
  const url = `${config.orderServiceUrl}/orders/${orderId}`;

  try {
    const response = await axios.get(url, { timeout: config.lookupTimeoutMs });
    return response.data.data;
  } catch (err) {
    if (err.response && (err.response.status === 404 || err.response.status === 422)) {
      throw new AppError('Order not found', 404);
    }

    logger.error('Order lookup failed', { orderId, error: err.message });
    throw new AppError('Order service unavailable', 503);
  }
}

module.exports = { fetchOrder };
