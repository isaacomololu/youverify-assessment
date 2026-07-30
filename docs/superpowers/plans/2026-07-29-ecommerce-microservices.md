# E-Commerce Microservices Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build five Node/Express microservices — customer, product, order, payment, transaction-worker — that fulfil an order over REST and record its transaction history asynchronously over RabbitMQ, all runnable with one `docker-compose up --build`.

**Architecture:** One repository, five self-contained services under `services/`, each with its own `package.json`, `Dockerfile`, and MongoDB database on a shared `mongo` container. order-service is the public entry point: it validates the customer and product over REST, persists a `pending` order, calls payment-service, and responds. payment-service publishes to a durable RabbitMQ topic exchange; transaction-service consumes that queue and persists transaction history.

**Tech Stack:** Node.js 20, Express 4, Mongoose 8, amqplib 0.10, axios 1.x, uuid 9, Jest 29, Docker Compose, MongoDB 7, RabbitMQ 3.13-management.

## Global Constraints

- Node.js 20 (`node:20-alpine` base image). CommonJS modules (`require`), not ESM.
- Every service exports a listen-free `app` from `src/app.js`; `src/server.js` owns bootstrap and `listen`. Tests import `app` only.
- Every successful response body is `{ message, data }`. Every error response body is `{ message }`.
- **Every request handler wraps its body in explicit `try`/`catch`**, with `catch (err) { next(err); }`. No `asyncHandler` wrapper.
- **Every outbound call (HTTP, AMQP publish, DB write in the worker) is individually wrapped in `try`/`catch`** that decides locally whether the failure is fatal or absorbed-and-logged.
- Ports: customer 3001, product 3002, order 3003, payment 3004, transaction 3005.
- Databases: `customers_db`, `products_db`, `orders_db`, `transactions_db`. payment-service has **no** database.
- Exchange `ecommerce.payments` (topic, durable); routing key `payment.completed`; queue `transaction.history` (durable) with dead-letter to `transaction.history.dlq`.
- `orderStatus` is only ever written as `"pending"` in this scope. The enum reserves `"paid"` and `"failed"`; nothing sets them.
- Unit tests only. `axios`, mongoose models, and the amqplib channel are mocked. `npm test` must pass with no Docker, no MongoDB, and no RabbitMQ running.
- All code documented with JSDoc on exported functions.

---

## File Structure

```
docker-compose.yml
.env.example
.gitignore
README.md
services/
  customer-service/
    package.json
    Dockerfile
    .dockerignore
    src/
      app.js                  # express app, routes mounted, error middleware last
      server.js               # connect mongo -> seed -> listen
      config/index.js         # env -> typed config object
      models/customer.model.js
      controllers/customer.controller.js
      routes/customer.routes.js
      seed/customer.seed.js
      middleware/error.middleware.js
      middleware/not-found.middleware.js
      utils/app-error.js
      utils/logger.js
      utils/db.js             # mongoose connect with backoff
    tests/
      customer.controller.test.js
      customer.seed.test.js
  product-service/            # same shape, product-* names
  order-service/
    src/
      app.js
      server.js
      config/index.js
      models/order.model.js
      controllers/order.controller.js
      routes/order.routes.js
      services/customer.client.js   # GET customer over REST
      services/product.client.js    # GET product over REST
      services/payment.client.js    # POST payment over REST
      middleware/*                  # as above
      utils/*                       # as above
    tests/
      order.controller.test.js
      customer.client.test.js
      product.client.test.js
      payment.client.test.js
  payment-service/
    src/
      app.js
      server.js
      config/index.js
      controllers/payment.controller.js
      routes/payment.routes.js
      messaging/publisher.js        # exchange assert + confirm publish
      middleware/*
      utils/*
    tests/
      payment.controller.test.js
      publisher.test.js
  transaction-service/
    src/
      app.js                        # health + GET /transactions only
      server.js                     # connect mongo -> start consumer -> listen
      config/index.js
      models/transaction.model.js
      controllers/transaction.controller.js
      routes/transaction.routes.js
      messaging/consumer.js         # queue assert + manual-ack handler
      messaging/handle-message.js   # pure-ish: validate + persist one message
      middleware/*
      utils/*
    tests/
      handle-message.test.js
      consumer.test.js
      transaction.controller.test.js
```

**Boundary notes:**
- `messaging/handle-message.js` is split from `consumer.js` deliberately: the handler is the testable unit (validate → persist → ack/nack decision), the consumer is the amqplib plumbing around it.
- The three REST clients in order-service are separate files because each has a distinct failure policy — customer/product failures are fatal, payment failures are absorbed.
- `utils/app-error.js`, `utils/logger.js`, `utils/db.js`, and the two middleware files are duplicated verbatim per service. This is intentional: services stay independently buildable with `context: ./services/<name>`, and no shared package couples their release cycles.

---

## Task 1: Customer service

**Files:**
- Create: `services/customer-service/package.json`
- Create: `services/customer-service/Dockerfile`
- Create: `services/customer-service/.dockerignore`
- Create: `services/customer-service/src/config/index.js`
- Create: `services/customer-service/src/utils/logger.js`
- Create: `services/customer-service/src/utils/app-error.js`
- Create: `services/customer-service/src/utils/db.js`
- Create: `services/customer-service/src/middleware/error.middleware.js`
- Create: `services/customer-service/src/middleware/not-found.middleware.js`
- Create: `services/customer-service/src/models/customer.model.js`
- Create: `services/customer-service/src/controllers/customer.controller.js`
- Create: `services/customer-service/src/routes/customer.routes.js`
- Create: `services/customer-service/src/seed/customer.seed.js`
- Create: `services/customer-service/src/app.js`
- Create: `services/customer-service/src/server.js`
- Test: `services/customer-service/tests/customer.controller.test.js`
- Test: `services/customer-service/tests/customer.seed.test.js`

**Interfaces:**
- Consumes: nothing (first task).
- Produces: HTTP contract used by Task 3 — `GET /customers/:customerId` returns `200 { message, data: { id, name, email, phone } }` where `id` is the Mongo `_id` as a string, or `404 { message: "Customer not found" }`. Also `GET /health` → `200 { message: "ok", data: { service: "customer-service" } }`. Exported names other tasks copy: `AppError(message, statusCode)`, `logger.info/warn/error`, `connectWithRetry(uri, opts)`, `errorMiddleware(err, req, res, next)`, `notFoundMiddleware(req, res, next)`.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "customer-service",
  "version": "1.0.0",
  "private": true,
  "description": "Owns customer records for the e-commerce platform.",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js",
    "test": "jest --runInBand"
  },
  "dependencies": {
    "express": "^4.19.2",
    "mongoose": "^8.4.0"
  },
  "devDependencies": {
    "jest": "^29.7.0",
    "supertest": "^7.0.0"
  },
  "jest": {
    "testEnvironment": "node",
    "clearMocks": true
  }
}
```

- [ ] **Step 2: Create the shared utility files**

`src/utils/logger.js`:

```js
'use strict';

/** Service name prefixed onto every log line. */
const SERVICE = process.env.SERVICE_NAME || 'customer-service';

/**
 * Emit one structured log line.
 * @param {'info'|'warn'|'error'} level
 * @param {string} message
 * @param {object} [meta] Extra fields to serialise alongside the message.
 */
function log(level, message, meta) {
  const line = { level, service: SERVICE, message };
  if (meta) line.meta = meta;
  // eslint-disable-next-line no-console
  console[level === 'error' ? 'error' : 'log'](JSON.stringify(line));
}

module.exports = {
  info: (message, meta) => log('info', message, meta),
  warn: (message, meta) => log('warn', message, meta),
  error: (message, meta) => log('error', message, meta),
};
```

`src/utils/app-error.js`:

```js
'use strict';

/**
 * An error that carries an intended HTTP status code.
 * Anything thrown that is not an AppError becomes a 500.
 */
class AppError extends Error {
  /**
   * @param {string} message Safe to show the caller.
   * @param {number} statusCode HTTP status to respond with.
   */
  constructor(message, statusCode) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
```

`src/utils/db.js`:

```js
'use strict';

const mongoose = require('mongoose');
const logger = require('./logger');

/**
 * Connect to MongoDB, retrying with linear backoff so container start
 * order does not matter.
 * @param {string} uri MongoDB connection string.
 * @param {{ retries?: number, delayMs?: number }} [opts]
 * @returns {Promise<void>}
 */
async function connectWithRetry(uri, opts = {}) {
  const retries = opts.retries ?? 10;
  const delayMs = opts.delayMs ?? 3000;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      logger.info('Connected to MongoDB');
      return;
    } catch (err) {
      logger.warn('MongoDB connection failed', {
        attempt,
        retries,
        error: err.message,
      });
      if (attempt === retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

module.exports = { connectWithRetry };
```

- [ ] **Step 3: Create the middleware**

`src/middleware/error.middleware.js`:

```js
'use strict';

const logger = require('../utils/logger');

/**
 * Terminal Express error handler. Renders AppError with its own status and
 * message; anything else becomes an opaque 500 so internals do not leak.
 */
// eslint-disable-next-line no-unused-vars
function errorMiddleware(err, req, res, next) {
  const statusCode = err.isOperational ? err.statusCode : 500;
  const message = err.isOperational ? err.message : 'Internal server error';

  logger.error('Request failed', {
    method: req.method,
    path: req.originalUrl,
    statusCode,
    error: err.message,
  });

  res.status(statusCode).json({ message });
}

module.exports = errorMiddleware;
```

`src/middleware/not-found.middleware.js`:

```js
'use strict';

const AppError = require('../utils/app-error');

/** Convert an unmatched route into a 404 AppError. */
function notFoundMiddleware(req, res, next) {
  next(new AppError(`Route ${req.method} ${req.originalUrl} not found`, 404));
}

module.exports = notFoundMiddleware;
```

- [ ] **Step 4: Create `src/config/index.js`**

```js
'use strict';

/** Environment-derived configuration for customer-service. */
module.exports = {
  serviceName: 'customer-service',
  port: Number(process.env.PORT) || 3001,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/customers_db',
  seedOnStart: process.env.SEED_ON_START !== 'false',
};
```

- [ ] **Step 5: Create `src/models/customer.model.js`**

```js
'use strict';

const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

/** Shape returned across the service boundary. Hides Mongo internals. */
customerSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    phone: this.phone,
  };
};

module.exports = mongoose.model('Customer', customerSchema);
```

- [ ] **Step 6: Write the failing controller tests**

`tests/customer.controller.test.js`:

```js
'use strict';

jest.mock('../src/models/customer.model');

const request = require('supertest');
const mongoose = require('mongoose');
const Customer = require('../src/models/customer.model');
const app = require('../src/app');

/** Build a stub document that behaves like a Mongoose doc for our purposes. */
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
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].email).toBe('ada@example.com');
  });
});

describe('unmatched routes', () => {
  it('returns 404', async () => {
    const res = await request(app).get('/nope');

    expect(res.status).toBe(404);
    expect(res.body.message).toMatch(/not found/);
  });
});
```

- [ ] **Step 7: Run the tests to verify they fail**

Run: `cd services/customer-service && npm install && npm test`
Expected: FAIL — `Cannot find module '../src/app'`.

- [ ] **Step 8: Implement the controller**

`src/controllers/customer.controller.js`:

```js
'use strict';

const mongoose = require('mongoose');
const Customer = require('../models/customer.model');
const AppError = require('../utils/app-error');

/**
 * GET /customers/:customerId
 * Used by order-service to confirm a customer exists before creating an order.
 */
