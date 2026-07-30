'use strict';

jest.mock('axios');

const axios = require('axios');
const AppError = require('../src/utils/app-error');
const { fetchCustomer } = require('../src/services/customer.client');

const CUSTOMER_ID = '664c1f0a1a2b3c4d5e6f7081';

describe('fetchCustomer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the customer data envelope', async () => {
    axios.get.mockResolvedValue({
      data: { message: 'Customer retrieved', data: { id: CUSTOMER_ID, name: 'Ada' } },
    });

    await expect(fetchCustomer(CUSTOMER_ID)).resolves.toEqual({
      id: CUSTOMER_ID,
      name: 'Ada',
    });
  });

  it('maps 404 and 422 to Customer not found', async () => {
    axios.get.mockRejectedValue({ response: { status: 404 } });
    await expect(fetchCustomer(CUSTOMER_ID)).rejects.toMatchObject({
      message: 'Customer not found',
      statusCode: 404,
    });

    axios.get.mockRejectedValue({ response: { status: 422 } });
    await expect(fetchCustomer('bad')).rejects.toBeInstanceOf(AppError);
    await expect(fetchCustomer('bad')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('maps network errors to 503', async () => {
    axios.get.mockRejectedValue({ message: 'timeout' });

    await expect(fetchCustomer(CUSTOMER_ID)).rejects.toMatchObject({
      message: 'Customer service unavailable',
      statusCode: 503,
    });
  });
});
