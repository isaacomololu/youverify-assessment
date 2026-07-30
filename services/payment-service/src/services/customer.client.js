'use strict';

const axios = require('axios');
const config = require('../config');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * Confirm the customer exists. Unknown or malformed ids are 404.
 * @param {string} customerId
 * @returns {Promise<object>}
 */
async function fetchCustomer(customerId) {
  const url = `${config.customerServiceUrl}/customers/${customerId}`;

  try {
    const response = await axios.get(url, { timeout: config.lookupTimeoutMs });
    return response.data.data;
  } catch (err) {
    if (err.response && (err.response.status === 404 || err.response.status === 422)) {
      throw new AppError('Customer not found', 404);
    }

    logger.error('Customer lookup failed', { customerId, error: err.message });
    throw new AppError('Customer service unavailable', 503);
  }
}

module.exports = { fetchCustomer };