async function getCustomer(req, res, next) {
  try {
    const { customerId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(customerId)) {
      throw new AppError('customerId must be a valid id', 422);
    }

    const customer = await Customer.findById(customerId);
    if (!customer) {
      throw new AppError('Customer not found', 404);
    }

    res.status(200).json({
      message: 'Customer retrieved',
      data: customer.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /customers — convenience listing, used for manual verification. */
async function listCustomers(req, res, next) {
  try {
    const customers = await Customer.find({});

    res.status(200).json({
      message: 'Customers retrieved',
      data: customers.map((customer) => customer.toPublicJSON()),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getCustomer, listCustomers };
```

`src/routes/customer.routes.js`:

```js
'use strict';

const express = require('express');
const controller = require('../controllers/customer.controller');

const router = express.Router();

router.get('/', controller.listCustomers);
router.get('/:customerId', controller.getCustomer);

module.exports = router;
```

`src/app.js`:

```js
'use strict';

const express = require('express');
const config = require('./config');
const customerRoutes = require('./routes/customer.routes');
const errorMiddleware = require('./middleware/error.middleware');
const notFoundMiddleware = require('./middleware/not-found.middleware');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'ok', data: { service: config.serviceName } });
});

app.use('/customers', customerRoutes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
```

- [ ] **Step 9: Run the tests to verify they pass**

Run: `cd services/customer-service && npm test`
Expected: PASS — all six tests green.

- [ ] **Step 10: Write the failing seed test**

`tests/customer.seed.test.js`:

```js
'use strict';

jest.mock('../src/models/customer.model');

const Customer = require('../src/models/customer.model');
const { seedCustomers, SEED_CUSTOMERS } = require('../src/seed/customer.seed');

describe('seedCustomers', () => {
  it('upserts every seed customer keyed on email', async () => {
    Customer.updateOne.mockResolvedValue({ upsertedCount: 1 });

    await seedCustomers();

    expect(Customer.updateOne).toHaveBeenCalledTimes(SEED_CUSTOMERS.length);
    SEED_CUSTOMERS.forEach((customer) => {
      expect(Customer.updateOne).toHaveBeenCalledWith(
        { email: customer.email },
        { $setOnInsert: customer },
        { upsert: true }
      );
    });
  });

  it('is idempotent — a second run inserts nothing new', async () => {
    Customer.updateOne.mockResolvedValue({ upsertedCount: 0 });

    const result = await seedCustomers();

    expect(result.inserted).toBe(0);
  });

  it('does not throw when a seed write fails', async () => {
    Customer.updateOne.mockRejectedValue(new Error('duplicate key'));

    await expect(seedCustomers()).resolves.toEqual({ inserted: 0 });
  });
});
```

- [ ] **Step 11: Run it to verify it fails**

Run: `cd services/customer-service && npm test -- customer.seed`
Expected: FAIL — `Cannot find module '../src/seed/customer.seed'`.

- [ ] **Step 12: Implement the seeder**

`src/seed/customer.seed.js`:

```js
'use strict';

const Customer = require('../models/customer.model');
const logger = require('../utils/logger');

/** Fixed customers created on first boot. Keyed on email for idempotency. */
const SEED_CUSTOMERS = [
  {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    phone: '+2348012345678',
  },
  {
    name: 'Grace Hopper',
    email: 'grace@example.com',
    phone: '+2348098765432',
  },
];

/**
 * Insert the seed customers if they are absent. Safe to run on every boot:
 * `$setOnInsert` means an existing record is never overwritten.
 * A failure here is logged but never fatal — the service can still serve reads.
 * @returns {Promise<{ inserted: number }>}
 */
async function seedCustomers() {
  let inserted = 0;

  for (const customer of SEED_CUSTOMERS) {
    try {
      const result = await Customer.updateOne(
        { email: customer.email },
        { $setOnInsert: customer },
        { upsert: true }
      );
      inserted += result.upsertedCount || 0;
    } catch (err) {
      logger.error('Failed to seed customer', {
        email: customer.email,
        error: err.message,
      });
    }
  }

  logger.info('Customer seed complete', { inserted, total: SEED_CUSTOMERS.length });
  return { inserted };
}

module.exports = { seedCustomers, SEED_CUSTOMERS };
```

- [ ] **Step 13: Run the tests to verify they pass**

Run: `cd services/customer-service && npm test`
Expected: PASS — nine tests green.

- [ ] **Step 14: Create `src/server.js`**

```js
'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { connectWithRetry } = require('./utils/db');
const { seedCustomers } = require('./seed/customer.seed');

/** Connect the database, seed it, then start listening. */
async function start() {
  try {
    await connectWithRetry(config.mongoUri);

    if (config.seedOnStart) {
      await seedCustomers();
    }

    app.listen(config.port, () => {
      logger.info('Service listening', { port: config.port });
    });
  } catch (err) {
    logger.error('Startup failed', { error: err.message });
    process.exit(1);
  }
}

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { error: String(reason) });
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
  process.exit(1);
});

start();
```

- [ ] **Step 15: Create the `Dockerfile` and `.dockerignore`**

`Dockerfile`:

```dockerfile
FROM node:20-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 3001

CMD ["node", "src/server.js"]
```

`.dockerignore`:

```
node_modules
npm-debug.log
tests
coverage
.env
```

- [ ] **Step 16: Commit**

```bash
git add services/customer-service
git commit -m "feat(customer): add customer service with seeding and unit tests"
```

---

## Task 2: Product service

**Files:**
- Create: `services/product-service/package.json`
- Create: `services/product-service/Dockerfile`
- Create: `services/product-service/.dockerignore`
- Create: `services/product-service/src/config/index.js`
- Create: `services/product-service/src/utils/logger.js`
- Create: `services/product-service/src/utils/app-error.js`
- Create: `services/product-service/src/utils/db.js`
- Create: `services/product-service/src/middleware/error.middleware.js`
- Create: `services/product-service/src/middleware/not-found.middleware.js`
- Create: `services/product-service/src/models/product.model.js`
- Create: `services/product-service/src/controllers/product.controller.js`
- Create: `services/product-service/src/routes/product.routes.js`
- Create: `services/product-service/src/seed/product.seed.js`
- Create: `services/product-service/src/app.js`
- Create: `services/product-service/src/server.js`
- Test: `services/product-service/tests/product.controller.test.js`
- Test: `services/product-service/tests/product.seed.test.js`

**Interfaces:**
- Consumes: nothing from Task 1 at runtime. Copies `utils/logger.js`, `utils/app-error.js`, `utils/db.js`, `middleware/error.middleware.js`, and `middleware/not-found.middleware.js` from Task 1 **verbatim**, changing only the `SERVICE` fallback in `logger.js` to `'product-service'`.
- Produces: HTTP contract used by Task 3 — `GET /products/:productId` returns `200 { message, data: { id, name, description, price, stock } }` where `price` is a Number and `stock` is a Number, or `404 { message: "Product not found" }`. Also `GET /health` and `GET /products`.

- [ ] **Step 1: Create `package.json`**

Identical to Task 1 Step 1 except `"name": "product-service"` and `"description": "Owns the product catalogue for the e-commerce platform."`.

```json
{
  "name": "product-service",
  "version": "1.0.0",
  "private": true,
  "description": "Owns the product catalogue for the e-commerce platform.",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js",
    "test": "jest --runInBand"
  },
  "dependencies": {
    "express": "^4.19.2",
    "mongoose": "^8.4.0"
  },
  "devDependencies": {
    "jest": "^29.7.0",
    "supertest": "^7.0.0"
  },
  "jest": {
    "testEnvironment": "node",
    "clearMocks": true
  }
}
```

- [ ] **Step 2: Copy the shared files from customer-service**

Copy these five files verbatim from `services/customer-service/src/` into `services/product-service/src/`:
`utils/logger.js`, `utils/app-error.js`, `utils/db.js`, `middleware/error.middleware.js`, `middleware/not-found.middleware.js`.

Then change one line in `src/utils/logger.js`:

```js
const SERVICE = process.env.SERVICE_NAME || 'product-service';
```

- [ ] **Step 3: Create `src/config/index.js`**

```js
'use strict';

/** Environment-derived configuration for product-service. */
module.exports = {
  serviceName: 'product-service',
  port: Number(process.env.PORT) || 3002,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/products_db',
  seedOnStart: process.env.SEED_ON_START !== 'false',
};
```

- [ ] **Step 4: Create `src/models/product.model.js`**

```js
'use strict';

const mongoose = require('mongoose');

const productSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, required: true, trim: true },
    price: { type: Number, required: true, min: 0 },
    stock: { type: Number, required: true, min: 0, default: 0 },
  },
  { timestamps: true }
);

/** Shape returned across the service boundary. */
productSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    id: this._id.toString(),
    name: this.name,
    description: this.description,
    price: this.price,
    stock: this.stock,
  };
};

module.exports = mongoose.model('Product', productSchema);
```

- [ ] **Step 5: Write the failing controller tests**

`tests/product.controller.test.js`:

```js
'use strict';

jest.mock('../src/models/product.model');

const request = require('supertest');
const mongoose = require('mongoose');
const Product = require('../src/models/product.model');
const app = require('../src/app');

/** Build a stub document that behaves like a Mongoose doc for our purposes. */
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
```

- [ ] **Step 6: Run the tests to verify they fail**

Run: `cd services/product-service && npm install && npm test`
Expected: FAIL — `Cannot find module '../src/app'`.

- [ ] **Step 7: Implement the controller, routes, and app**

`src/controllers/product.controller.js`:

```js
'use strict';

const mongoose = require('mongoose');
const Product = require('../models/product.model');
const AppError = require('../utils/app-error');

/**
 * GET /products/:productId
 * Used by order-service to price the order and check availability.
 */
