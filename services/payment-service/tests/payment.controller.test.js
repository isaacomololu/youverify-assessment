'use strict';

jest.mock('../src/messaging/publisher', () => ({
  publishPaymentCompleted: jest.fn(),
  EXCHANGE: 'ecommerce.payments',
  ROUTING_KEY: 'payment.completed',
}));

jest.mock('../src/services/product.client', () => ({
  fetchProduct: jest.fn(),
}));

jest.mock('../src/services/customer.client', () => ({
  fetchCustomer: jest.fn(),
}));

jest.mock('../src/services/order.client', () => ({
  fetchOrder: jest.fn(),
}));

const request = require('supertest');
const { publishPaymentCompleted } = require('../src/messaging/publisher');
const { fetchProduct } = require('../src/services/product.client');
const { fetchCustomer } = require('../src/services/customer.client');
const { fetchOrder } = require('../src/services/order.client');
const AppError = require('../src/utils/app-error');
const app = require('../src/app');

const validBody = {
  customerId: '664c1f0a1a2b3c4d5e6f7081',
  orderId: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  productId: '664c1f0a1a2b3c4d5e6f7082',
};

const catalogueProduct = {
  id: validBody.productId,
  name: 'Mechanical Keyboard',
  price: 45000,
  stock: 12,
};

const existingOrder = {
  orderId: validBody.orderId,
  customerId: validBody.customerId,
  productId: validBody.productId,
  amount: 45000,
  orderStatus: 'pending',
  paymentReference: null,
};

beforeEach(() => {
  fetchProduct.mockResolvedValue(catalogueProduct);
  fetchCustomer.mockResolvedValue({
    id: validBody.customerId,
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+2348012345678',
  });
  fetchOrder.mockResolvedValue(existingOrder);
});

describe('GET /health', () => {
  it('reports the service name', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: 'ok',
      data: { service: 'payment-service' },
    });
  });
});

describe('POST /payments', () => {
  it('returns 201 with a payment reference', async () => {
    publishPaymentCompleted.mockResolvedValue(true);

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Payment processed');
    expect(res.body.data.orderId).toBe(validBody.orderId);
    expect(res.body.data.status).toBe('success');
    expect(res.body.data.amount).toBe(catalogueProduct.price);
    expect(typeof res.body.data.paymentReference).toBe('string');
    expect(res.body.data.paymentReference.startsWith('pay_')).toBe(true);
  });

  it('verifies customer, order and product then publishes amount from product.price', async () => {
    publishPaymentCompleted.mockResolvedValue(true);

    const res = await request(app).post('/payments').send(validBody);

    expect(fetchCustomer).toHaveBeenCalledWith(validBody.customerId);
    expect(fetchOrder).toHaveBeenCalledWith(validBody.orderId);
    expect(fetchProduct).toHaveBeenCalledWith(validBody.productId);
    expect(publishPaymentCompleted).toHaveBeenCalledTimes(1);
    const payload = publishPaymentCompleted.mock.calls[0][0];
    expect(payload).toMatchObject({
      customerId: validBody.customerId,
      orderId: validBody.orderId,
      productId: validBody.productId,
      amount: catalogueProduct.price,
      paymentReference: res.body.data.paymentReference,
      status: 'success',
    });
    expect(new Date(payload.occurredAt).toISOString()).toBe(payload.occurredAt);
  });

  it('ignores a caller-supplied amount and still uses product.price', async () => {
    publishPaymentCompleted.mockResolvedValue(true);

    await request(app)
      .post('/payments')
      .send({ ...validBody, amount: 1 });

    expect(publishPaymentCompleted.mock.calls[0][0].amount).toBe(45000);
  });

  it('still returns 201 when the publish fails', async () => {
    publishPaymentCompleted.mockResolvedValue(false);

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(201);
    expect(res.body.data.status).toBe('success');
  });

  it('still returns 201 when the publish throws', async () => {
    publishPaymentCompleted.mockRejectedValue(new Error('channel closed'));

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(201);
  });

  it.each([
    ['customerId', { ...validBody, customerId: undefined }],
    ['orderId', { ...validBody, orderId: undefined }],
    ['productId', { ...validBody, productId: undefined }],
  ])('returns 422 when %s is missing', async (field, body) => {
    const res = await request(app).post('/payments').send(body);

    expect(res.status).toBe(422);
    expect(res.body.message).toContain(field);
    expect(fetchCustomer).not.toHaveBeenCalled();
    expect(fetchOrder).not.toHaveBeenCalled();
    expect(fetchProduct).not.toHaveBeenCalled();
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });

  it.each([
    ['customer', fetchCustomer, 'Customer not found'],
    ['order', fetchOrder, 'Order not found'],
    ['product', fetchProduct, 'Product not found'],
  ])('returns 404 when the %s does not exist', async (_label, fetchFn, message) => {
    fetchFn.mockRejectedValue(new AppError(message, 404));

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe(message);
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });

  it('returns 404 when customerId does not match the order', async () => {
    fetchOrder.mockResolvedValue({
      ...existingOrder,
      customerId: '664c1f0a1a2b3c4d5e6f7099',
    });

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Customer not found');
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });

  it('returns 404 when productId does not match the order', async () => {
    fetchOrder.mockResolvedValue({
      ...existingOrder,
      productId: '664c1f0a1a2b3c4d5e6f7099',
    });

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Product not found');
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });

  it('returns 503 when product-service is unavailable', async () => {
    fetchProduct.mockRejectedValue(new AppError('Product service unavailable', 503));

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(503);
    expect(res.body.message).toBe('Product service unavailable');
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });

  it('returns 422 when the product price is not payable', async () => {
    fetchProduct.mockResolvedValue({ ...catalogueProduct, price: 0 });

    const res = await request(app).post('/payments').send(validBody);

    expect(res.status).toBe(422);
    expect(res.body.message).toBe('Product price is not payable');
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });
});
