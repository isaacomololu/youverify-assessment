'use strict';

const { v4: uuidv4 } = require('uuid');
const Order = require('../models/order.model');
const { fetchCustomer } = require('../services/customer.client');
const { fetchProduct } = require('../services/product.client');
const { requestPayment } = require('../services/payment.client');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * @param {object} body
 * @throws {AppError} 422 on the first problem found.
 */
function validateCreateOrderBody(body) {
  for (const field of ['customerId', 'productId']) {
    const value = body[field];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new AppError(`${field} is required`, 422);
    }
  }

  if (body.amount !== undefined) {
    if (
      typeof body.amount !== 'number' ||
      !Number.isFinite(body.amount) ||
      body.amount <= 0
    ) {
      throw new AppError('amount must be a number greater than 0', 422);
    }
  }
}

/**
 * @param {number|undefined} requestedAmount
 * @param {number} productPrice
 * @returns {number}
 * @throws {AppError}
 */
function resolveAmount(requestedAmount, productPrice) {
  if (requestedAmount === undefined) {
    return productPrice;
  }

  if (requestedAmount !== productPrice) {
    throw new AppError(
      `amount does not match the product price of ${productPrice}`,
      422
    );
  }

  return requestedAmount;
}

/**
 * The full orchestration:
 *   1. confirm the customer exists (fatal on failure)
 *   2. confirm the product exists and is in stock (fatal on failure)
 *   3. reconcile the amount against the catalogue price
 *   4. persist the order as `pending` — before payment, because payment
 *      needs the generated orderId
 *   5. call payment-service with customerId/orderId/productId (payment
 *      resolves amount from the catalogue; absorbed on failure)
 *   6. respond with the four confirmation fields
 */
async function createOrder(req, res, next) {
  try {
    validateCreateOrderBody(req.body);

    const { customerId, productId } = req.body;

    await fetchCustomer(customerId);

    const product = await fetchProduct(productId);
    if (product.stock <= 0) {
      throw new AppError('Product is out of stock', 409);
    }

    const amount = resolveAmount(req.body.amount, product.price);

    const order = await Order.create({
      orderId: uuidv4(),
      customerId,
      productId,
      amount,
      orderStatus: 'pending',
      paymentReference: null,
    });

    logger.info('Order created', { orderId: order.orderId, customerId });

    // Payment is off the critical path. Any failure past this point is
    // logged and absorbed: the order stands and the customer gets a 201.
    try {
      const payment = await requestPayment({
        customerId,
        orderId: order.orderId,
        productId,
      });

      if (payment && payment.paymentReference) {
        order.paymentReference = payment.paymentReference;
        await order.save();
      } else {
        logger.warn('Order left without a payment reference', {
          orderId: order.orderId,
        });
      }
    } catch (err) {
      logger.error('Payment step failed', {
        orderId: order.orderId,
        error: err.message,
      });
    }

    res.status(201).json({
      message: 'Order created',
      data: order.toOrderConfirmation(),
    });
  } catch (err) {
    next(err);
  }
}

async function getOrder(req, res, next) {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) {
      throw new AppError('Order not found', 404);
    }

    res.status(200).json({
      message: 'Order retrieved',
      data: order.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createOrder,
  getOrder,
  validateCreateOrderBody,
  resolveAmount,
};