async function getProduct(req, res, next) {
  try {
    const { productId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      throw new AppError('productId must be a valid id', 422);
    }

    const product = await Product.findById(productId);
    if (!product) {
      throw new AppError('Product not found', 404);
    }

    res.status(200).json({
      message: 'Product retrieved',
      data: product.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /products — catalogue listing, used for manual verification. */
async function listProducts(req, res, next) {
  try {
    const products = await Product.find({});

    res.status(200).json({
      message: 'Products retrieved',
      data: products.map((product) => product.toPublicJSON()),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { getProduct, listProducts };
```

`src/routes/product.routes.js`:

```js
'use strict';

const express = require('express');
const controller = require('../controllers/product.controller');

const router = express.Router();

router.get('/', controller.listProducts);
router.get('/:productId', controller.getProduct);

module.exports = router;
```

`src/app.js`:

```js
'use strict';

const express = require('express');
const config = require('./config');
const productRoutes = require('./routes/product.routes');
const errorMiddleware = require('./middleware/error.middleware');
const notFoundMiddleware = require('./middleware/not-found.middleware');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'ok', data: { service: config.serviceName } });
});

app.use('/products', productRoutes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
```

- [ ] **Step 8: Run the tests to verify they pass**

Run: `cd services/product-service && npm test`
Expected: PASS — six tests green.

- [ ] **Step 9: Write the failing seed test**

`tests/product.seed.test.js`:

```js
'use strict';

jest.mock('../src/models/product.model');

const Product = require('../src/models/product.model');
const { seedProducts, SEED_PRODUCTS } = require('../src/seed/product.seed');

describe('seedProducts', () => {
  it('seeds five products', () => {
    expect(SEED_PRODUCTS).toHaveLength(5);
  });

  it('gives every seed product a positive price and stock', () => {
    SEED_PRODUCTS.forEach((product) => {
      expect(product.price).toBeGreaterThan(0);
      expect(product.stock).toBeGreaterThan(0);
    });
  });

  it('upserts every seed product keyed on name', async () => {
    Product.updateOne.mockResolvedValue({ upsertedCount: 1 });

    await seedProducts();

    expect(Product.updateOne).toHaveBeenCalledTimes(SEED_PRODUCTS.length);
    SEED_PRODUCTS.forEach((product) => {
      expect(Product.updateOne).toHaveBeenCalledWith(
        { name: product.name },
        { $setOnInsert: product },
        { upsert: true }
      );
    });
  });

  it('is idempotent — a second run inserts nothing new', async () => {
    Product.updateOne.mockResolvedValue({ upsertedCount: 0 });

    const result = await seedProducts();

    expect(result.inserted).toBe(0);
  });

  it('does not throw when a seed write fails', async () => {
    Product.updateOne.mockRejectedValue(new Error('duplicate key'));

    await expect(seedProducts()).resolves.toEqual({ inserted: 0 });
  });
});
```

- [ ] **Step 10: Run it to verify it fails**

Run: `cd services/product-service && npm test -- product.seed`
Expected: FAIL — `Cannot find module '../src/seed/product.seed'`.

- [ ] **Step 11: Implement the seeder**

`src/seed/product.seed.js`:

```js
'use strict';

const Product = require('../models/product.model');
const logger = require('../utils/logger');

/** Fixed catalogue created on first boot. Keyed on name for idempotency. */
const SEED_PRODUCTS = [
  {
    name: 'Mechanical Keyboard',
    description: 'Tactile 87-key board with hot-swappable switches.',
    price: 45000,
    stock: 12,
  },
  {
    name: 'Wireless Mouse',
    description: 'Six-button ergonomic mouse, 70-day battery.',
    price: 18500,
    stock: 30,
  },
  {
    name: '27-inch Monitor',
    description: '1440p IPS panel at 144Hz.',
    price: 210000,
    stock: 7,
  },
  {
    name: 'USB-C Hub',
    description: 'Seven-port hub with 100W passthrough charging.',
    price: 32000,
    stock: 25,
  },
  {
    name: 'Noise-Cancelling Headphones',
    description: 'Over-ear headphones with 40-hour playback.',
    price: 96000,
    stock: 15,
  },
];

/**
 * Insert the seed products if they are absent. Safe to run on every boot.
 * A failure here is logged but never fatal.
 * @returns {Promise<{ inserted: number }>}
 */
async function seedProducts() {
  let inserted = 0;

  for (const product of SEED_PRODUCTS) {
    try {
      const result = await Product.updateOne(
        { name: product.name },
        { $setOnInsert: product },
        { upsert: true }
      );
      inserted += result.upsertedCount || 0;
    } catch (err) {
      logger.error('Failed to seed product', {
        name: product.name,
        error: err.message,
      });
    }
  }

  logger.info('Product seed complete', { inserted, total: SEED_PRODUCTS.length });
  return { inserted };
}

module.exports = { seedProducts, SEED_PRODUCTS };
```

- [ ] **Step 12: Run the tests to verify they pass**

Run: `cd services/product-service && npm test`
Expected: PASS — eleven tests green.

- [ ] **Step 13: Create `src/server.js`**

Same shape as Task 1 Step 14, with the product seeder:

```js
'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { connectWithRetry } = require('./utils/db');
const { seedProducts } = require('./seed/product.seed');

/** Connect the database, seed it, then start listening. */
async function start() {
  try {
    await connectWithRetry(config.mongoUri);

    if (config.seedOnStart) {
      await seedProducts();
    }

    app.listen(config.port, () => {
      logger.info('Service listening', { port: config.port });
    });
  } catch (err) {
    logger.error('Startup failed', { error: err.message });
    process.exit(1);
  }
}

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { error: String(reason) });
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
  process.exit(1);
});

start();
```

- [ ] **Step 14: Create the `Dockerfile` and `.dockerignore`**

Same as Task 1 Step 15 with `EXPOSE 3002`.

```dockerfile
FROM node:20-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 3002

CMD ["node", "src/server.js"]
```

`.dockerignore`:

```
node_modules
npm-debug.log
tests
coverage
.env
```

- [ ] **Step 15: Commit**

```bash
git add services/product-service
git commit -m "feat(product): add product service with catalogue seeding and unit tests"
```

---

## Task 3: Payment service

Built before order-service so that order-service's payment client has a settled contract to code against.

**Files:**
- Create: `services/payment-service/package.json`
- Create: `services/payment-service/Dockerfile`
- Create: `services/payment-service/.dockerignore`
- Create: `services/payment-service/src/config/index.js`
- Create: `services/payment-service/src/utils/logger.js`
- Create: `services/payment-service/src/utils/app-error.js`
- Create: `services/payment-service/src/messaging/publisher.js`
- Create: `services/payment-service/src/middleware/error.middleware.js`
- Create: `services/payment-service/src/middleware/not-found.middleware.js`
- Create: `services/payment-service/src/controllers/payment.controller.js`
- Create: `services/payment-service/src/routes/payment.routes.js`
- Create: `services/payment-service/src/app.js`
- Create: `services/payment-service/src/server.js`
- Test: `services/payment-service/tests/publisher.test.js`
- Test: `services/payment-service/tests/payment.controller.test.js`

**Interfaces:**
- Consumes: `utils/logger.js`, `utils/app-error.js`, `middleware/error.middleware.js`, `middleware/not-found.middleware.js` copied verbatim from Task 1, with the `logger.js` `SERVICE` fallback changed to `'payment-service'`. **Does not** copy `utils/db.js` — this service has no database.
- Produces:
  - HTTP contract used by Task 4 — `POST /payments` with body `{ customerId, orderId, productId, amount }` returns `201 { message: "Payment processed", data: { paymentReference, orderId, status: "success" } }`, or `422 { message }` on a validation failure.
  - Message contract used by Task 5 — published to exchange `ecommerce.payments` with routing key `payment.completed`, body JSON `{ customerId, orderId, productId, amount, paymentReference, status, occurredAt }` where `occurredAt` is an ISO 8601 string.
  - Exported publisher API: `initPublisher()`, `publishPaymentCompleted(payload)` returning `Promise<boolean>`, `closePublisher()`, and `EXCHANGE`/`ROUTING_KEY` constants.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "payment-service",
  "version": "1.0.0",
  "private": true,
  "description": "Demonstration-only payment stub. Publishes transaction details to RabbitMQ.",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js",
    "test": "jest --runInBand"
  },
  "dependencies": {
    "amqplib": "^0.10.4",
    "express": "^4.19.2",
    "uuid": "^9.0.1"
  },
  "devDependencies": {
    "jest": "^29.7.0",
    "supertest": "^7.0.0"
  },
  "jest": {
    "testEnvironment": "node",
    "clearMocks": true
  }
}
```

- [ ] **Step 2: Copy the shared files and create the config**

Copy `utils/logger.js`, `utils/app-error.js`, `middleware/error.middleware.js`, `middleware/not-found.middleware.js` from `services/customer-service/src/`. Change the `logger.js` `SERVICE` fallback:

```js
const SERVICE = process.env.SERVICE_NAME || 'payment-service';
```

`src/config/index.js`:

```js
'use strict';

/** Environment-derived configuration for payment-service. No database. */
module.exports = {
  serviceName: 'payment-service',
  port: Number(process.env.PORT) || 3004,
  rabbitUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  rabbitRetries: Number(process.env.RABBITMQ_RETRIES) || 10,
  rabbitRetryDelayMs: Number(process.env.RABBITMQ_RETRY_DELAY_MS) || 3000,
};
```

- [ ] **Step 3: Write the failing publisher test**

`tests/publisher.test.js`:

```js
'use strict';

jest.mock('amqplib');

const amqp = require('amqplib');
const {
  initPublisher,
  publishPaymentCompleted,
  closePublisher,
  EXCHANGE,
  ROUTING_KEY,
} = require('../src/messaging/publisher');

/** Minimal confirm-channel double. */
function mockChannel() {
  return {
    assertExchange: jest.fn().mockResolvedValue({}),
    publish: jest.fn((exchange, key, content, options, callback) => {
      callback(null);
      return true;
    }),
    close: jest.fn().mockResolvedValue(undefined),
  };
}

function mockConnection(channel) {
  return {
    createConfirmChannel: jest.fn().mockResolvedValue(channel),
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
}

afterEach(async () => {
  await closePublisher();
});

describe('initPublisher', () => {
  it('asserts a durable topic exchange', async () => {
    const channel = mockChannel();
    amqp.connect.mockResolvedValue(mockConnection(channel));

    await initPublisher();

    expect(channel.assertExchange).toHaveBeenCalledWith(EXCHANGE, 'topic', {
      durable: true,
    });
  });

  it('retries then throws when the broker never comes up', async () => {
    amqp.connect.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(initPublisher({ retries: 2, delayMs: 1 })).rejects.toThrow(
      'ECONNREFUSED'
    );
    expect(amqp.connect).toHaveBeenCalledTimes(2);
  });
});

describe('publishPaymentCompleted', () => {
  const payload = {
    customerId: '664c1f0a1a2b3c4d5e6f7081',
    orderId: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    productId: '664c1f0a1a2b3c4d5e6f7082',
    amount: 45000,
    paymentReference: 'pay_9f8e7d6c',
    status: 'success',
    occurredAt: '2026-07-29T10:00:00.000Z',
  };

  it('publishes a persistent JSON message on the payment.completed key', async () => {
    const channel = mockChannel();
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    const published = await publishPaymentCompleted(payload);

    expect(published).toBe(true);
    const [exchange, routingKey, content, options] = channel.publish.mock.calls[0];
    expect(exchange).toBe(EXCHANGE);
    expect(routingKey).toBe(ROUTING_KEY);
    expect(JSON.parse(content.toString())).toEqual(payload);
    expect(options).toMatchObject({ persistent: true, contentType: 'application/json' });
  });

  it('resolves false when the broker nacks the message', async () => {
    const channel = mockChannel();
    channel.publish = jest.fn((exchange, key, content, options, callback) => {
      callback(new Error('nacked'));
      return true;
    });
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    await expect(publishPaymentCompleted(payload)).resolves.toBe(false);
  });

  it('resolves false when the publisher was never initialised', async () => {
    await expect(publishPaymentCompleted(payload)).resolves.toBe(false);
  });
});
```

- [ ] **Step 4: Run it to verify it fails**

Run: `cd services/payment-service && npm install && npm test`
Expected: FAIL — `Cannot find module '../src/messaging/publisher'`.

- [ ] **Step 5: Implement the publisher**

`src/messaging/publisher.js`:

```js
'use strict';

const amqp = require('amqplib');
const config = require('../config');
const logger = require('../utils/logger');

/** Durable topic exchange every payment event is published to. */
const EXCHANGE = 'ecommerce.payments';
/** Routing key transaction-service binds its queue to. */
const ROUTING_KEY = 'payment.completed';

let connection = null;
let channel = null;

/**
 * Connect to RabbitMQ and assert the exchange, retrying with linear backoff
 * so container start order does not matter.
 * Uses a confirm channel so a publish is only reported successful once the
 * broker has accepted it.
 * @param {{ retries?: number, delayMs?: number }} [opts]
 * @returns {Promise<void>}
 */
async function initPublisher(opts = {}) {
  const retries = opts.retries ?? config.rabbitRetries;
  const delayMs = opts.delayMs ?? config.rabbitRetryDelayMs;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      connection = await amqp.connect(config.rabbitUrl);
      connection.on('error', (err) => {
        logger.error('RabbitMQ connection error', { error: err.message });
      });

      channel = await connection.createConfirmChannel();
      await channel.assertExchange(EXCHANGE, 'topic', { durable: true });

      logger.info('Publisher ready', { exchange: EXCHANGE });
      return;
    } catch (err) {
      logger.warn('RabbitMQ connection failed', {
        attempt,
        retries,
        error: err.message,
      });
      connection = null;
      channel = null;
      if (attempt === retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Publish one transaction record for the worker to persist.
 * Never throws: a publish failure must not fail the caller's HTTP request.
 * @param {{ customerId: string, orderId: string, productId: string,
 *           amount: number, paymentReference: string, status: string,
 *           occurredAt: string }} payload
 * @returns {Promise<boolean>} true when the broker confirmed the message.
 */
async function publishPaymentCompleted(payload) {
  if (!channel) {
    logger.error('Publish skipped — publisher not initialised', {
      orderId: payload.orderId,
    });
    return false;
  }

  try {
    return await new Promise((resolve) => {
      channel.publish(
        EXCHANGE,
        ROUTING_KEY,
        Buffer.from(JSON.stringify(payload)),
        { persistent: true, contentType: 'application/json' },
        (err) => {
          if (err) {
            logger.error('Broker nacked message', {
              orderId: payload.orderId,
              error: err.message,
            });
            resolve(false);
            return;
          }
          logger.info('Published payment.completed', { orderId: payload.orderId });
          resolve(true);
        }
      );
    });
  } catch (err) {
    logger.error('Publish threw', { orderId: payload.orderId, error: err.message });
    return false;
  }
}

/** Close the channel and connection. Safe to call when never initialised. */
async function closePublisher() {
  try {
    if (channel) await channel.close();
    if (connection) await connection.close();
  } catch (err) {
    logger.warn('Error closing publisher', { error: err.message });
  } finally {
    channel = null;
    connection = null;
  }
}

module.exports = {
  initPublisher,
  publishPaymentCompleted,
  closePublisher,
  EXCHANGE,
  ROUTING_KEY,
};
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd services/payment-service && npm test`
Expected: PASS — five tests green.

- [ ] **Step 7: Write the failing controller tests**

`tests/payment.controller.test.js`:

```js
'use strict';

jest.mock('../src/messaging/publisher', () => ({
  publishPaymentCompleted: jest.fn(),
  EXCHANGE: 'ecommerce.payments',
  ROUTING_KEY: 'payment.completed',
}));

const request = require('supertest');
const { publishPaymentCompleted } = require('../src/messaging/publisher');
const app = require('../src/app');

const validBody = {
  customerId: '664c1f0a1a2b3c4d5e6f7081',
  orderId: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  productId: '664c1f0a1a2b3c4d5e6f7082',
  amount: 45000,
};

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
    expect(typeof res.body.data.paymentReference).toBe('string');
    expect(res.body.data.paymentReference.startsWith('pay_')).toBe(true);
  });

  it('publishes the full transaction payload to the queue', async () => {
    publishPaymentCompleted.mockResolvedValue(true);

    const res = await request(app).post('/payments').send(validBody);

    expect(publishPaymentCompleted).toHaveBeenCalledTimes(1);
    const payload = publishPaymentCompleted.mock.calls[0][0];
    expect(payload).toMatchObject({
      customerId: validBody.customerId,
      orderId: validBody.orderId,
      productId: validBody.productId,
      amount: validBody.amount,
      paymentReference: res.body.data.paymentReference,
      status: 'success',
    });
    expect(new Date(payload.occurredAt).toISOString()).toBe(payload.occurredAt);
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
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', undefined],
    ['zero', 0],
    ['negative', -10],
    ['non-numeric', 'lots'],
  ])('returns 422 when amount is %s', async (label, amount) => {
    const res = await request(app)
      .post('/payments')
      .send({ ...validBody, amount });

    expect(res.status).toBe(422);
    expect(res.body.message).toBe('amount must be a number greater than 0');
    expect(publishPaymentCompleted).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 8: Run it to verify it fails**

Run: `cd services/payment-service && npm test -- payment.controller`
Expected: FAIL — `Cannot find module '../src/app'`.

- [ ] **Step 9: Implement the controller, routes, and app**

`src/controllers/payment.controller.js`:

```js
'use strict';

const { randomUUID } = require('crypto');
const { publishPaymentCompleted } = require('../messaging/publisher');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/** Fields that must be present, non-empty strings. */
const REQUIRED_STRING_FIELDS = ['customerId', 'orderId', 'productId'];

/**
 * Validate the payment request body.
 * @param {object} body
 * @throws {AppError} 422 on the first problem found.
 */
function validatePaymentBody(body) {
  for (const field of REQUIRED_STRING_FIELDS) {
    const value = body[field];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new AppError(`${field} is required`, 422);
    }
  }

  if (typeof body.amount !== 'number' || !Number.isFinite(body.amount) || body.amount <= 0) {
    throw new AppError('amount must be a number greater than 0', 422);
  }
}

/**
 * POST /payments
 * Demonstration stub: no money moves. It mints a reference, publishes the
 * transaction to RabbitMQ for the history worker, and reports success.
 * A publish failure is logged and absorbed — the caller still gets a 201,
 * because order-service treats payment as off the critical path.
 */
async function createPayment(req, res, next) {
  try {
    validatePaymentBody(req.body);

    const { customerId, orderId, productId, amount } = req.body;
    const paymentReference = `pay_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const payload = {
      customerId,
      orderId,
      productId,
      amount,
      paymentReference,
      status: 'success',
      occurredAt: new Date().toISOString(),
    };

    try {
      const published = await publishPaymentCompleted(payload);
      if (!published) {
        logger.warn('Transaction not queued', { orderId });
      }
    } catch (err) {
      logger.error('Publish attempt failed', { orderId, error: err.message });
    }

    res.status(201).json({
      message: 'Payment processed',
      data: { paymentReference, orderId, status: 'success' },
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { createPayment, validatePaymentBody };
```

`src/routes/payment.routes.js`:

```js
'use strict';

const express = require('express');
const controller = require('../controllers/payment.controller');

const router = express.Router();

router.post('/', controller.createPayment);

module.exports = router;
```

`src/app.js`:

```js
'use strict';

const express = require('express');
const config = require('./config');
const paymentRoutes = require('./routes/payment.routes');
const errorMiddleware = require('./middleware/error.middleware');
const notFoundMiddleware = require('./middleware/not-found.middleware');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'ok', data: { service: config.serviceName } });
});

app.use('/payments', paymentRoutes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
```

- [ ] **Step 10: Run the tests to verify they pass**

Run: `cd services/payment-service && npm test`
Expected: PASS — sixteen tests green.

- [ ] **Step 11: Create `src/server.js`**

```js
'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { initPublisher, closePublisher } = require('./messaging/publisher');

/** Connect to the broker, then start listening. */
async function start() {
  try {
    await initPublisher();

    app.listen(config.port, () => {
      logger.info('Service listening', { port: config.port });
    });
  } catch (err) {
    logger.error('Startup failed', { error: err.message });
    process.exit(1);
  }
}

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, closing publisher');
  await closePublisher();
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { error: String(reason) });
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
  process.exit(1);
});

start();
```

- [ ] **Step 12: Create the `Dockerfile` and `.dockerignore`**

```dockerfile
FROM node:20-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 3004

CMD ["node", "src/server.js"]
```

`.dockerignore`:

```
node_modules
npm-debug.log
tests
coverage
.env
```

- [ ] **Step 13: Commit**

```bash
git add services/payment-service
git commit -m "feat(payment): add payment stub publishing transactions to RabbitMQ"
```

---

## Task 4: Order service

**Files:**
- Create: `services/order-service/package.json`
- Create: `services/order-service/Dockerfile`
- Create: `services/order-service/.dockerignore`
- Create: `services/order-service/src/config/index.js`
- Create: `services/order-service/src/utils/logger.js`
- Create: `services/order-service/src/utils/app-error.js`
- Create: `services/order-service/src/utils/db.js`
- Create: `services/order-service/src/middleware/error.middleware.js`
- Create: `services/order-service/src/middleware/not-found.middleware.js`
- Create: `services/order-service/src/models/order.model.js`
- Create: `services/order-service/src/services/customer.client.js`
- Create: `services/order-service/src/services/product.client.js`
- Create: `services/order-service/src/services/payment.client.js`
- Create: `services/order-service/src/controllers/order.controller.js`
- Create: `services/order-service/src/routes/order.routes.js`
- Create: `services/order-service/src/app.js`
- Create: `services/order-service/src/server.js`
- Test: `services/order-service/tests/customer.client.test.js`
- Test: `services/order-service/tests/product.client.test.js`
- Test: `services/order-service/tests/payment.client.test.js`
- Test: `services/order-service/tests/order.controller.test.js`

**Interfaces:**
- Consumes:
  - Task 1's `GET /customers/:customerId` → `200 { data: { id, name, email, phone } }` or `404`.
  - Task 2's `GET /products/:productId` → `200 { data: { id, name, description, price, stock } }` or `404`.
  - Task 3's `POST /payments` with `{ customerId, orderId, productId, amount }` → `201 { data: { paymentReference, orderId, status } }`.
  - `utils/*` and `middleware/*` copied verbatim from Task 1, `logger.js` `SERVICE` fallback changed to `'order-service'`.
- Produces: `POST /orders` with body `{ customerId, productId, amount? }` → `201 { message: "Order created", data: { customerId, orderId, productId, orderStatus } }`. Also `GET /orders/:orderId` and `GET /health`.
- Client function signatures later steps rely on: `fetchCustomer(customerId)` → `Promise<object>` (throws `AppError` 404/503), `fetchProduct(productId)` → `Promise<object>` (throws `AppError` 404/503), `requestPayment({ customerId, orderId, productId, amount })` → `Promise<{ paymentReference: string } | null>` (never throws).

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "order-service",
  "version": "1.0.0",
  "private": true,
  "description": "Public entry point. Orchestrates customer and product checks, persists orders, and calls payment.",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js",
    "test": "jest --runInBand"
  },
  "dependencies": {
    "axios": "^1.7.2",
    "express": "^4.19.2",
    "mongoose": "^8.4.0",
    "uuid": "^9.0.1"
  },
  "devDependencies": {
    "jest": "^29.7.0",
    "supertest": "^7.0.0"
  },
  "jest": {
    "testEnvironment": "node",
    "clearMocks": true
  }
}
```

- [ ] **Step 2: Copy the shared files and create the config**

Copy `utils/logger.js`, `utils/app-error.js`, `utils/db.js`, `middleware/error.middleware.js`, `middleware/not-found.middleware.js` from `services/customer-service/src/`. Change the `logger.js` `SERVICE` fallback:

```js
const SERVICE = process.env.SERVICE_NAME || 'order-service';
```

`src/config/index.js`:

```js
'use strict';

/** Environment-derived configuration for order-service. */
module.exports = {
  serviceName: 'order-service',
  port: Number(process.env.PORT) || 3003,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/orders_db',
  customerServiceUrl: process.env.CUSTOMER_SERVICE_URL || 'http://localhost:3001',
  productServiceUrl: process.env.PRODUCT_SERVICE_URL || 'http://localhost:3002',
  paymentServiceUrl: process.env.PAYMENT_SERVICE_URL || 'http://localhost:3004',
  /** Customer and product lookups are fatal, so they get a longer budget. */
  lookupTimeoutMs: Number(process.env.LOOKUP_TIMEOUT_MS) || 5000,
  /** Payment is off the critical path, so it gets a short leash. */
  paymentTimeoutMs: Number(process.env.PAYMENT_TIMEOUT_MS) || 2000,
};
```

- [ ] **Step 3: Create `src/models/order.model.js`**

```js
'use strict';

const mongoose = require('mongoose');

/**
 * Order statuses. Only `pending` is written in this scope — the brief
 * specifies the persisted order and the response both carry `pending`, and
 * no payment-confirmation path exists to advance it. The other two are
 * reserved for that future transition.
 */
const ORDER_STATUSES = ['pending', 'paid', 'failed'];

const orderSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    orderStatus: {
      type: String,
      required: true,
      enum: ORDER_STATUSES,
      default: 'pending',
    },
    paymentReference: { type: String, default: null },
  },
  { timestamps: true }
);

