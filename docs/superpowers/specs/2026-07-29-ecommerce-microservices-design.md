# E-Commerce Microservices — Design

**Date:** 2026-07-29
**Status:** Approved

## Goal

Migrate an API-driven e-commerce backend to microservices. Four services — customer,
product, order, payment — must communicate seamlessly: synchronously over REST for the
order path, asynchronously over RabbitMQ for transaction history.

## Constraints

- Node.js / Express.js
- MongoDB as the datastore
- RabbitMQ for asynchronous service-to-service communication
- Docker and Docker Compose for local builds
- A customer and a set of products must be seeded
- A customer orders exactly one product per order
- The payment service is a demonstration stub — no real payment processing
- Code must be documented and tested

## Architecture

Five services in a single repository. Each service is self-contained: its own
`package.json`, its own `Dockerfile`, its own database. Services never read each other's
collections; all cross-service reads go over REST.

| Service | Port | Database | Role |
|---|---|---|---|
| customer-service | 3001 | `customers_db` | Customer CRUD; seeds the customer |
| product-service | 3002 | `products_db` | Product CRUD; seeds products |
| order-service | 3003 | `orders_db` | Public entry point; orchestrates the order |
| payment-service | 3004 | none (stateless) | Stub payment; publishes to RabbitMQ |
| transaction-service | 3005 | `transactions_db` | Queue worker; writes transaction history |

Supporting containers: one `mongo` (hosting the four logical databases) and one
`rabbitmq` (with the management plugin).

### Why payment-service is stateless

The brief specifies a demonstration-only payment service. Its sole durable output is the
message it publishes to the queue, which transaction-service persists. Giving it a
database would add a store nothing reads.

### Why the worker is its own service

The brief calls for "a worker at the end of the queue." Housing publisher and consumer in
one process would defeat the purpose of the queue. transaction-service owns
`transactions_db` and knows nothing about payment-service beyond the message contract.

## Request Flow

`POST /orders` with body `{ customerId, productId, amount? }`

1. order-service `GET` customer-service `/customers/:customerId`.
   Not found → **404**.
2. order-service `GET` product-service `/products/:productId`.
   Not found → **404**. `stock === 0` → **409**.
3. Resolve the amount. `amount` is optional; when omitted it is derived from
   `product.price`. When supplied it must equal `product.price`, otherwise **422**.
4. Persist the order as
   `{ customerId, productId, orderId, amount, orderStatus: "pending" }`.
   The order is saved *before* the payment call because payment requires the `orderId`.
5. order-service `POST` payment-service `/payments` with a 2s timeout.
   - Success → store the returned `paymentReference` on the order.
   - Failure or timeout → log the error and continue. The order remains `pending` and the
     customer still receives **201**. Payment is not on the critical path.
6. Respond **201** with
   `{ message, data: { customerId, orderId, productId, orderStatus } }`.

### Resolved contradiction in the brief

The brief states that order-service sends `(customerId, orderId, amount)` to
payment-service, but that payment-service publishes `(customerId, orderId, productId,
amount)`. Payment cannot publish a `productId` it was never given.

**Resolution:** order-service also sends `productId` in the payment request. The
alternative — payment-service calling back into order-service to fetch the order — adds a
service dependency and a network hop for data the caller already holds.

### Response envelope

Every endpoint on every service responds with `{ message, data }`. Errors respond with
`{ message, errors? }` and the appropriate status code, emitted by a single error-handling
middleware per service.

## Messaging

- **Exchange:** `ecommerce.payments`, type `topic`, durable.
- **Routing key:** `payment.completed`.
- **Queue:** `transaction.history`, durable, bound to the exchange on that routing key.
- **Dead-letter:** `transaction.history.dlq` via `x-dead-letter-exchange`.

payment-service publishes persistent messages with publisher confirms, so a publish is
only reported successful once the broker has accepted it.

