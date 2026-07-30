'use strict';

const Product = require('../models/product.model');
const logger = require('../utils/logger');

/** Keyed on name for idempotency. */
const SEED_PRODUCTS = [
  {
    name: 'Mechanical Keyboard',
    description: 'Tactile 87-key board with hot-swappable switches.',
    price: 45000,
    stock: 12,
  },
  {
    name: 'Wireless Mouse',
    description: 'Six-button ergonomic mouse, 70-day battery.',
    price: 18500,
    stock: 30,
  },
  {
    name: '27-inch Monitor',
    description: '1440p IPS panel at 144Hz.',
    price: 210000,
    stock: 7,
  },
  {
    name: 'USB-C Hub',
    description: 'Seven-port hub with 100W passthrough charging.',
    price: 32000,
    stock: 25,
  },
  {
    name: 'Noise-Cancelling Headphones',
    description: 'Over-ear headphones with 40-hour playback.',
    price: 96000,
    stock: 15,
  },
];

/**
 * A failure here is logged but never fatal.
 * @returns {Promise<{ inserted: number }>}
 */
async function seedProducts() {
  let inserted = 0;

  for (const product of SEED_PRODUCTS) {
    try {
      const result = await Product.updateOne(
        { name: product.name },
        { $setOnInsert: product },
        { upsert: true }
      );
      inserted += result.upsertedCount || 0;
    } catch (err) {
      logger.error('Failed to seed product', {
        name: product.name,
        error: err.message,
      });
    }
  }

  logger.info('Product seed complete', { inserted, total: SEED_PRODUCTS.length });
  return { inserted };
}

module.exports = { seedProducts, SEED_PRODUCTS };
