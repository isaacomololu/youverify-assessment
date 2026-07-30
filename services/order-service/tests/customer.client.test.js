'use strict';

jest.mock('axios');

const axios = require('axios');
const { fetchCustomer } = require('../src/services/customer.client');

describe('fetchCustomer', () => {
  it('returns the customer data envelope contents', async () => {
    const customer = { id: 'c1', name: 'Ada Lovelace', email: 'ada@example.com' };
    axios.get.mockResolvedValue({ status: 200, data: { message: 'ok', data: customer } });

    await expect(fetchCustomer('c1')).resolves.toEqual(customer);
    expect(axios.get).toHaveBeenCalledWith(
      'http://localhost:3001/customers/c1',
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it('throws a 404 AppError when the customer is absent', async () => {
    axios.get.mockRejectedValue({
      response: { status: 404, data: { message: 'Customer not found' } },
    });

    await expect(fetchCustomer('missing')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Customer not found',
    });
  });

  it('throws a 503 AppError when the service is unreachable', async () => {
    axios.get.mockRejectedValue({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });

    await expect(fetchCustomer('c1')).rejects.toMatchObject({
      statusCode: 503,
      message: 'Customer service unavailable',
    });
  });

  it('throws a 503 AppError when the request times out', async () => {
    axios.get.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout of 5000ms' });

    await expect(fetchCustomer('c1')).rejects.toMatchObject({ statusCode: 503 });
  });

  it('throws a 422 AppError when customerId is not a valid id', async () => {
    axios.get.mockRejectedValue({
      response: { status: 422, data: { message: 'customerId must be a valid id' } },
    });

    await expect(fetchCustomer('not-an-id')).rejects.toMatchObject({
      statusCode: 422,
      message: 'customerId must be a valid id',
    });
  });
});
