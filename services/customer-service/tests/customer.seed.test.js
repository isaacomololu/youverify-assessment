'use strict';

jest.mock('../src/models/customer.model');

const Customer = require('../src/models/customer.model');
const { seedCustomers, SEED_CUSTOMERS } = require('../src/seed/customer.seed');

describe('seedCustomers', () => {
  it('upserts every seed customer keyed on email', async () => {
    Customer.updateOne.mockResolvedValue({ upsertedCount: 1 });

    await seedCustomers();

    expect(Customer.updateOne).toHaveBeenCalledTimes(SEED_CUSTOMERS.length);
    SEED_CUSTOMERS.forEach((customer) => {
      expect(Customer.updateOne).toHaveBeenCalledWith(
        { email: customer.email },
        { $setOnInsert: customer },
        { upsert: true }
      );
    });
  });

  it('is idempotent — a second run inserts nothing new', async () => {
    Customer.updateOne.mockResolvedValueOnce({ upsertedCount: 1 });
    Customer.updateOne.mockResolvedValueOnce({ upsertedCount: 1 });
    const first = await seedCustomers();
    expect(first.inserted).toBe(SEED_CUSTOMERS.length);

    Customer.updateOne.mockResolvedValueOnce({ upsertedCount: 0 });
    Customer.updateOne.mockResolvedValueOnce({ upsertedCount: 0 });
    const second = await seedCustomers();
    expect(second.inserted).toBe(0);
  });

  it('does not throw when a seed write fails', async () => {
    Customer.updateOne.mockRejectedValue(new Error('duplicate key'));

    await expect(seedCustomers()).resolves.toEqual({ inserted: 0 });
  });
});
