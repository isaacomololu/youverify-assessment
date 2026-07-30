'use strict';

const axios = require('axios');
const config = require('../config');
const logger = require('../utils/logger');

// If payment fails the order still stands as `pending` and the customer still gets a 201.

async function requestPayment(args) {
  const url = `${config.paymentServiceUrl}/payments`;

  try {
    const response = await axios.post(url, args, {
      timeout: config.paymentTimeoutMs,
    });
    return response.data.data;
  } catch (err) {
    logger.error('Payment request failed', {
      orderId: args.orderId,
      error: err.message,
    });
    return null;
  }
}

module.exports = { requestPayment };
