'use strict';

/** @type {import('openapi-types').OpenAPIV3.Document} */
const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Order Service',
    version: '1.0.0',
    description:
      'Public entry point. Orchestrates customer and product checks, persists orders, and calls payment. Payment failures are absorbed — the order still returns 201 as pending.',
  },
  servers: [{ url: 'http://localhost:3003', description: 'Local / Docker host port' }],
  tags: [
    { name: 'Health', description: 'Liveness probe used by Docker healthchecks' },
    { name: 'Orders', description: 'Order creation and lookup' },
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
                example: { message: 'ok', data: { service: 'order-service' } },
              },
            },
          },
        },
      },
    },
    '/orders': {
      post: {
        tags: ['Orders'],
        summary: 'Create an order',
        description:
          'Validates customer and product, persists the order as pending, then attempts payment. A payment failure is logged and absorbed — the client still receives 201.',
        operationId: 'createOrder',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/CreateOrderRequest' },
              examples: {
                withDerivedAmount: {
                  summary: 'Omit amount — derived from product.price',
                  value: {
                    customerId: '6a6aa300f8a74195f1000c08',
                    productId: '6a6aa300f8a74195f1000c0c',
                  },
                },
                withExplicitAmount: {
                  summary: 'Supply amount matching product.price',
                  value: {
                    customerId: '6a6aa300f8a74195f1000c08',
                    productId: '6a6aa300f8a74195f1000c0c',
                    amount: 18500,
                  },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'Order created (payment may or may not have succeeded)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OrderConfirmationResponse' },
              },
            },
          },
          404: {
            description: 'Customer or product not found',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  customer: { value: { message: 'Customer not found' } },
                  product: { value: { message: 'Product not found' } },
                },
              },
            },
          },
          409: {
            description: 'Product is out of stock',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'Product is out of stock' },
              },
            },
          },
          422: {
            description: 'Invalid body or amount does not match catalogue price',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                examples: {
                  missingField: { value: { message: 'customerId is required' } },
                  amountMismatch: {
                    value: { message: 'amount does not match the product price of 18500' },
                  },
                },
              },
            },
          },
        },
      },
    },
    '/orders/{orderId}': {
      get: {
        tags: ['Orders'],
        summary: 'Get an order by id',
        operationId: 'getOrder',
        parameters: [
          {
            name: 'orderId',
            in: 'path',
            required: true,
            description: 'UUID assigned when the order was created',
            schema: { type: 'string', format: 'uuid' },
            example: 'a74c9199-a9e0-4c4f-9104-a82c47e835c9',
          },
        ],
        responses: {
          200: {
            description: 'Order retrieved',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/OrderResponse' },
              },
            },
          },
          404: {
            description: 'No order with that id',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ErrorResponse' },
                example: { message: 'Order not found' },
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
              service: { type: 'string', example: 'order-service' },
            },
          },
        },
      },
      CreateOrderRequest: {
        type: 'object',
        required: ['customerId', 'productId'],
        properties: {
          customerId: {
            type: 'string',
            description: 'Customer id from customer-service',
            example: '6a6aa300f8a74195f1000c08',
          },
          productId: {
            type: 'string',
            description: 'Product id from product-service',
            example: '6a6aa300f8a74195f1000c0c',
          },
          amount: {
            type: 'number',
            exclusiveMinimum: 0,
            description:
              'Optional. When omitted, derived from product.price. When supplied, must equal product.price.',
            example: 18500,
          },
        },
      },
      OrderConfirmation: {
        type: 'object',
        required: ['customerId', 'orderId', 'productId', 'orderStatus'],
        properties: {
          customerId: { type: 'string' },
          orderId: { type: 'string', format: 'uuid' },
          productId: { type: 'string' },
          orderStatus: {
            type: 'string',
            enum: ['pending', 'paid', 'failed'],
            example: 'pending',
          },
        },
      },
      Order: {
        type: 'object',
        required: [
          'orderId',
          'customerId',
          'productId',
          'amount',
          'orderStatus',
          'paymentReference',
        ],
        properties: {
          orderId: { type: 'string', format: 'uuid' },
          customerId: { type: 'string' },
          productId: { type: 'string' },
          amount: { type: 'number', example: 18500 },
          orderStatus: {
            type: 'string',
            enum: ['pending', 'paid', 'failed'],
            example: 'pending',
          },
          paymentReference: {
            type: 'string',
            nullable: true,
            example: 'pay_1520522bc8b04a99',
            description: 'Null when payment was not completed or not yet saved',
          },
        },
      },
      OrderConfirmationResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Order created' },
          data: { $ref: '#/components/schemas/OrderConfirmation' },
        },
      },
      OrderResponse: {
        type: 'object',
        required: ['message', 'data'],
        properties: {
          message: { type: 'string', example: 'Order retrieved' },
          data: { $ref: '#/components/schemas/Order' },
        },
      },
    },
  },
};

module.exports = openapi;
