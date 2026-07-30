'use strict';

/** @type {import('openapi-types').OpenAPIV3.Document} */
const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Product Service',
    version: '1.0.0',
    description:
      'Owns the product catalogue for the e-commerce platform. Read-only list and lookup endpoints.',
  },
  servers: [{ url: 'http://localhost:3002', description: 'Local / Docker host port' }],
  tags: [
    { name: 'Health', description: 'Liveness probe used by Docker healthchecks' },
    { name: 'Products', description: 'Product catalogue' },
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
                example: { message: 'ok', data: { service: 'product-service' } },
              },
            },
          },
        },
      },
    },
    '/products': {
      get: {
        tags: ['Products'],
        summary: 'List the catalogue',
        operationId: 'listProducts',
        responses: {
          200: {
            description: 'Products retrieved',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ProductListResponse' },
              },
            },
          },
        },
      },
    },
    '/products/{productId}': {
      get: {
        tags: ['Products'],
        summary: 'Get a product by id',
        operationId: 'getProduct',
        parameters: [
          {
            name: 'productId',
            in: 'path',
            required: true,
            description: 'MongoDB ObjectId of the product',
            schema: { type: 'string', pattern: '^[a-fA-F0-9]{24}$' },
            example: '6a6aa300f8a74195f1000c07',
          },
        ],
        responses: {
          200: {
            description: 'Product retrieved',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ProductResponse' },
              },
            },
          },
          404: {
            description: 'Well-formed id, no matching product',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'Product not found' },
              },
            },
          },
          422: {
            description: 'Malformed productId',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'productId must be a valid id' },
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
              service: { type: 'string', example: 'product-service' },
            },
          },
        },
      },
      Product: {
        type: 'object',
        required: ['id', 'name', 'description', 'price', 'stock'],
        properties: {
          id: { type: 'string', example: '6a6aa300f8a74195f1000c07' },
          name: { type: 'string', example: 'Mechanical Keyboard' },
          description: {
            type: 'string',
            example: 'Tactile 87-key board with hot-swappable switches.',
          },
          price: {
            type: 'number',
            minimum: 0,
            description: 'Plain number — the schema carries no currency field',
            example: 45000,
          },
          stock: { type: 'integer', minimum: 0, example: 12 },
        },
      },
      ProductResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Product retrieved' },
          data: { $ref: '#/components/schemas/Product' },
        },
      },
      ProductListResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Products retrieved' },
          data: {
            type: 'array',
            items: { $ref: '#/components/schemas/Product' },
          },
        },
      },
    },
  },
};

module.exports = openapi;