/** The four fields the brief requires in the customer-facing response. */
orderSchema.methods.toOrderConfirmation = function toOrderConfirmation() {
  return {
    customerId: this.customerId,
    orderId: this.orderId,
    productId: this.productId,
    orderStatus: this.orderStatus,
  };
};

/** Fuller view, used by GET /orders/:orderId. */
orderSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    orderId: this.orderId,
    customerId: this.customerId,
    productId: this.productId,
    amount: this.amount,
    orderStatus: this.orderStatus,
    paymentReference: this.paymentReference,
  };
};

const Order = mongoose.model('Order', orderSchema);
Order.ORDER_STATUSES = ORDER_STATUSES;

module.exports = Order;
```

- [ ] **Step 4: Write the failing REST client tests**

`tests/customer.client.test.js`:

```js
'use strict';

jest.mock('axios');

const axios = require('axios');
const { fetchCustomer } = require('../src/services/customer.client');

describe('fetchCustomer', () => {
  it('returns the customer data envelope contents', async () => {
    const customer = { id: 'c1', name: 'Ada Lovelace', email: 'ada@example.com' };
    axios.get.mockResolvedValue({ status: 200, data: { message: 'ok', data: customer } });

    await expect(fetchCustomer('c1')).resolves.toEqual(customer);
    expect(axios.get).toHaveBeenCalledWith(
      'http://localhost:3001/customers/c1',
      expect.objectContaining({ timeout: 5000 })
    );
  });

  it('throws a 404 AppError when the customer is absent', async () => {
    axios.get.mockRejectedValue({
      response: { status: 404, data: { message: 'Customer not found' } },
    });

    await expect(fetchCustomer('missing')).rejects.toMatchObject({
      statusCode: 404,
      message: 'Customer not found',
    });
  });

  it('throws a 503 AppError when the service is unreachable', async () => {
    axios.get.mockRejectedValue({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });

    await expect(fetchCustomer('c1')).rejects.toMatchObject({
      statusCode: 503,
      message: 'Customer service unavailable',
    });
  });

  it('throws a 503 AppError when the request times out', async () => {
    axios.get.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout of 5000ms' });

    await expect(fetchCustomer('c1')).rejects.toMatchObject({ statusCode: 503 });
  });
});
```

`tests/product.client.test.js`:

```js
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
});
```

`tests/payment.client.test.js`:

```js
'use strict';

jest.mock('axios');

const axios = require('axios');
const { requestPayment } = require('../src/services/payment.client');

const args = {
  customerId: 'c1',
  orderId: 'o1',
  productId: 'p1',
  amount: 45000,
};

