'use strict';

jest.mock('axios');

const axios = require('axios');
const AppError = require('../src/utils/app-error');
const { fetchOrder } = require('../src/services/order.client');

const ORDER_ID = 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d';

describe('fetchOrder', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the order data envelope', async () => {
    axios.get.mockResolvedValue({
      data: {
        message: 'Order retrieved',
        data: { orderId: ORDER_ID, customerId: 'c1', productId: 'p1' },
      },
    });

    await expect(fetchOrder(ORDER_ID)).resolves.toEqual({
      orderId: ORDER_ID,
      customerId: 'c1',
      productId: 'p1',
    });
  });

  it('maps 404 to Order not found', async () => {
    axios.get.mockRejectedValue({ response: { status: 404 } });

    await expect(fetchOrder(ORDER_ID)).rejects.toMatchObject({
      message: 'Order not found',
      statusCode: 404,
    });
    await expect(fetchOrder(ORDER_ID)).rejects.toBeInstanceOf(AppError);
  });

  it('maps network errors to 503', async () => {
    axios.get.mockRejectedValue({ message: 'connect ECONNREFUSED' });

    await expect(fetchOrder(ORDER_ID)).rejects.toMatchObject({
      message: 'Order service unavailable',
      statusCode: 503,
    });
  });
});
