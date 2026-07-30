'use strict';

jest.mock('../src/models/order.model');
jest.mock('../src/services/customer.client');
jest.mock('../src/services/product.client');
jest.mock('../src/services/payment.client');

const request = require('supertest');
const Order = require('../src/models/order.model');
const { fetchCustomer } = require('../src/services/customer.client');
const { fetchProduct } = require('../src/services/product.client');
const { requestPayment } = require('../src/services/payment.client');
const AppError = require('../src/utils/app-error');
const app = require('../src/app');

const CUSTOMER_ID = '664c1f0a1a2b3c4d5e6f7081';
const PRODUCT_ID = '664c1f0a1a2b3c4d5e6f7082';

function stubOrderCreate() {
  Order.create.mockImplementation(async (doc) => {
    const saved = { ...doc, paymentReference: doc.paymentReference ?? null };
    saved.save = jest.fn().mockResolvedValue(saved);
    saved.toOrderConfirmation = () => ({
      customerId: saved.customerId,
      orderId: saved.orderId,
      productId: saved.productId,
      orderStatus: saved.orderStatus,
    });
    saved.toPublicJSON = () => ({
      orderId: saved.orderId,
      customerId: saved.customerId,
      productId: saved.productId,
      amount: saved.amount,
      orderStatus: saved.orderStatus,
      paymentReference: saved.paymentReference,
    });
    return saved;
  });
}

beforeEach(() => {
  fetchCustomer.mockResolvedValue({ id: CUSTOMER_ID, name: 'Ada Lovelace' });
  fetchProduct.mockResolvedValue({
    id: PRODUCT_ID,
    name: 'Mechanical Keyboard',
    price: 45000,
    stock: 12,
  });
  requestPayment.mockResolvedValue({
    paymentReference: 'pay_abc123',
    orderId: 'ignored',
    status: 'success',
  });
  stubOrderCreate();
});

describe('GET /health', () => {
  it('reports the service name', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ message: 'ok', data: { service: 'order-service' } });
  });
});

describe('POST /orders — happy path', () => {
  it('returns 201 with exactly the four confirmation fields', async () => {
    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount: 45000 });

    expect(res.status).toBe(201);
    expect(res.body.message).toBe('Order created');
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['customerId', 'orderId', 'productId', 'orderStatus'].sort()
    );
    expect(res.body.data.customerId).toBe(CUSTOMER_ID);
    expect(res.body.data.productId).toBe(PRODUCT_ID);
    expect(res.body.data.orderStatus).toBe('pending');
    expect(typeof res.body.data.orderId).toBe('string');
  });

  it('validates the customer and the product before saving', async () => {
    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(fetchCustomer).toHaveBeenCalledWith(CUSTOMER_ID);
    expect(fetchProduct).toHaveBeenCalledWith(PRODUCT_ID);
    expect(Order.create).toHaveBeenCalledTimes(1);
  });

  it('checks the customer before the product', async () => {
    const callOrder = [];
    fetchCustomer.mockImplementation(async () => {
      callOrder.push('customer');
      return { id: CUSTOMER_ID, name: 'Ada Lovelace' };
    });
    fetchProduct.mockImplementation(async () => {
      callOrder.push('product');
      return { id: PRODUCT_ID, name: 'Mechanical Keyboard', price: 45000, stock: 12 };
    });

    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(callOrder).toEqual(['customer', 'product']);
  });

  it('persists the order as pending with all five required fields', async () => {
    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount: 45000 });

    const doc = Order.create.mock.calls[0][0];
    expect(doc).toMatchObject({
      customerId: CUSTOMER_ID,
      productId: PRODUCT_ID,
      amount: 45000,
      orderStatus: 'pending',
    });
    expect(typeof doc.orderId).toBe('string');
  });

  it('derives the amount from the product price when amount is omitted', async () => {
    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(Order.create.mock.calls[0][0].amount).toBe(45000);
  });

  it('sends customerId, orderId and productId to payment (amount comes from product)', async () => {
    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount: 45000 });

    expect(requestPayment).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      orderId: res.body.data.orderId,
      productId: PRODUCT_ID,
    });
  });

  it('records the payment reference on the order', async () => {
    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    const saved = await Order.create.mock.results[0].value;
    expect(saved.paymentReference).toBe('pay_abc123');
    expect(saved.save).toHaveBeenCalledTimes(1);
  });

  it('saves the order before calling payment, since payment needs the orderId', async () => {
    const callOrder = [];
    Order.create.mockImplementation(async (doc) => {
      callOrder.push('create');
      const saved = { ...doc, save: jest.fn().mockResolvedValue(undefined) };
      saved.toOrderConfirmation = () => ({
        customerId: saved.customerId,
        orderId: saved.orderId,
        productId: saved.productId,
        orderStatus: saved.orderStatus,
      });
      return saved;
    });
    requestPayment.mockImplementation(async () => {
      callOrder.push('payment');
      return { paymentReference: 'pay_abc123' };
    });

    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(callOrder).toEqual(['create', 'payment']);
  });
});

