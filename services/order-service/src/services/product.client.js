'use strict';

const axios = require('axios');
const config = require('../config');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

// Failure here is fatal to the order — the product supplies the price.
async function fetchProduct(productId) {
  const url = `${config.productServiceUrl}/products/${productId}`;

  try {
    const response = await axios.get(url, { timeout: config.lookupTimeoutMs });
    return response.data.data;
  } catch (err) {
    if (err.response && err.response.status === 404) {
      throw new AppError('Product not found', 404);
    }
    if (err.response && err.response.status === 422) {
      throw new AppError('productId must be a valid id', 422);
    }

    logger.error('Product lookup failed', { productId, error: err.message });
    throw new AppError('Product service unavailable', 503);
  }
}

module.exports = { fetchProduct };
