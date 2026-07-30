'use strict';

const app = require('./app');
const config = require('./config');
const logger = require('./utils/logger');
const { connectWithRetry } = require('./utils/db');
const { initPublisher, closePublisher } = require('./messaging/publisher');
const { startConsumer, closeConsumer } = require('./messaging/consumer');

/**
 * The database connection, publisher, and transaction-history worker's
 * consumer all run inside this one process.
 */
async function start() {
  try {
    await connectWithRetry(config.mongoUri);
    await initPublisher();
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
  logger.info('SIGTERM received, closing publisher and consumer');
  await Promise.all([closePublisher(), closeConsumer()]);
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
