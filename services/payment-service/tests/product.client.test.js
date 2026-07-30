'use strict';

jest.mock('axios');

const axios = require('axios');
const AppError = require('../src/utils/app-error');
const { fetchProduct } = require('../src/services/product.client');

const PRODUCT_ID = '664c1f0a1a2b3c4d5e6f7082';

describe('fetchProduct', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns the product data envelope', async () => {
    axios.get.mockResolvedValue({
      data: { message: 'Product retrieved', data: { id: PRODUCT_ID, price: 45000 } },
    });

    const product = await fetchProduct(PRODUCT_ID);

    expect(product).toEqual({ id: PRODUCT_ID, price: 45000 });
    expect(axios.get).toHaveBeenCalledWith(
      expect.stringContaining(`/products/${PRODUCT_ID}`),
      expect.objectContaining({ timeout: expect.any(Number) })
    );
  });

  it('maps 404 to Product not found', async () => {
    axios.get.mockRejectedValue({ response: { status: 404 }, message: 'not found' });

    await expect(fetchProduct(PRODUCT_ID)).rejects.toMatchObject({
      message: 'Product not found',
      statusCode: 404,
    });
    await expect(fetchProduct(PRODUCT_ID)).rejects.toBeInstanceOf(AppError);
  });

  it('maps malformed id (422) to Product not found', async () => {
    axios.get.mockRejectedValue({ response: { status: 422 }, message: 'bad id' });

    await expect(fetchProduct('bad')).rejects.toMatchObject({
      message: 'Product not found',
      statusCode: 404,
    });
  });

  it('maps network errors to 503', async () => {
    axios.get.mockRejectedValue({ message: 'timeout' });

    await expect(fetchProduct(PRODUCT_ID)).rejects.toMatchObject({
      message: 'Product service unavailable',
      statusCode: 503,
    });
  });
});
