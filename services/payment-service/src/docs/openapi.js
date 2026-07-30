'use strict';

/** @type {import('openapi-types').OpenAPIV3.Document} */
const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Payment Service',
    version: '1.0.0',
    description:
      'Demonstration payment stub. Mints a payment reference, publishes to RabbitMQ for the in-process transaction-history worker, and returns success. There is no HTTP endpoint to read transaction history.',
  },
  servers: [{ url: 'http://localhost:3004', description: 'Local / Docker host port' }],
  tags: [
    { name: 'Health', description: 'Liveness probe used by Docker healthchecks' },
    { name: 'Payments', description: 'Payment processing stub' },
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
                example: { message: 'ok', data: { service: 'payment-service' } },
              },
            },
          },
        },
      },
    },
    '/payments': {
      post: {
        tags: ['Payments'],
        summary: 'Process a payment (stub)',
        description:
          'No money moves. Confirms customer, order, and product exist (and that the order matches the given customerId/productId). Amount is taken from product.price. Unknown or mismatched ids return 404. Publish failures are absorbed — the caller still receives 201.',
        operationId: 'createPayment',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreatePaymentRequest' },
              example: {
                customerId: '6a6aa300f8a74195f1000c08',
                orderId: 'a74c9199-a9e0-4c4f-9104-a82c47e835c9',
                productId: '6a6aa300f8a74195f1000c0c',
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Payment processed (publish may have failed silently)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/PaymentResponse' },
              },
            },
          },
          404: {
            description:
              'customerId, orderId, or productId is unknown, malformed, or does not match the order',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  customer: { value: { message: 'Customer not found' } },
                  order: { value: { message: 'Order not found' } },
                  product: { value: { message: 'Product not found' } },
                },
              },
            },
          },
          422: {
            description: 'Missing body field, or product price not payable',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  missingField: { value: { message: 'productId is required' } },
                  badPrice: { value: { message: 'Product price is not payable' } },
                },
              },
            },
          },
          503: {
            description: 'customer-, order-, or product-service unreachable or timed out',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'Product service unavailable' },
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
              service: { type: 'string', example: 'payment-service' },
            },
          },
        },
      },
      CreatePaymentRequest: {
        type: 'object',
        required: ['customerId', 'orderId', 'productId'],
        properties: {
          customerId: {
            type: 'string',
            example: '6a6aa300f8a74195f1000c08',
            description: 'Must exist in customer-service and match the order',
          },
          orderId: {
            type: 'string',
            format: 'uuid',
            example: 'a74c9199-a9e0-4c4f-9104-a82c47e835c9',
            description: 'Must exist in order-service',
          },
          productId: {
            type: 'string',
            example: '6a6aa300f8a74195f1000c0c',
            description:
              'Must exist in product-service, match the order, and supply product.price as amount',
          },
        },
      },
      PaymentResult: {
        type: 'object',
        required: ['paymentReference', 'orderId', 'amount', 'status'],
        properties: {
          paymentReference: {
            type: 'string',
            example: 'pay_1520522bc8b04a99',
          },
          orderId: {
            type: 'string',
            format: 'uuid',
            example: 'a74c9199-a9e0-4c4f-9104-a82c47e835c9',
          },
          amount: {
            type: 'number',
            exclusiveMinimum: 0,
            description: 'Catalogue price taken from product-service',
            example: 18500,
          },
          status: { type: 'string', enum: ['success'], example: 'success' },
        },
      },
      PaymentResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Payment processed' },
          data: { $ref: '#/components/schemas/PaymentResult' },
        },
      },
    },
  },
};

module.exports = openapi;
