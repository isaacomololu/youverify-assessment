'use strict';

jest.mock('../src/models/customer.model');

const request = require('supertest');
const mongoose = require('mongoose');
const Customer = require('../src/models/customer.model');
const app = require('../src/app');

function stubCustomer(overrides = {}) {
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+2348012345678',
    ...overrides,
  };
  doc.toPublicJSON = () => ({
    id: doc._id.toString(),
    name: doc.name,
    email: doc.email,
    phone: doc.phone,
  });
  return doc;
}

describe('GET /health', () => {
  it('reports the service name', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: 'ok',
      data: { service: 'customer-service' },
    });
  });
});

describe('GET /customers/:customerId', () => {
  it('returns the customer when it exists', async () => {
    const doc = stubCustomer();
    Customer.findById.mockResolvedValue(doc);

    const res = await request(app).get(`/customers/${doc._id}`);

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Customer retrieved');
    expect(res.body.data).toEqual({
      id: doc._id.toString(),
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+2348012345678',
    });
  });

  it('returns 404 when the customer does not exist', async () => {
    const id = new mongoose.Types.ObjectId().toString();
    Customer.findById.mockResolvedValue(null);

    const res = await request(app).get(`/customers/${id}`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Customer not found' });
  });

  it('returns 422 when the id is not a valid ObjectId', async () => {
    const res = await request(app).get('/customers/not-an-id');

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ message: 'customerId must be a valid id' });
    expect(Customer.findById).not.toHaveBeenCalled();
  });

  it('returns 500 without leaking internals when the lookup throws', async () => {
    const id = new mongoose.Types.ObjectId().toString();
    Customer.findById.mockRejectedValue(new Error('socket hang up'));

    const res = await request(app).get(`/customers/${id}`);

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Internal server error' });
  });
});

describe('GET /customers', () => {
  it('lists customers', async () => {
    const doc = stubCustomer();
    Customer.find.mockResolvedValue([doc]);

    const res = await request(app).get('/customers');

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Customers retrieved');
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toEqual({
      id: doc._id.toString(),
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+2348012345678',
    });
  });
});

describe('unmatched routes', () => {
  it('returns 404', async () => {
    const res = await request(app).get('/nope');

    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Route GET /nope not found');
  });
});