describe('requestPayment', () => {
  it('posts the full payload including productId', async () => {
    axios.post.mockResolvedValue({
      status: 201,
      data: { message: 'Payment processed', data: { paymentReference: 'pay_abc', orderId: 'o1', status: 'success' } },
    });

    const result = await requestPayment(args);

    expect(result).toEqual({ paymentReference: 'pay_abc', orderId: 'o1', status: 'success' });
    expect(axios.post).toHaveBeenCalledWith(
      'http://localhost:3004/payments',
      args,
      expect.objectContaining({ timeout: 2000 })
    );
  });

  it('returns null instead of throwing when payment errors', async () => {
    axios.post.mockRejectedValue({ response: { status: 500, data: { message: 'boom' } } });

    await expect(requestPayment(args)).resolves.toBeNull();
  });

  it('returns null instead of throwing when payment times out', async () => {
    axios.post.mockRejectedValue({ code: 'ECONNABORTED', message: 'timeout of 2000ms' });

    await expect(requestPayment(args)).resolves.toBeNull();
  });

  it('returns null instead of throwing when payment is unreachable', async () => {
    axios.post.mockRejectedValue({ code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' });

    await expect(requestPayment(args)).resolves.toBeNull();
  });
});
```

- [ ] **Step 5: Run the client tests to verify they fail**

Run: `cd services/order-service && npm install && npm test`
Expected: FAIL — `Cannot find module '../src/services/customer.client'`.

- [ ] **Step 6: Implement the three REST clients**

`src/services/customer.client.js`:

```js
'use strict';

const axios = require('axios');
const config = require('../config');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * Fetch a customer from customer-service over REST.
 * A failure here is fatal to the order — an order needs a real customer.
 * @param {string} customerId
 * @returns {Promise<{ id: string, name: string, email: string, phone: string }>}
 * @throws {AppError} 404 when absent, 503 when customer-service is unreachable.
 */
async function fetchCustomer(customerId) {
  const url = `${config.customerServiceUrl}/customers/${customerId}`;

  try {
    const response = await axios.get(url, { timeout: config.lookupTimeoutMs });
    return response.data.data;
  } catch (err) {
    if (err.response && err.response.status === 404) {
      throw new AppError('Customer not found', 404);
    }
    if (err.response && err.response.status === 422) {
      throw new AppError('customerId must be a valid id', 422);
    }

    logger.error('Customer lookup failed', { customerId, error: err.message });
    throw new AppError('Customer service unavailable', 503);
  }
}

module.exports = { fetchCustomer };
```

`src/services/product.client.js`:

```js
'use strict';

const axios = require('axios');
const config = require('../config');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * Fetch a product from product-service over REST.
 * A failure here is fatal to the order — the product supplies the price.
 * @param {string} productId
 * @returns {Promise<{ id: string, name: string, description: string,
 *                     price: number, stock: number }>}
 * @throws {AppError} 404 when absent, 503 when product-service is unreachable.
 */
async function fetchProduct(productId) {
  const url = `${config.productServiceUrl}/products/${productId}`;

  try {
    const response = await axios.get(url, { timeout: config.lookupTimeoutMs });
    return response.data.data;
  } catch (err) {
    if (err.response && err.response.status === 404) {
      throw new AppError('Product not found', 404);
    }
    if (err.response && err.response.status === 422) {
      throw new AppError('productId must be a valid id', 422);
    }

    logger.error('Product lookup failed', { productId, error: err.message });
    throw new AppError('Product service unavailable', 503);
  }
}

module.exports = { fetchProduct };
```

`src/services/payment.client.js`:

```js
'use strict';

const axios = require('axios');
const config = require('../config');
const logger = require('../utils/logger');

/**
 * Ask payment-service to process the order's payment.
 *
 * Deliberately never throws. Payment is off the critical path: if it fails
 * the order still stands as `pending` and the customer still gets a 201.
 *
 * `productId` is included even though the brief's field list for this call
 * omits it, because payment-service must publish `productId` to the
 * transaction queue and has no other way to learn it.
 *
 * @param {{ customerId: string, orderId: string, productId: string,
 *           amount: number }} args
 * @returns {Promise<{ paymentReference: string, orderId: string,
 *                     status: string } | null>} null on any failure.
 */
async function requestPayment(args) {
  const url = `${config.paymentServiceUrl}/payments`;

  try {
    const response = await axios.post(url, args, {
      timeout: config.paymentTimeoutMs,
    });
    return response.data.data;
  } catch (err) {
    logger.error('Payment request failed', {
      orderId: args.orderId,
      error: err.message,
    });
    return null;
  }
}

module.exports = { requestPayment };
```

- [ ] **Step 7: Run the client tests to verify they pass**

Run: `cd services/order-service && npm test`
Expected: PASS — eleven client tests green.

- [ ] **Step 8: Write the failing controller tests**

`tests/order.controller.test.js`:

```js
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

/**
 * Stub the Order model's create() so it echoes back a doc with the helper
 * methods the controller calls.
 */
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

  it('sends customerId, orderId, productId and amount to payment', async () => {
    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount: 45000 });

    expect(requestPayment).toHaveBeenCalledWith({
      customerId: CUSTOMER_ID,
      orderId: res.body.data.orderId,
      productId: PRODUCT_ID,
      amount: 45000,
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

  it('returns 422 when amount is present but not a positive number', async () => {
    const res = await request(app)
      .post('/orders')
      .send({ customerId: CUSTOMER_ID, productId: PRODUCT_ID, amount: -5 });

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
```

- [ ] **Step 9: Run it to verify it fails**

Run: `cd services/order-service && npm test -- order.controller`
Expected: FAIL — `Cannot find module '../src/app'`.

- [ ] **Step 10: Implement the controller**

`src/controllers/order.controller.js`:

```js
'use strict';

const { v4: uuidv4 } = require('uuid');
const Order = require('../models/order.model');
const { fetchCustomer } = require('../services/customer.client');
const { fetchProduct } = require('../services/product.client');
const { requestPayment } = require('../services/payment.client');
const AppError = require('../utils/app-error');
const logger = require('../utils/logger');

/**
 * Validate the create-order body.
 * `amount` is optional; when present it must be a positive number.
 * @param {object} body
 * @throws {AppError} 422 on the first problem found.
 */
function validateCreateOrderBody(body) {
  for (const field of ['customerId', 'productId']) {
    const value = body[field];
    if (typeof value !== 'string' || value.trim() === '') {
      throw new AppError(`${field} is required`, 422);
    }
  }

  if (body.amount !== undefined) {
    if (
      typeof body.amount !== 'number' ||
      !Number.isFinite(body.amount) ||
      body.amount <= 0
    ) {
      throw new AppError('amount must be a number greater than 0', 422);
    }
  }
}

/**
 * Reconcile the requested amount against the catalogue price.
 * Omitted amount is derived from the product; a supplied amount must match.
 * @param {number|undefined} requestedAmount
 * @param {number} productPrice
 * @returns {number} The amount to bill.
 * @throws {AppError} 422 on a mismatch.
 */
function resolveAmount(requestedAmount, productPrice) {
  if (requestedAmount === undefined) {
    return productPrice;
  }

  if (requestedAmount !== productPrice) {
    throw new AppError(
      `amount does not match the product price of ${productPrice}`,
      422
    );
  }

  return requestedAmount;
}

/**
 * POST /orders
 *
 * The full orchestration:
 *   1. confirm the customer exists (fatal on failure)
 *   2. confirm the product exists and is in stock (fatal on failure)
 *   3. reconcile the amount against the catalogue price
 *   4. persist the order as `pending` — before payment, because payment
 *      needs the generated orderId
 *   5. call payment-service (absorbed on failure)
 *   6. respond with the four confirmation fields
 */
async function createOrder(req, res, next) {
  try {
    validateCreateOrderBody(req.body);

    const { customerId, productId } = req.body;

    await fetchCustomer(customerId);

    const product = await fetchProduct(productId);
    if (product.stock <= 0) {
      throw new AppError('Product is out of stock', 409);
    }

    const amount = resolveAmount(req.body.amount, product.price);

    const order = await Order.create({
      orderId: uuidv4(),
      customerId,
      productId,
      amount,
      orderStatus: 'pending',
      paymentReference: null,
    });

    logger.info('Order created', { orderId: order.orderId, customerId });

    // Payment is off the critical path. Any failure past this point is
    // logged and absorbed: the order stands and the customer gets a 201.
    try {
      const payment = await requestPayment({
        customerId,
        orderId: order.orderId,
        productId,
        amount,
      });

      if (payment && payment.paymentReference) {
        order.paymentReference = payment.paymentReference;
        await order.save();
      } else {
        logger.warn('Order left without a payment reference', {
          orderId: order.orderId,
        });
      }
    } catch (err) {
      logger.error('Payment step failed', {
        orderId: order.orderId,
        error: err.message,
      });
    }

    res.status(201).json({
      message: 'Order created',
      data: order.toOrderConfirmation(),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /orders/:orderId — fuller order view, used for manual verification. */
async function getOrder(req, res, next) {
  try {
    const order = await Order.findOne({ orderId: req.params.orderId });
    if (!order) {
      throw new AppError('Order not found', 404);
    }

    res.status(200).json({
      message: 'Order retrieved',
      data: order.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  createOrder,
  getOrder,
  validateCreateOrderBody,
  resolveAmount,
};
```

- [ ] **Step 11: Create the routes and app**

`src/routes/order.routes.js`:

```js
'use strict';

const express = require('express');
const controller = require('../controllers/order.controller');

const router = express.Router();

router.post('/', controller.createOrder);
router.get('/:orderId', controller.getOrder);

module.exports = router;
```

`src/app.js`:

```js
'use strict';

const express = require('express');
const config = require('./config');
const orderRoutes = require('./routes/order.routes');
const errorMiddleware = require('./middleware/error.middleware');
const notFoundMiddleware = require('./middleware/not-found.middleware');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'ok', data: { service: config.serviceName } });
});

app.use('/orders', orderRoutes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
```

- [ ] **Step 12: Run the full suite to verify it passes**

Run: `cd services/order-service && npm test`
Expected: PASS — all client and controller tests green.

- [ ] **Step 13: Create `src/server.js`**

```js
'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { connectWithRetry } = require('./utils/db');

/** Connect the database, then start listening. */
async function start() {
  try {
    await connectWithRetry(config.mongoUri);

    app.listen(config.port, () => {
      logger.info('Service listening', { port: config.port });
    });
  } catch (err) {
    logger.error('Startup failed', { error: err.message });
    process.exit(1);
  }
}

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { error: String(reason) });
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
  process.exit(1);
});

start();
```

- [ ] **Step 14: Create the `Dockerfile` and `.dockerignore`**

```dockerfile
FROM node:20-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 3003

CMD ["node", "src/server.js"]
```

`.dockerignore`:

```
node_modules
npm-debug.log
tests
coverage
.env
```

- [ ] **Step 15: Commit**

```bash
git add services/order-service
git commit -m "feat(order): add order orchestration over REST with payment resilience"
```

---

## Task 5: Transaction service (queue worker)

**Files:**
- Create: `services/transaction-service/package.json`
- Create: `services/transaction-service/Dockerfile`
- Create: `services/transaction-service/.dockerignore`
- Create: `services/transaction-service/src/config/index.js`
- Create: `services/transaction-service/src/utils/logger.js`
- Create: `services/transaction-service/src/utils/app-error.js`
- Create: `services/transaction-service/src/utils/db.js`
- Create: `services/transaction-service/src/middleware/error.middleware.js`
- Create: `services/transaction-service/src/middleware/not-found.middleware.js`
- Create: `services/transaction-service/src/models/transaction.model.js`
- Create: `services/transaction-service/src/messaging/handle-message.js`
- Create: `services/transaction-service/src/messaging/consumer.js`
- Create: `services/transaction-service/src/controllers/transaction.controller.js`
- Create: `services/transaction-service/src/routes/transaction.routes.js`
- Create: `services/transaction-service/src/app.js`
- Create: `services/transaction-service/src/server.js`
- Test: `services/transaction-service/tests/handle-message.test.js`
- Test: `services/transaction-service/tests/consumer.test.js`
- Test: `services/transaction-service/tests/transaction.controller.test.js`

**Interfaces:**
- Consumes: Task 3's message contract — exchange `ecommerce.payments`, routing key `payment.completed`, JSON body `{ customerId, orderId, productId, amount, paymentReference, status, occurredAt }`. Also `utils/*` and `middleware/*` copied verbatim from Task 1, `logger.js` `SERVICE` fallback changed to `'transaction-service'`.
- Produces: `GET /transactions` and `GET /transactions/:orderId` for verifying the queue worked end to end, plus `GET /health`. Exported worker API: `handleMessage(rawContent)` → `Promise<{ persisted: boolean, reason?: string }>`, `startConsumer()`, `closeConsumer()`, and the `EXCHANGE`/`ROUTING_KEY`/`QUEUE`/`DLQ` constants.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "transaction-service",
  "version": "1.0.0",
  "private": true,
  "description": "Queue worker. Consumes payment events and stores transaction history.",
  "main": "src/server.js",
  "scripts": {
    "start": "node src/server.js",
    "dev": "node --watch src/server.js",
    "test": "jest --runInBand"
  },
  "dependencies": {
    "amqplib": "^0.10.4",
    "express": "^4.19.2",
    "mongoose": "^8.4.0"
  },
  "devDependencies": {
    "jest": "^29.7.0",
    "supertest": "^7.0.0"
  },
  "jest": {
    "testEnvironment": "node",
    "clearMocks": true
  }
}
```

- [ ] **Step 2: Copy the shared files and create the config**

Copy `utils/logger.js`, `utils/app-error.js`, `utils/db.js`, `middleware/error.middleware.js`, `middleware/not-found.middleware.js` from `services/customer-service/src/`. Change the `logger.js` `SERVICE` fallback:

```js
const SERVICE = process.env.SERVICE_NAME || 'transaction-service';
```

`src/config/index.js`:

```js
'use strict';

/** Environment-derived configuration for transaction-service. */
module.exports = {
  serviceName: 'transaction-service',
  port: Number(process.env.PORT) || 3005,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/transactions_db',
  rabbitUrl: process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672',
  rabbitRetries: Number(process.env.RABBITMQ_RETRIES) || 10,
  rabbitRetryDelayMs: Number(process.env.RABBITMQ_RETRY_DELAY_MS) || 3000,
};
```

- [ ] **Step 3: Create `src/models/transaction.model.js`**

```js
'use strict';

const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    customerId: { type: String, required: true, index: true },
    productId: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    paymentReference: { type: String, required: true },
    status: { type: String, required: true },
    occurredAt: { type: Date, required: true },
  },
  { timestamps: true }
);

/** Shape returned by the read endpoints. */
transactionSchema.methods.toPublicJSON = function toPublicJSON() {
  return {
    orderId: this.orderId,
    customerId: this.customerId,
    productId: this.productId,
    amount: this.amount,
    paymentReference: this.paymentReference,
    status: this.status,
    occurredAt: this.occurredAt,
  };
};

module.exports = mongoose.model('Transaction', transactionSchema);
```

- [ ] **Step 4: Write the failing message-handler tests**

`tests/handle-message.test.js`:

```js
'use strict';

jest.mock('../src/models/transaction.model');

const Transaction = require('../src/models/transaction.model');
const { handleMessage } = require('../src/messaging/handle-message');

const validPayload = {
  customerId: '664c1f0a1a2b3c4d5e6f7081',
  orderId: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
  productId: '664c1f0a1a2b3c4d5e6f7082',
  amount: 45000,
  paymentReference: 'pay_9f8e7d6c',
  status: 'success',
  occurredAt: '2026-07-29T10:00:00.000Z',
};

/** Encode a payload the way the publisher does. */
function encode(payload) {
  return Buffer.from(JSON.stringify(payload));
}

describe('handleMessage — valid messages', () => {
  it('persists the transaction and reports success', async () => {
    Transaction.updateOne.mockResolvedValue({ upsertedCount: 1 });

    const result = await handleMessage(encode(validPayload));

    expect(result.persisted).toBe(true);
    expect(Transaction.updateOne).toHaveBeenCalledWith(
      { orderId: validPayload.orderId },
      {
        $setOnInsert: {
          orderId: validPayload.orderId,
          customerId: validPayload.customerId,
          productId: validPayload.productId,
          amount: validPayload.amount,
          paymentReference: validPayload.paymentReference,
          status: validPayload.status,
          occurredAt: new Date(validPayload.occurredAt),
        },
      },
      { upsert: true }
    );
  });

  it('is idempotent — a redelivered message does not duplicate the record', async () => {
    Transaction.updateOne.mockResolvedValue({ upsertedCount: 0 });

    const result = await handleMessage(encode(validPayload));

    expect(result.persisted).toBe(true);
    expect(Transaction.updateOne).toHaveBeenCalledTimes(1);
  });
});

describe('handleMessage — malformed messages', () => {
  it('rejects content that is not JSON', async () => {
    const result = await handleMessage(Buffer.from('not json at all'));

    expect(result.persisted).toBe(false);
    expect(result.reason).toBe('malformed');
    expect(Transaction.updateOne).not.toHaveBeenCalled();
  });

  it('rejects JSON that is not an object', async () => {
    const result = await handleMessage(encode('a string'));

    expect(result.persisted).toBe(false);
    expect(result.reason).toBe('malformed');
    expect(Transaction.updateOne).not.toHaveBeenCalled();
  });

  it.each([
    'customerId',
    'orderId',
    'productId',
    'amount',
    'paymentReference',
    'status',
    'occurredAt',
  ])('rejects a message missing %s', async (field) => {
    const payload = { ...validPayload };
    delete payload[field];

    const result = await handleMessage(encode(payload));

    expect(result.persisted).toBe(false);
    expect(result.reason).toBe('malformed');
    expect(Transaction.updateOne).not.toHaveBeenCalled();
  });

  it('rejects a non-numeric amount', async () => {
    const result = await handleMessage(encode({ ...validPayload, amount: 'lots' }));

    expect(result.persisted).toBe(false);
    expect(result.reason).toBe('malformed');
  });

  it('rejects an unparseable occurredAt', async () => {
    const result = await handleMessage(
      encode({ ...validPayload, occurredAt: 'never' })
    );

    expect(result.persisted).toBe(false);
    expect(result.reason).toBe('malformed');
  });
});

describe('handleMessage — persistence failures', () => {
  it('reports a retryable failure when the write throws', async () => {
    Transaction.updateOne.mockRejectedValue(new Error('connection lost'));

    const result = await handleMessage(encode(validPayload));

    expect(result.persisted).toBe(false);
    expect(result.reason).toBe('write-failed');
  });
});
```

- [ ] **Step 5: Run it to verify it fails**

Run: `cd services/transaction-service && npm install && npm test`
Expected: FAIL — `Cannot find module '../src/messaging/handle-message'`.

- [ ] **Step 6: Implement the message handler**

`src/messaging/handle-message.js`:

```js
'use strict';

const Transaction = require('../models/transaction.model');
const logger = require('../utils/logger');

/** Every field a payment.completed message must carry. */
const REQUIRED_FIELDS = [
  'customerId',
  'orderId',
  'productId',
  'amount',
  'paymentReference',
  'status',
  'occurredAt',
];

/**
 * Parse and validate raw message content.
 * @param {Buffer} rawContent
 * @returns {object|null} The payload, or null when it is unusable.
 */
function parsePayload(rawContent) {
  let payload;

  try {
    payload = JSON.parse(rawContent.toString());
  } catch (err) {
    logger.error('Message is not valid JSON', { error: err.message });
    return null;
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    logger.error('Message is not a JSON object');
    return null;
  }

  for (const field of REQUIRED_FIELDS) {
    if (payload[field] === undefined || payload[field] === null) {
      logger.error('Message missing required field', { field });
      return null;
    }
  }

  if (typeof payload.amount !== 'number' || !Number.isFinite(payload.amount)) {
    logger.error('Message amount is not a number', { amount: payload.amount });
    return null;
  }

  const occurredAt = new Date(payload.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    logger.error('Message occurredAt is unparseable', {
      occurredAt: payload.occurredAt,
    });
    return null;
  }

  return { ...payload, occurredAt };
}

/**
 * Persist one payment event as a transaction-history record.
 *
 * Upserts on `orderId` so a redelivered message is a no-op rather than a
 * duplicate — RabbitMQ guarantees at-least-once delivery, not exactly-once.
 *
 * @param {Buffer} rawContent The raw AMQP message content.
 * @returns {Promise<{ persisted: boolean, reason?: 'malformed'|'write-failed' }>}
 *   `malformed` means the message can never succeed — dead-letter it.
 *   `write-failed` means the message may succeed later — requeue it.
 */
async function handleMessage(rawContent) {
  const payload = parsePayload(rawContent);

  if (!payload) {
    return { persisted: false, reason: 'malformed' };
  }

  try {
    await Transaction.updateOne(
      { orderId: payload.orderId },
      {
        $setOnInsert: {
          orderId: payload.orderId,
          customerId: payload.customerId,
          productId: payload.productId,
          amount: payload.amount,
          paymentReference: payload.paymentReference,
          status: payload.status,
          occurredAt: payload.occurredAt,
        },
      },
      { upsert: true }
    );

    logger.info('Transaction recorded', { orderId: payload.orderId });
    return { persisted: true };
  } catch (err) {
    logger.error('Failed to record transaction', {
      orderId: payload.orderId,
      error: err.message,
    });
    return { persisted: false, reason: 'write-failed' };
  }
}

module.exports = { handleMessage, REQUIRED_FIELDS };
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `cd services/transaction-service && npm test -- handle-message`
Expected: PASS — thirteen tests green.

- [ ] **Step 8: Write the failing consumer tests**

`tests/consumer.test.js`:

```js
'use strict';

jest.mock('amqplib');
jest.mock('../src/messaging/handle-message');

const amqp = require('amqplib');
const { handleMessage } = require('../src/messaging/handle-message');
const {
  startConsumer,
  closeConsumer,
  EXCHANGE,
  ROUTING_KEY,
  QUEUE,
  DLQ,
} = require('../src/messaging/consumer');

/** Capture the consume callback so tests can drive it directly. */
function mockChannel() {
  const channel = {
    onMessage: null,
    assertExchange: jest.fn().mockResolvedValue({}),
    assertQueue: jest.fn().mockResolvedValue({}),
    bindQueue: jest.fn().mockResolvedValue({}),
    prefetch: jest.fn().mockResolvedValue(undefined),
    consume: jest.fn(async (queue, callback) => {
      channel.onMessage = callback;
      return { consumerTag: 'tag-1' };
    }),
    ack: jest.fn(),
    nack: jest.fn(),
    close: jest.fn().mockResolvedValue(undefined),
  };
  return channel;
}

function mockConnection(channel) {
  return {
    createChannel: jest.fn().mockResolvedValue(channel),
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
}

let channel;

beforeEach(async () => {
  channel = mockChannel();
  amqp.connect.mockResolvedValue(mockConnection(channel));
});

afterEach(async () => {
  await closeConsumer();
});

describe('startConsumer — topology', () => {
  it('asserts the durable exchange', async () => {
    await startConsumer();

    expect(channel.assertExchange).toHaveBeenCalledWith(EXCHANGE, 'topic', {
      durable: true,
    });
  });

  it('asserts the dead-letter queue and the main queue that feeds it', async () => {
    await startConsumer();

    expect(channel.assertQueue).toHaveBeenCalledWith(DLQ, { durable: true });
    expect(channel.assertQueue).toHaveBeenCalledWith(QUEUE, {
      durable: true,
      deadLetterExchange: '',
      deadLetterRoutingKey: DLQ,
    });
  });

  it('binds the queue to the payment.completed routing key', async () => {
    await startConsumer();

    expect(channel.bindQueue).toHaveBeenCalledWith(QUEUE, EXCHANGE, ROUTING_KEY);
  });

  it('takes one message at a time', async () => {
    await startConsumer();

    expect(channel.prefetch).toHaveBeenCalledWith(1);
  });

  it('retries then throws when the broker never comes up', async () => {
    amqp.connect.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(startConsumer({ retries: 2, delayMs: 1 })).rejects.toThrow(
      'ECONNREFUSED'
    );
    expect(amqp.connect).toHaveBeenCalledTimes(2);
  });
});

describe('startConsumer — message disposition', () => {
  const message = { content: Buffer.from('{}') };

  it('acks a message that was persisted', async () => {
    handleMessage.mockResolvedValue({ persisted: true });
    await startConsumer();

    await channel.onMessage(message);

    expect(handleMessage).toHaveBeenCalledWith(message.content);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('dead-letters a malformed message without requeueing it', async () => {
    handleMessage.mockResolvedValue({ persisted: false, reason: 'malformed' });
    await startConsumer();

    await channel.onMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('requeues a message whose write failed, so it can be retried', async () => {
    handleMessage.mockResolvedValue({ persisted: false, reason: 'write-failed' });
    await startConsumer();

    await channel.onMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('dead-letters rather than spinning when the handler itself throws', async () => {
    handleMessage.mockRejectedValue(new Error('unexpected'));
    await startConsumer();

    await channel.onMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('ignores a null message from a cancelled consumer', async () => {
    handleMessage.mockResolvedValue({ persisted: true });
    await startConsumer();

    await channel.onMessage(null);

    expect(handleMessage).not.toHaveBeenCalled();
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 9: Run it to verify it fails**

Run: `cd services/transaction-service && npm test -- consumer`
Expected: FAIL — `Cannot find module '../src/messaging/consumer'`.

- [ ] **Step 10: Implement the consumer**

`src/messaging/consumer.js`:

```js
'use strict';

const amqp = require('amqplib');
const config = require('../config');
const logger = require('../utils/logger');
const { handleMessage } = require('./handle-message');

/** Must match payment-service's publisher exactly. */
const EXCHANGE = 'ecommerce.payments';
const ROUTING_KEY = 'payment.completed';
/** Durable work queue at the end of which this worker sits. */
const QUEUE = 'transaction.history';
/** Terminal home for messages that can never succeed. */
const DLQ = 'transaction.history.dlq';

let connection = null;
let channel = null;

/**
 * Declare the exchange, the dead-letter queue, and the work queue, then bind
 * and start consuming. Idempotent on the broker: asserting existing topology
 * is a no-op.
 * @param {object} ch An open amqplib channel.
 */
async function assertTopology(ch) {
  await ch.assertExchange(EXCHANGE, 'topic', { durable: true });

  // The DLQ must exist before the main queue can name it as a target.
  // Routing key on the default exchange is the queue name.
  await ch.assertQueue(DLQ, { durable: true });
  await ch.assertQueue(QUEUE, {
    durable: true,
    deadLetterExchange: '',
    deadLetterRoutingKey: DLQ,
  });

  await ch.bindQueue(QUEUE, EXCHANGE, ROUTING_KEY);
  await ch.prefetch(1);
}

/**
 * Decide what to do with one delivery.
 *
 * - persisted        -> ack
 * - malformed        -> nack without requeue, so it dead-letters instead of
 *                       spinning forever
 * - write-failed     -> nack with requeue, so a transient DB problem retries
 * - handler threw    -> nack without requeue; an unexpected throw is treated
 *                       as unrecoverable rather than risking a hot loop
 *
 * @param {object} message An amqplib message, or null if cancelled.
 */
async function dispatch(message) {
  if (!message) {
    logger.warn('Consumer cancelled by the broker');
    return;
  }

  try {
    const result = await handleMessage(message.content);

    if (result.persisted) {
      channel.ack(message);
      return;
    }

    const requeue = result.reason === 'write-failed';
    logger.warn('Message not persisted', { reason: result.reason, requeue });
    channel.nack(message, false, requeue);
  } catch (err) {
    logger.error('Handler threw, dead-lettering message', { error: err.message });
    channel.nack(message, false, false);
  }
}

/**
 * Connect to RabbitMQ and begin consuming, retrying with linear backoff so
 * container start order does not matter.
 * @param {{ retries?: number, delayMs?: number }} [opts]
 * @returns {Promise<void>}
 */
async function startConsumer(opts = {}) {
  const retries = opts.retries ?? config.rabbitRetries;
  const delayMs = opts.delayMs ?? config.rabbitRetryDelayMs;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      connection = await amqp.connect(config.rabbitUrl);
      connection.on('error', (err) => {
        logger.error('RabbitMQ connection error', { error: err.message });
      });

      channel = await connection.createChannel();
      await assertTopology(channel);
      await channel.consume(QUEUE, dispatch);

      logger.info('Consumer ready', { queue: QUEUE, dlq: DLQ });
      return;
    } catch (err) {
      logger.warn('RabbitMQ connection failed', {
        attempt,
        retries,
        error: err.message,
      });
      connection = null;
      channel = null;
      if (attempt === retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/** Close the channel and connection. Safe to call when never started. */
async function closeConsumer() {
  try {
    if (channel) await channel.close();
    if (connection) await connection.close();
  } catch (err) {
    logger.warn('Error closing consumer', { error: err.message });
  } finally {
    channel = null;
    connection = null;
  }
}

module.exports = {
  startConsumer,
  closeConsumer,
  EXCHANGE,
  ROUTING_KEY,
  QUEUE,
  DLQ,
};
```

- [ ] **Step 11: Run the consumer tests to verify they pass**

Run: `cd services/transaction-service && npm test -- consumer`
Expected: PASS — eleven tests green.

- [ ] **Step 12: Write the failing read-endpoint tests**

`tests/transaction.controller.test.js`:

```js
'use strict';

jest.mock('../src/models/transaction.model');

const request = require('supertest');
const Transaction = require('../src/models/transaction.model');
const app = require('../src/app');

/** Build a stub document with the public serialiser attached. */
function stubTransaction(overrides = {}) {
  const doc = {
    orderId: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    customerId: '664c1f0a1a2b3c4d5e6f7081',
    productId: '664c1f0a1a2b3c4d5e6f7082',
    amount: 45000,
    paymentReference: 'pay_9f8e7d6c',
    status: 'success',
    occurredAt: new Date('2026-07-29T10:00:00.000Z'),
    ...overrides,
  };
  doc.toPublicJSON = () => ({
    orderId: doc.orderId,
    customerId: doc.customerId,
    productId: doc.productId,
    amount: doc.amount,
    paymentReference: doc.paymentReference,
    status: doc.status,
    occurredAt: doc.occurredAt,
  });
  return doc;
}

describe('GET /health', () => {
  it('reports the service name', async () => {
    const res = await request(app).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      message: 'ok',
      data: { service: 'transaction-service' },
    });
  });
});

describe('GET /transactions', () => {
  it('lists transaction history newest first', async () => {
    const sort = jest.fn().mockResolvedValue([stubTransaction()]);
    Transaction.find.mockReturnValue({ sort });

    const res = await request(app).get('/transactions');

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Transactions retrieved');
    expect(res.body.data).toHaveLength(1);
    expect(sort).toHaveBeenCalledWith({ occurredAt: -1 });
  });

  it('returns 500 without leaking internals when the query throws', async () => {
    Transaction.find.mockReturnValue({
      sort: jest.fn().mockRejectedValue(new Error('connection lost')),
    });

    const res = await request(app).get('/transactions');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({ message: 'Internal server error' });
  });
});

describe('GET /transactions/:orderId', () => {
  it('returns the transaction for an order', async () => {
    const doc = stubTransaction();
    Transaction.findOne.mockResolvedValue(doc);

    const res = await request(app).get(`/transactions/${doc.orderId}`);

    expect(res.status).toBe(200);
    expect(res.body.data.paymentReference).toBe('pay_9f8e7d6c');
    expect(Transaction.findOne).toHaveBeenCalledWith({ orderId: doc.orderId });
  });

  it('returns 404 when no transaction exists for the order', async () => {
    Transaction.findOne.mockResolvedValue(null);

    const res = await request(app).get('/transactions/unknown');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ message: 'Transaction not found' });
  });
});
```

- [ ] **Step 13: Run it to verify it fails**

Run: `cd services/transaction-service && npm test -- transaction.controller`
Expected: FAIL — `Cannot find module '../src/app'`.

- [ ] **Step 14: Implement the read endpoints and app**

`src/controllers/transaction.controller.js`:

```js
'use strict';

const Transaction = require('../models/transaction.model');
const AppError = require('../utils/app-error');

/**
 * GET /transactions
 * Read-only view of the history the worker has written. Exists so the queue
 * can be verified end to end without opening a Mongo shell.
 */
async function listTransactions(req, res, next) {
  try {
    const transactions = await Transaction.find({}).sort({ occurredAt: -1 });

    res.status(200).json({
      message: 'Transactions retrieved',
      data: transactions.map((transaction) => transaction.toPublicJSON()),
    });
  } catch (err) {
    next(err);
  }
}

/** GET /transactions/:orderId — the transaction recorded for one order. */
async function getTransaction(req, res, next) {
  try {
    const transaction = await Transaction.findOne({ orderId: req.params.orderId });
    if (!transaction) {
      throw new AppError('Transaction not found', 404);
    }

    res.status(200).json({
      message: 'Transaction retrieved',
      data: transaction.toPublicJSON(),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { listTransactions, getTransaction };
```

`src/routes/transaction.routes.js`:

```js
'use strict';

const express = require('express');
const controller = require('../controllers/transaction.controller');

const router = express.Router();

router.get('/', controller.listTransactions);
router.get('/:orderId', controller.getTransaction);

module.exports = router;
```

`src/app.js`:

```js
'use strict';

const express = require('express');
const config = require('./config');
const transactionRoutes = require('./routes/transaction.routes');
const errorMiddleware = require('./middleware/error.middleware');
const notFoundMiddleware = require('./middleware/not-found.middleware');

const app = express();

app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ message: 'ok', data: { service: config.serviceName } });
});

app.use('/transactions', transactionRoutes);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

module.exports = app;
```

- [ ] **Step 15: Run the full suite to verify it passes**

Run: `cd services/transaction-service && npm test`
Expected: PASS — all handler, consumer, and controller tests green.

- [ ] **Step 16: Create `src/server.js`**

```js
'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { connectWithRetry } = require('./utils/db');
const { startConsumer, closeConsumer } = require('./messaging/consumer');

/** Connect the database, start consuming, then start listening. */
async function start() {
  try {
    await connectWithRetry(config.mongoUri);
    await startConsumer();

    app.listen(config.port, () => {
      logger.info('Service listening', { port: config.port });
    });
  } catch (err) {
    logger.error('Startup failed', { error: err.message });
    process.exit(1);
  }
}

process.on('SIGTERM', async () => {
  logger.info('SIGTERM received, closing consumer');
  await closeConsumer();
  process.exit(0);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection', { error: String(reason) });
  process.exit(1);
});

process.on('uncaughtException', (err) => {
  logger.error('Uncaught exception', { error: err.message });
  process.exit(1);
});

start();
```

- [ ] **Step 17: Create the `Dockerfile` and `.dockerignore`**

```dockerfile
FROM node:20-alpine

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm install --omit=dev

COPY src ./src

EXPOSE 3005

CMD ["node", "src/server.js"]
```

`.dockerignore`:

```
node_modules
npm-debug.log
tests
coverage
.env
```

- [ ] **Step 18: Commit**

```bash
git add services/transaction-service
git commit -m "feat(transaction): add queue worker persisting transaction history"
```

---

## Task 6: Docker Compose and repository wiring

**Files:**
- Create: `docker-compose.yml`
- Create: `.env.example`
- Create: `.gitignore`
- Create: `package.json` (root — test aggregation only)

**Interfaces:**
- Consumes: the five services from Tasks 1–5, each with a `Dockerfile` and the env vars named in its `src/config/index.js`.
- Produces: a running stack. Service DNS names inside the compose network are `mongo`, `rabbitmq`, `customer-service`, `product-service`, `order-service`, `payment-service`, `transaction-service`.

- [ ] **Step 1: Create `.gitignore`**

```
node_modules/
coverage/
.env
npm-debug.log*
.DS_Store
```

- [ ] **Step 2: Create `.env.example`**

```env
# Ports exposed on the host
CUSTOMER_SERVICE_PORT=3001
PRODUCT_SERVICE_PORT=3002
ORDER_SERVICE_PORT=3003
PAYMENT_SERVICE_PORT=3004
TRANSACTION_SERVICE_PORT=3005

# MongoDB — one container, one database per service
MONGO_PORT=27017

# RabbitMQ
RABBITMQ_PORT=5672
RABBITMQ_MANAGEMENT_PORT=15672
RABBITMQ_DEFAULT_USER=guest
RABBITMQ_DEFAULT_PASS=guest

# Seed the customer and products on first boot. Set to false to skip.
SEED_ON_START=true

# order-service outbound timeouts (milliseconds)
LOOKUP_TIMEOUT_MS=5000
PAYMENT_TIMEOUT_MS=2000
```

- [ ] **Step 3: Create `docker-compose.yml`**

```yaml
services:
  mongo:
    image: mongo:7
    container_name: ecommerce-mongo
    restart: unless-stopped
    ports:
      - "${MONGO_PORT:-27017}:27017"
    volumes:
      - mongo-data:/data/db
    healthcheck:
      test: ["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand('ping')"]
      interval: 10s
      timeout: 5s
      retries: 10
      start_period: 20s

  rabbitmq:
    image: rabbitmq:3.13-management
    container_name: ecommerce-rabbitmq
    restart: unless-stopped
    environment:
      RABBITMQ_DEFAULT_USER: ${RABBITMQ_DEFAULT_USER:-guest}
      RABBITMQ_DEFAULT_PASS: ${RABBITMQ_DEFAULT_PASS:-guest}
    ports:
      - "${RABBITMQ_PORT:-5672}:5672"
      - "${RABBITMQ_MANAGEMENT_PORT:-15672}:15672"
    volumes:
      - rabbitmq-data:/var/lib/rabbitmq
    healthcheck:
      test: ["CMD", "rabbitmq-diagnostics", "-q", "check_running"]
      interval: 10s
      timeout: 10s
      retries: 10
      start_period: 30s

  customer-service:
    build: ./services/customer-service
    container_name: ecommerce-customer-service
    restart: unless-stopped
    environment:
      SERVICE_NAME: customer-service
      PORT: 3001
      MONGO_URI: mongodb://mongo:27017/customers_db
      SEED_ON_START: ${SEED_ON_START:-true}
    ports:
      - "${CUSTOMER_SERVICE_PORT:-3001}:3001"
    depends_on:
      mongo:
        condition: service_healthy

  product-service:
    build: ./services/product-service
    container_name: ecommerce-product-service
    restart: unless-stopped
    environment:
      SERVICE_NAME: product-service
      PORT: 3002
      MONGO_URI: mongodb://mongo:27017/products_db
      SEED_ON_START: ${SEED_ON_START:-true}
    ports:
      - "${PRODUCT_SERVICE_PORT:-3002}:3002"
    depends_on:
      mongo:
        condition: service_healthy

  payment-service:
    build: ./services/payment-service
    container_name: ecommerce-payment-service
    restart: unless-stopped
    environment:
      SERVICE_NAME: payment-service
      PORT: 3004
      RABBITMQ_URL: amqp://${RABBITMQ_DEFAULT_USER:-guest}:${RABBITMQ_DEFAULT_PASS:-guest}@rabbitmq:5672
    ports:
      - "${PAYMENT_SERVICE_PORT:-3004}:3004"
    depends_on:
      rabbitmq:
        condition: service_healthy

  order-service:
    build: ./services/order-service
    container_name: ecommerce-order-service
    restart: unless-stopped
    environment:
      SERVICE_NAME: order-service
      PORT: 3003
      MONGO_URI: mongodb://mongo:27017/orders_db
      CUSTOMER_SERVICE_URL: http://customer-service:3001
      PRODUCT_SERVICE_URL: http://product-service:3002
      PAYMENT_SERVICE_URL: http://payment-service:3004
      LOOKUP_TIMEOUT_MS: ${LOOKUP_TIMEOUT_MS:-5000}
      PAYMENT_TIMEOUT_MS: ${PAYMENT_TIMEOUT_MS:-2000}
    ports:
      - "${ORDER_SERVICE_PORT:-3003}:3003"
    depends_on:
      mongo:
        condition: service_healthy
      customer-service:
        condition: service_started
      product-service:
        condition: service_started
      payment-service:
        condition: service_started

  transaction-service:
    build: ./services/transaction-service
    container_name: ecommerce-transaction-service
    restart: unless-stopped
    environment:
      SERVICE_NAME: transaction-service
      PORT: 3005
      MONGO_URI: mongodb://mongo:27017/transactions_db
      RABBITMQ_URL: amqp://${RABBITMQ_DEFAULT_USER:-guest}:${RABBITMQ_DEFAULT_PASS:-guest}@rabbitmq:5672
    ports:
      - "${TRANSACTION_SERVICE_PORT:-3005}:3005"
    depends_on:
      mongo:
        condition: service_healthy
      rabbitmq:
        condition: service_healthy

volumes:
  mongo-data:
  rabbitmq-data:
```

- [ ] **Step 4: Create the root `package.json`**

```json
{
  "name": "ecommerce-microservices",
  "version": "1.0.0",
  "private": true,
  "description": "Customer, product, order, payment, and transaction microservices.",
  "scripts": {
    "install:all": "npm --prefix services/customer-service install && npm --prefix services/product-service install && npm --prefix services/order-service install && npm --prefix services/payment-service install && npm --prefix services/transaction-service install",
    "test": "npm --prefix services/customer-service test && npm --prefix services/product-service test && npm --prefix services/order-service test && npm --prefix services/payment-service test && npm --prefix services/transaction-service test",
    "up": "docker compose up --build",
    "down": "docker compose down -v"
  }
}
```

- [ ] **Step 5: Verify the whole test suite passes from the root**

Run: `npm run install:all && npm test`
Expected: PASS — every service's suite green, with no MongoDB or RabbitMQ running.

- [ ] **Step 6: Bring the stack up and verify it boots**

Run: `docker compose up --build -d`
Then: `docker compose ps`
Expected: all seven containers `running`; `mongo` and `rabbitmq` show `(healthy)`.

- [ ] **Step 7: Verify the end-to-end flow by hand**

```bash
# 1. Grab a seeded customer id and product id.
curl -s http://localhost:3001/customers
curl -s http://localhost:3002/products

# 2. Place an order, substituting the ids from step 1.
curl -s -X POST http://localhost:3003/orders \
  -H 'Content-Type: application/json' \
  -d '{"customerId":"<CUSTOMER_ID>","productId":"<PRODUCT_ID>"}'

# 3. Confirm the transaction reached the worker through RabbitMQ.
curl -s http://localhost:3005/transactions
```

Expected: step 2 returns `201` with `{ message: "Order created", data: { customerId, orderId, productId, orderStatus: "pending" } }`. Step 3 lists a transaction whose `orderId` matches, carrying the `paymentReference` and `amount`.

- [ ] **Step 8: Verify the failure paths by hand**

```bash
# Unknown customer -> 404
curl -s -o /dev/null -w '%{http_code}\n' -X POST http://localhost:3003/orders \
  -H 'Content-Type: application/json' \
  -d '{"customerId":"664c1f0a1a2b3c4d5e6f7099","productId":"<PRODUCT_ID>"}'

# Wrong amount -> 422
curl -s -X POST http://localhost:3003/orders \
  -H 'Content-Type: application/json' \
  -d '{"customerId":"<CUSTOMER_ID>","productId":"<PRODUCT_ID>","amount":1}'

# Payment down -> order still created as pending
docker compose stop payment-service
curl -s -X POST http://localhost:3003/orders \
  -H 'Content-Type: application/json' \
  -d '{"customerId":"<CUSTOMER_ID>","productId":"<PRODUCT_ID>"}'
docker compose start payment-service
```

Expected: `404`, then a `422` naming the correct price, then a `201` with `orderStatus: "pending"` and no transaction recorded for that order.

- [ ] **Step 9: Commit**

```bash
git add docker-compose.yml .env.example .gitignore package.json
git commit -m "chore: wire all five services with Docker Compose"
```

---

## Task 7: README

**Files:**
- Create: `README.md`

**Interfaces:**
- Consumes: everything from Tasks 1–6. Every endpoint, port, env var, and command documented here must match what those tasks actually built.
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Write `README.md`**

The document must contain these sections, in this order, with content matching the implementation exactly:

1. **Title and one-paragraph summary** — four business services plus a queue worker, REST for the order path, RabbitMQ for transaction history.
2. **Architecture** — the ASCII diagram below, plus the service/port/database table from this plan's Global Constraints.

```
                  ┌──────────────────┐
   POST /orders   │                  │   GET /customers/:id
   ──────────────▶│  order-service   │──────────────────────▶ customer-service
                  │      :3003       │                              :3001
   201 { pending }│                  │   GET /products/:id
   ◀──────────────│                  │──────────────────────▶ product-service
                  └────────┬─────────┘                              :3002
                           │
                           │ POST /payments
                           ▼
                  ┌──────────────────┐
                  │ payment-service  │
                  │      :3004       │
                  └────────┬─────────┘
                           │ publish payment.completed
                           ▼
                  ┌──────────────────────────────┐
                  │ RabbitMQ                     │
                  │ exchange: ecommerce.payments │
                  │ queue:    transaction.history│
                  └────────┬─────────────────────┘
                           │ consume (manual ack, prefetch 1)
                           ▼
                  ┌──────────────────┐
                  │transaction-service│
                  │      :3005       │──▶ transactions_db
                  └──────────────────┘
```

3. **Prerequisites** — Docker and Docker Compose; Node.js 20 only if running tests outside Docker.
4. **Running the stack** — `cp .env.example .env` then `docker compose up --build`. Note that MongoDB and RabbitMQ are health-gated, so the first boot takes ~30s.
5. **Request flow** — the numbered six-step walkthrough from the design spec, including that the order is saved before the payment call because payment needs the `orderId`, and that a payment failure never fails the order.
6. **API reference** — every endpoint from Tasks 1–5 with method, path, request body, and an example success and error response. Note the universal `{ message, data }` envelope.
7. **Seeded data** — the two customers and five products by name, and how to list them.
8. **Trying it out** — the curl sequence from Task 6 Step 7.
9. **Observing the queue** — RabbitMQ management UI at `http://localhost:15672` (guest/guest); which queue to watch (`transaction.history`) and what the dead-letter queue (`transaction.history.dlq`) means when it has depth.
10. **Testing** — `npm run install:all && npm test` from the root, or `npm test` inside any service. State plainly that these are unit tests with `axios`, the Mongoose models, and the AMQP channel mocked, so no MongoDB or RabbitMQ is required.
11. **Design notes** — three short subsections:
    - *Why order-service sends `productId` to payment-service*: the brief's field list omits it, but payment-service must publish `productId` to the queue and has no other source for it.
    - *Why `orderStatus` is always `pending`*: the brief specifies `pending` in both the stored order and the response, and no payment-confirmation path is in scope.
    - *Why payment-service has no database*: it is a demonstration stub whose only durable output is the queue message.
12. **Not implemented** — the "Out of Scope" list from the design spec.

- [ ] **Step 2: Verify every command in the README actually works**

Run each command block in the README against the running stack. Correct any that do not behave as documented.

Expected: every documented command succeeds and every documented response shape matches reality.

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: document architecture, API, and end-to-end flow"
```

---

## Self-Review Notes

**Spec coverage check:**

| Spec requirement | Task |
|---|---|
| Customer service + seeded customer | 1 |
| Product service + seeded products | 2 |
| Order service, REST entry point | 4 |
| Payment service (stub) | 3 |
| Order → payment over REST | 4 (payment.client) |
| Order validates customer + product over REST | 4 (customer.client, product.client) |
| Order persisted with 5 fields, status `pending` | 4 (Step 3 model, Step 10 controller) |
| Response carries customerId, orderId, productId, orderStatus | 4 (`toOrderConfirmation`) |
| Payment publishes to RabbitMQ | 3 (publisher) |
| Worker persists queued data to transaction history | 5 (handle-message, consumer) |
| One DB per service | 6 (compose `MONGO_URI` per service) |
| Explicit try/catch in handlers and outbound calls | 1–5 (every controller and client) |
| Unit tests, no DB or broker needed | 1–5 |
| Docker + Docker Compose | 6 |
| Documentation | 1–5 (JSDoc), 7 (README) |

No gaps.

**Type consistency check:** `toPublicJSON()` is used on customer, product, order, and transaction documents. `toOrderConfirmation()` is order-only. `fetchCustomer`/`fetchProduct` throw `AppError`; `requestPayment` returns `null` instead. `handleMessage` returns `{ persisted, reason? }` with `reason` in `'malformed' | 'write-failed'` — matched by `consumer.js` `dispatch` and by both test files. `EXCHANGE` and `ROUTING_KEY` string values are identical in Task 3 and Task 5.

**Known duplication:** `logger.js`, `app-error.js`, `db.js`, and the two middleware files exist in each service. This is deliberate — see the boundary notes under File Structure.