describe('POST /orders — failure paths', () => {
  it('returns 404 when the customer does not exist', async () => {
    fetchCustomer.mockRejectedValue(new AppError('Customer not found', 404));

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Customer not found' });
    expect(Order.create).not.toHaveBeenCalled();
    expect(requestPayment).not.toHaveBeenCalled();
  });

  it('returns 404 when the product does not exist', async () => {
    fetchProduct.mockRejectedValue(new AppError('Product not found', 404));

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Product not found' });
    expect(Order.create).not.toHaveBeenCalled();
  });

  it('returns 409 when the product is out of stock', async () => {
    fetchProduct.mockResolvedValue({
      id: PRODUCT_ID,
      name: 'Mechanical Keyboard',
      price: 45000,
      stock: 0,
    });

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ message: 'Product is out of stock' });
    expect(Order.create).not.toHaveBeenCalled();
  });

  it('returns 422 when the supplied amount does not match the product price', async () => {
    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount: 1 });

    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      message: 'amount does not match the product price of 45000',
    });
    expect(Order.create).not.toHaveBeenCalled();
  });

  it('returns 503 when customer-service is unreachable', async () => {
    fetchCustomer.mockRejectedValue(new AppError('Customer service unavailable', 503));

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(503);
  });

  it.each([
    ['customerId', { productId: PRODUCT_ID }],
    ['productId', { customerId: CUSTOMER_ID }],
  ])('returns 422 when %s is missing', async (field, body) => {
    const res = await request(app).post('/orders').send(body);

    expect(res.status).toBe(422);
    expect(res.body.message).toContain(field);
    expect(fetchCustomer).not.toHaveBeenCalled();
  });

  it.each([
    ['a negative number', -5],
    ['zero', 0],
    ['a non-numeric string', 'forty-five'],
  ])('returns 422 when amount is %s', async (_description, amount) => {
    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount });

    expect(res.status).toBe(422);
    expect(res.body.message).toBe('amount must be a number greater than 0');
  });

  it('returns 500 without leaking internals when the save throws', async () => {
    Order.create.mockRejectedValue(new Error('E11000 duplicate key'));

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Internal server error' });
  });
});

describe('POST /orders — payment resilience', () => {
  it('still returns 201 with a pending order when payment returns null', async () => {
    requestPayment.mockResolvedValue(null);

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(201);
    expect(res.body.data.orderStatus).toBe('pending');
  });

  it('leaves paymentReference null and does not re-save when payment fails', async () => {
    requestPayment.mockResolvedValue(null);

    await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    const saved = await Order.create.mock.results[0].value;
    expect(saved.paymentReference).toBeNull();
    expect(saved.save).not.toHaveBeenCalled();
  });

  it('still returns 201 when payment throws unexpectedly', async () => {
    requestPayment.mockRejectedValue(new Error('unexpected'));

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(201);
    expect(res.body.data.orderStatus).toBe('pending');
  });

  it('still returns 201 when recording the payment reference fails', async () => {
    Order.create.mockImplementation(async (doc) => {
      const saved = { ...doc, paymentReference: null };
      saved.save = jest.fn().mockRejectedValue(new Error('write concern failed'));
      saved.toOrderConfirmation = () => ({
        customerId: saved.customerId,
        orderId: saved.orderId,
        productId: saved.productId,
        orderStatus: saved.orderStatus,
      });
      return saved;
    });

    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID });

    expect(res.status).toBe(201);
  });
});

describe('GET /orders/:orderId', () => {
  it('returns the order when it exists', async () => {
    Order.findOne.mockResolvedValue({
      toPublicJSON: () => ({
        orderId: 'o1',
        customerId: CUSTOMER_ID,
        productId: PRODUCT_ID,
        amount: 45000,
        orderStatus: 'pending',
        paymentReference: 'pay_abc123',
      }),
    });

    const res = await request(app).get('/orders/o1');

    expect(res.status).toBe(200);
    expect(res.body.data.orderId).toBe('o1');
    expect(Order.findOne).toHaveBeenCalledWith({ orderId: 'o1' });
  });

  it('returns 404 when the order does not exist', async () => {
    Order.findOne.mockResolvedValue(null);

    const res = await request(app).get('/orders/nope');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Order not found' });
  });
});

describe('malformed request body', () => {
  it('returns a 4xx, not a 500, when the JSON body fails to parse', async () => {
    // Pins the end-to-end behaviour of Fix 3: express.json()'s body-parse
    // error must reach the client as a 4xx, not the old opaque 500.
    const res = await request(app)
      .post('/orders')
      .set('Content-Type', 'application/json')
      .send('{"customerId": ');

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});