transaction-service consumes with `prefetch = 1` and manual acknowledgement. A valid
message is persisted then `ack`ed. A malformed message is `nack`ed with `requeue = false`,
routing it to the dead-letter queue so a single bad message cannot spin forever.

**Message payload:** `{ customerId, orderId, productId, amount, paymentReference,
status, occurredAt }`.

Both services retry their broker and database connections with backoff, so container boot
order does not matter.

## Data Models

- **Customer** — `name`, `email` (unique), `phone`, timestamps.
- **Product** — `name`, `description`, `price`, `stock`, timestamps.
- **Order** — `customerId`, `productId`, `orderId` (unique), `amount`, `orderStatus`
  (`pending` | `paid` | `failed`), `paymentReference` (nullable), timestamps.
  Within this scope `orderStatus` is only ever written as `pending`: the brief specifies
  that the persisted order and the response both carry `pending`, and no confirmation
  path exists to advance it. `paid` and `failed` are reserved in the enum for that future
  transition. A successful payment records `paymentReference` and leaves the status alone.
- **Transaction** — `customerId`, `orderId` (unique), `productId`, `amount`,
  `paymentReference`, `status`, `occurredAt`, timestamps.

`orderId` is a generated UUID, distinct from Mongo's `_id`, so it can cross service
boundaries without leaking storage details.

## Seeding

Each of customer-service and product-service seeds on startup using idempotent upserts —
customers keyed on `email`, products keyed on `name`. Two customers and five products.
Re-running `docker-compose up` will not create duplicates.

## Error Handling

- **Every request handler wraps its body in `try`/`catch`.** The `catch` passes the error
  to `next(err)` so the error middleware renders it, rather than letting a rejected
  promise escape and hang the request. This is explicit in each controller — no implicit
  `asyncHandler` wrapper hiding the control flow.
- **Every outbound call is individually wrapped in `try`/`catch`** — the customer lookup,
  the product lookup, the payment POST, the AMQP publish, and the worker's persist. Each
  `catch` decides locally whether the failure is fatal to the request (customer and
  product lookups) or absorbed and logged (payment, publish).
- A shared-shape error middleware per service converts thrown `AppError`s into
  `{ message }` plus status, and anything unrecognised into a 500 with a generic message.
- Request bodies are validated at the route boundary; validation failures return 422.
- Outbound REST calls use explicit timeouts. A customer or product lookup failure fails
  the order; a payment failure does not.
- Unhandled promise rejections and uncaught exceptions are logged and exit non-zero so
  Docker restarts the container.

## Testing

Unit tests only, per the agreed scope. Jest per service. `axios`, the mongoose models,
and the amqplib channel are mocked at the boundary — no database or broker required, so
`npm test` runs without Docker.

Cases covered:

- Order happy path returns 201 with the four required response fields.
- Unknown customer → 404.
- Unknown product → 404.
- Product out of stock → 409.
- Supplied `amount` disagreeing with `product.price` → 422.
- payment-service unreachable → order still persists as `pending`, response still 201.
- payment-service publishes a well-formed message to the exchange.
- Worker persists a valid message and acknowledges it.
- Worker dead-letters a malformed message without requeueing.
- Customer and product seeders are idempotent across repeated runs.

## Docker

`docker-compose up --build` starts everything. `mongo` and `rabbitmq` declare
healthchecks; the five application services declare
`depends_on: { condition: service_healthy }`. The RabbitMQ management UI is exposed on
15672 so queue activity can be observed directly.

Configuration is by environment variable, with a committed `.env.example` documenting
every key.

## Documentation

A root `README.md` covering: architecture diagram, how to run, the full request flow, an
endpoint reference for all five services, seeded data, how to observe the queue, and how
to run the tests.

## Out of Scope

- Authentication and authorisation
- Real payment processing
- Multi-product orders, carts, quantities
- Stock decrement on order (the brief does not call for it)
- Advancing `orderStatus` past `pending` (no confirmation path is specified)
- An API gateway or service discovery
- Integration and end-to-end tests
