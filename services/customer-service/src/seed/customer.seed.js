'use strict';

const Customer = require('../models/customer.model');
const logger = require('../utils/logger');

/** Keyed on email for idempotency. */
const SEED_CUSTOMERS = [
  {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+2348012345678',
  },
  {
    name: 'Grace Hopper',
    email: 'grace@example.com',
    phone: '+2348098765432',
  },
];

/**
 * Insert the seed customers if they are absent. Safe to run on every boot:
 * `$setOnInsert` means an existing record is never overwritten.
 * A failure here is logged but never fatal — the service can still serve reads.
 * @returns {Promise<{ inserted: number }>}
 */
async function seedCustomers() {
  let inserted = 0;

  for (const customer of SEED_CUSTOMERS) {
    try {
      const result = await Customer.updateOne(
        { email: customer.email },
        { $setOnInsert: customer },
        { upsert: true }
      );
      inserted += result.upsertedCount || 0;
    } catch (err) {
      logger.error('Failed to seed customer', {
        email: customer.email,
        error: err.message,
      });
    }
  }

  logger.info('Customer seed complete', { inserted, total: SEED_CUSTOMERS.length });
  return { inserted };
}

module.exports = { seedCustomers, SEED_CUSTOMERS };
