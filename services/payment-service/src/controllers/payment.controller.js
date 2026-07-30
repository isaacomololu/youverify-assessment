'use strict';

const { randomUUID } = require('crypto');
const { publishPaymentCompleted } = require('../messaging/publisher');
const { fetchCustomer } = require('../services/customer.client');
const { fetchOrder } = require('../services/order.client');
const { fetchProduct } = require('../services/product.client');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/** Fields that must be present, non-empty strings. */
const REQUIRED_STRING_FIELDS = ['customerId', 'orderId', 'productId'];

/**
 * Validate the payment request body. Amount is not accepted — it is taken
 * from product-service using productId.
 * @param {object} body
 * @throws {AppError} 422 on the first problem found.
 */
function validatePaymentBody(body) {
  for (const field of REQUIRED_STRING_FIELDS) {
    const value = body[field];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new AppError(`${field} is required`, 422);
    }
  }
}

/**
 * @param {object} product
 * @returns {number}
 * @throws {AppError}
 */
function amountFromProduct(product) {
  const amount = product && product.price;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    throw new AppError('Product price is not payable', 422);
  }
  return amount;
}

/**
 * Ensure the order record matches the customer and product on the payment.
 * @param {object} order
 * @param {string} customerId
 * @param {string} productId
 * @throws {AppError} 404 when ids do not line up with the order
 */
function assertOrderIdsMatch(order, customerId, productId) {
  if (order.customerId !== customerId) {
    throw new AppError('Customer not found', 404);
  }
  if (order.productId !== productId) {
    throw new AppError('Product not found', 404);
  }
}

/**
 * POST /payments
 * Demonstration stub: no money moves. Confirms customer, order, and product
 * exist (404 if any id is wrong), takes amount from product.price, mints a
 * reference, and publishes to RabbitMQ. Publish failures are absorbed — 201
 * still, because order-service treats payment as off the critical path.
 */
async function createPayment(req, res, next) {
  try {
    validatePaymentBody(req.body);

    const { customerId, orderId, productId } = req.body;

    const [product, , order] = await Promise.all([
      fetchProduct(productId),
      fetchCustomer(customerId),
      fetchOrder(orderId),
    ]);

    assertOrderIdsMatch(order, customerId, productId);
    const amount = amountFromProduct(product);

    const paymentReference = `pay_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const payload = {
      customerId,
      orderId,
      productId,
      amount,
      paymentReference,
      status: 'success',
      occurredAt: new Date().toISOString(),
    };

    try {
      const published = await publishPaymentCompleted(payload);
      if (!published) {
        logger.warn('Transaction not queued', { orderId });
      }
    } catch (err) {
      logger.error('Publish attempt failed', { orderId, error: err.message });
    }

    res.status(201).json({
      message: 'Payment processed',
      data: { paymentReference, orderId, amount, status: 'success' },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createPayment,
  validatePaymentBody,
  amountFromProduct,
  assertOrderIdsMatch,
};
