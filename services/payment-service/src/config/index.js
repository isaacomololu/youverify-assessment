'use strict';

/**
 * Environment-derived configuration for payment-service, including the
 * transaction-history worker that runs inside this same process.
 *
 * Lookups (customer / order / product) run in parallel, so wall time is
 * roughly LOOKUP_TIMEOUT_MS + PUBLISH_TIMEOUT_MS and must stay under
 * order-service's PAYMENT_TIMEOUT_MS (default 2000). Defaults: 400 + 1500.
 */
module.exports = {
  serviceName: 'payment-service',
  port: Number(process.env.PORT) || 3004,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/transactions_db',
  rabbitUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  rabbitRetries: Number(process.env.RABBITMQ_RETRIES) || 10,
  rabbitRetryDelayMs: Number(process.env.RABBITMQ_RETRY_DELAY_MS) || 3000,
  customerServiceUrl: process.env.CUSTOMER_SERVICE_URL || 'http://localhost:3001',
  productServiceUrl: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  // Runtime-only: do not Docker-depends_on order-service (order depends on
  // payment for health, which would deadlock). Payments are only requested
  // after order-service has already persisted the order.
  orderServiceUrl: process.env.ORDER_SERVICE_URL || 'http://localhost:3003',
  lookupTimeoutMs: Number(process.env.LOOKUP_TIMEOUT_MS) || 400,
  // Must stay below order-service's PAYMENT_TIMEOUT_MS (default 2000).
  publishTimeoutMs: Number(process.env.PUBLISH_TIMEOUT_MS) || 1500,
};
