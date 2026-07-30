'use strict';

jest.mock('../src/models/product.model');

const Product = require('../src/models/product.model');
const { seedProducts, SEED_PRODUCTS } = require('../src/seed/product.seed');

describe('seedProducts', () => {
  it('seeds five products', () => {
    expect(SEED_PRODUCTS).toHaveLength(5);
  });

  it('gives every seed product a positive price and stock', () => {
    SEED_PRODUCTS.forEach((product) => {
      expect(product.price).toBeGreaterThan(0);
      expect(product.stock).toBeGreaterThan(0);
    });
  });

  it('upserts every seed product keyed on name', async () => {
    Product.updateOne.mockResolvedValue({ upsertedCount: 1 });

    await seedProducts();

    expect(Product.updateOne).toHaveBeenCalledTimes(SEED_PRODUCTS.length);
    SEED_PRODUCTS.forEach((product) => {
      expect(Product.updateOne).toHaveBeenCalledWith(
        { name: product.name },
        { $setOnInsert: product },
        { upsert: true }
      );
    });
  });

  it('is idempotent — a second run inserts nothing new', async () => {
    Product.updateOne.mockResolvedValue({ upsertedCount: 1 });
    const first = await seedProducts();
    expect(first.inserted).toBe(SEED_PRODUCTS.length);

    Product.updateOne.mockResolvedValue({ upsertedCount: 0 });
    const second = await seedProducts();
    expect(second.inserted).toBe(0);
  });

  it('does not throw when a seed write fails', async () => {
    Product.updateOne.mockRejectedValue(new Error('duplicate key'));

    await expect(seedProducts()).resolves.toEqual({ inserted: 0 });
  });
});
