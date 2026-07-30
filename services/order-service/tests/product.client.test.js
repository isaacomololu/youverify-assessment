'use strict';

jest.mock('axios');

const axios = require('axios');
const { fetchProduct } = require('../src/services/product.client');

describe('fetchProduct', () => {
  it('returns the product data envelope contents', async () => {
    const product = { id: 'p1', name: 'Mechanical Keyboard', price: 45000, stock: 12 };
    axios.get.mockResolvedValue({ status: 200, data: { message: 'ok', data: product } });

    await expect(fetchProduct('p1')).resolves.toEqual(product);
    expect(axios.get).toHaveBeenCalledWith(
      'http://localhost:3002/products/p1',
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it('throws a 404 AppError when the product is absent', async () => {
    axios.get.mockRejectedValue({
      response: { status: 404, data: { message: 'Product not found' } },
    });

    await expect(fetchProduct('missing')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Product not found',
    });
  });

  it('throws a 503 AppError when the service is unreachable', async () => {
    axios.get.mockRejectedValue({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });

    await expect(fetchProduct('p1')).rejects.toMatchObject({
      statusCode: 503,
      message: 'Product service unavailable',
    });
  });

  it('throws a 422 AppError when productId is not a valid id', async () => {
    axios.get.mockRejectedValue({
      response: { status: 422, data: { message: 'productId must be a valid id' } },
    });

    await expect(fetchProduct('not-an-id')).rejects.toMatchObject({
      statusCode: 422,
      message: 'productId must be a valid id',
    });
  });
});
