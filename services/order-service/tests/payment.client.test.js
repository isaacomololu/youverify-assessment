'use strict';

jest.mock('axios');

const axios = require('axios');
const { requestPayment } = require('../src/services/payment.client');

const args = {
  customerId: 'c1',
  orderId: 'o1',
  productId: 'p1',
};

describe('requestPayment', () => {
  it('posts the full payload including productId', async () => {
    axios.post.mockResolvedValue({
      status: 201,
      data: { message: 'Payment processed', data: { paymentReference: 'pay_abc', orderId: 'o1', amount: 45000, status: 'success' } },
    });

    const result = await requestPayment(args);

    expect(result).toEqual({ paymentReference: 'pay_abc', orderId: 'o1', amount: 45000, status: 'success' });
    expect(axios.post).toHaveBeenCalledWith(
      'http://localhost:3004/payments',
      args,
      expect.objectContaining({ timeout: 2000 })
    );
  });

  it('returns null instead of throwing when payment errors', async () => {
    axios.post.mockRejectedValue({ response: { status: 500, data: { message: 'boom' } } });

    await expect(requestPayment(args)).resolves.toBeNull();
  });

  it('returns null instead of throwing when payment times out', async () => {
    axios.post.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout of 2000ms' });

    await expect(requestPayment(args)).resolves.toBeNull();
  });

  it('returns null instead of throwing when payment is unreachable', async () => {
    axios.post.mockRejectedValue({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });

    await expect(requestPayment(args)).resolves.toBeNull();
  });
});
