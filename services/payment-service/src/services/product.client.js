'use strict';

const axios = require('axios');
const config = require('../config');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * Fetch a product so payment can take amount from the catalogue price.
 * Unknown or malformed ids are 404.
 * @param {string} productId
 * @returns {Promise<{ id: string, price: number, stock: number, name?: string, description?: string }>}
 */
async function fetchProduct(productId) {
  const url = `${config.productServiceUrl}/products/${productId}`;

  try {
    const response = await axios.get(url, { timeout: config.lookupTimeoutMs });
    return response.data.data;
  } catch (err) {
    if (err.response && (err.response.status === 404 || err.response.status === 422)) {
      throw new AppError('Product not found', 404);
    }

    logger.error('Product lookup failed', { productId, error: err.message });
    throw new AppError('Product service unavailable', 503);
  }
}

module.exports = { fetchProduct };
