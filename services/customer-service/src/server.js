'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { connectWithRetry } = require('./utils/db');
const { seedCustomers } = require('./seed/customer.seed');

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
