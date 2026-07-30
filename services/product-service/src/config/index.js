'use strict';

module.exports = {
  serviceName: 'product-service',
  port: Number(process.env.PORT) || 3002,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/products_db',
  seedOnStart: process.env.SEED_ON_START !== 'false',
};
