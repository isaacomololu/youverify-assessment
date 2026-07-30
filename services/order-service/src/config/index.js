'use strict';

module.exports = {
  serviceName: 'order-service',
  port: Number(process.env.PORT) || 3003,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/orders_db',
  customerServiceUrl: process.env.CUSTOMER_SERVICE_URL || 'http://localhost:3001',
  productServiceUrl: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  paymentServiceUrl: process.env.PAYMENT_SERVICE_URL || 'http://localhost:3004',
  /** Customer and product lookups are fatal, so they get a longer budget. */
  lookupTimeoutMs: Number(process.env.LOOKUP_TIMEOUT_MS) || 5000,
  /**
   * Payment is off the critical path, so it gets a short leash. Must stay
   * above payment-service's PUBLISH_TIMEOUT_MS (default 1500), or a
   * slow-but-alive broker can make this service give up on a payment that
   * payment-service's publish later confirms anyway.
   */
  paymentTimeoutMs: Number(process.env.PAYMENT_TIMEOUT_MS) || 2000,
};
