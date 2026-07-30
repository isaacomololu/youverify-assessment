'use strict';

jest.mock('../src/models/product.model');

const request = require('supertest');
const mongoose = require('mongoose');
const Product = require('../src/models/product.model');
const app = require('../src/app');

function stubProduct(overrides = {}) {
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Mechanical Keyboard',
    description: 'Tactile 87-key board.',
    price: 45000,
    stock: 12,
    ...overrides,
  };
  doc.toPublicJSON = () => ({
    id: doc._id.toString(),
    name: doc.name,
    description: doc.description,
    price: doc.price,
    stock: doc.stock,
  });
  return doc;
}

describe('GET /health', () => {
  it('reports the service name', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: 'ok',
      data: { service: 'product-service' },
    });
  });
});

describe('GET /products/:productId', () => {
  it('returns the product when it exists', async () => {
    const doc = stubProduct();
    Product.findById.mockResolvedValue(doc);

    const res = await request(app).get(`/products/${doc._id}`);

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Product retrieved');
    expect(res.body.data).toEqual({
      id: doc._id.toString(),
      name: 'Mechanical Keyboard',
      description: 'Tactile 87-key board.',
      price: 45000,
      stock: 12,
    });
  });

  it('returns 404 when the product does not exist', async () => {
    const id = new mongoose.Types.ObjectId().toString();
    Product.findById.mockResolvedValue(null);

    const res = await request(app).get(`/products/${id}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Product not found' });
  });

  it('returns 422 when the id is not a valid ObjectId', async () => {
    const res = await request(app).get('/products/not-an-id');

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ message: 'productId must be a valid id' });
    expect(Product.findById).not.toHaveBeenCalled();
  });

  it('returns 500 without leaking internals when the lookup throws', async () => {
    const id = new mongoose.Types.ObjectId().toString();
    Product.findById.mockRejectedValue(new Error('socket hang up'));

    const res = await request(app).get(`/products/${id}`);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Internal server error' });
  });
});

describe('GET /products', () => {
  it('lists products', async () => {
    Product.find.mockResolvedValue([stubProduct()]);

    const res = await request(app).get('/products');

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].price).toBe(45000);
  });
});
