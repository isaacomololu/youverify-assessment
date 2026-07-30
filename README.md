# E-Commerce Microservices

## Run

```bash
cp .env.example .env
docker compose up --build
```

Services:

| Service | Port |
|---|---|
| customer-service | 3001 |
| product-service | 3002 |
| order-service | 3003 |
| payment-service | 3004 |

Stop:

```bash
docker compose down -v
```

## Test

```bash
npm run install:all
npm test
```

Or in one service:

```bash
cd services/customer-service
npm test
```
