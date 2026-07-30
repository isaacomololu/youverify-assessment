'use strict';

/** @type {import('openapi-types').OpenAPIV3.Document} */
const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Customer Service',
    version: '1.0.0',
    description:
      'Owns customer records for the e-commerce platform. Read-only list and lookup endpoints.',
  },
  servers: [{ url: 'http://localhost:3001', description: 'Local / Docker host port' }],
  tags: [
    { name: 'Health', description: 'Liveness probe used by Docker healthchecks' },
    { name: 'Customers', description: 'Customer catalogue' },
  ],
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Health check',
        operationId: 'getHealth',
        responses: {
          200: {
            description: 'Service is up',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' },
                example: { message: 'ok', data: { service: 'customer-service' } },
              },
            },
          },
        },
      },
    },
    '/customers': {
      get: {
        tags: ['Customers'],
        summary: 'List all customers',
        operationId: 'listCustomers',
        responses: {
          200: {
            description: 'Customers retrieved',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CustomerListResponse' },
              },
            },
          },
        },
      },
    },
    '/customers/{customerId}': {
      get: {
        tags: ['Customers'],
        summary: 'Get a customer by id',
        operationId: 'getCustomer',
        parameters: [
          {
            name: 'customerId',
            in: 'path',
            required: true,
            description: 'MongoDB ObjectId of the customer',
            schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
            example: '6a6aa300f8a74195f1000c08',
          },
        ],
        responses: {
          200: {
            description: 'Customer retrieved',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CustomerResponse' },
              },
            },
          },
          404: {
            description: 'Well-formed id, no matching customer',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'Customer not found' },
              },
            },
          },
          422: {
            description: 'Malformed customerId',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'customerId must be a valid id' },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      ErrorResponse: {
        type: 'object',
        required: ['message'],
        properties: {
          message: { type: 'string' },
        },
      },
      HealthResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'ok' },
          data: {
            type: 'object',
            required: ['service'],
            properties: {
              service: { type: 'string', example: 'customer-service' },
            },
          },
        },
      },
      Customer: {
        type: 'object',
        required: ['id', 'name', 'email', 'phone'],
        properties: {
          id: { type: 'string', example: '6a6aa300f8a74195f1000c08' },
          name: { type: 'string', example: 'Ada Lovelace' },
          email: { type: 'string', format: 'email', example: 'ada@example.com' },
          phone: { type: 'string', example: '+2348012345678' },
        },
      },
      CustomerResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Customer retrieved' },
          data: { $ref: '#/components/schemas/Customer' },
        },
      },
      CustomerListResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Customers retrieved' },
          data: {
            type: 'array',
            items: { $ref: '#/components/schemas/Customer' },
          },
        },
      },
    },
  },
};

module.exports = openapi;
