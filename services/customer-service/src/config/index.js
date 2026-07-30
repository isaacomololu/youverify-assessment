'use strict';

module.exports = {
  serviceName: 'customer-service',
  port: Number(process.env.PORT) || 3001,
  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/customers_db',
  seedOnStart: process.env.SEED_ON_START !== 'false',
};
