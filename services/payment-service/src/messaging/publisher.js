'use strict';

const amqp = require('amqplib');
const config = require('../config');
const logger = require('../utils/logger');

const EXCHANGE = 'ecommerce.payments';
const ROUTING_KEY = 'payment.completed';

let connection = null;
let channel = null;
/**
 * True while a graceful shutdown (closePublisher) is in progress. Guards the
 * connection's `error`/`close` handlers below: closing the connection
 * ourselves also fires `close`, and that must not be mistaken for an
 * unexpected broker failure.
 */
let shuttingDown = false;

/**
 * Stop using a connection/channel pair once it is known to be dead, so the
 * next publish fails fast via the "not initialised" guard instead of
 * hanging against a channel that will never ack again. Intentionally does
 * not attempt to reconnect — a demo payment stub fails fast, it does not
 * self-heal.
 */
function forgetConnection() {
  channel = null;
  connection = null;
}

/**
 * Connect to RabbitMQ and assert the exchange, retrying with linear backoff
 * so container start order does not matter.
 * Uses a confirm channel so a publish is only reported successful once the
 * broker has accepted it.
 * @param {{ retries?: number, delayMs?: number }} [opts]
 * @returns {Promise<void>}
 */
async function initPublisher(opts = {}) {
  // A fresh init starts a fresh lifecycle: any earlier graceful shutdown no
  // longer applies.
  shuttingDown = false;

  const retries = opts.retries ?? config.rabbitRetries;
  const delayMs = opts.delayMs ?? config.rabbitRetryDelayMs;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      connection = await amqp.connect(config.rabbitUrl);
      connection.on('error', (err) => {
        logger.error('RabbitMQ connection error', { error: err.message });
        forgetConnection();
        // No reconnection logic exists, so a dead connection left running
        // means silent, permanent failure: 201s with nothing published.
        // Exit and let Docker's restart policy bring up a clean process.
        if (!shuttingDown) process.exit(1);
      });
      connection.on('close', () => {
        logger.warn('RabbitMQ connection closed');
        forgetConnection();
        if (!shuttingDown) process.exit(1);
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

      // amqp.connect() may have succeeded even though a later step (channel
      // creation, exchange assertion) failed. Close that connection before
      // discarding the reference, or it leaks — wrapped in its own
      // try/catch so a failure to close never masks the original error.
      if (connection) {
        try {
          await connection.close();
        } catch (closeErr) {
          logger.warn('Error closing connection after failed init', {
            error: closeErr.message,
          });
        }
      }
      forgetConnection();

      if (attempt === retries) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

/**
 * Never throws: a publish failure must not fail the caller's HTTP request.
 * Resolves within `config.publishTimeoutMs` even if the broker never acks
 * or nacks the message, so a hung confirm never hangs the HTTP response
 * that is waiting on this promise.
 * @param {{ customerId: string, orderId: string, productId: string,
 *           amount: number, paymentReference: string, status: string,
 *           occurredAt: string }} payload
 * @returns {Promise<boolean>} true when the broker confirmed the message.
 */
async function publishPaymentCompleted(payload) {
  const orderId = payload && payload.orderId;

  if (!channel) {
    logger.error('Publish skipped — publisher not initialised', { orderId });
    return false;
  }

  const timeoutMs = config.publishTimeoutMs;

  return new Promise((resolve) => {
    // The broker callback and the timeout race each other; only the first
    // to arrive may settle the promise, and it must clear the other so a
    // late timer does not fire a misleading log after the real outcome is
    // already known.
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      logger.error('Publish timed out waiting for broker confirmation', {
        orderId,
        timeoutMs,
      });
      resolve(false);
    }, timeoutMs);

    try {
      channel.publish(
        EXCHANGE,
        ROUTING_KEY,
        Buffer.from(JSON.stringify(payload)),
        { persistent: true, contentType: 'application/json' },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);

          if (err) {
            logger.error('Broker nacked message', { orderId, error: err.message });
            resolve(false);
            return;
          }
          logger.info('Published payment.completed', { orderId });
          resolve(true);
        }
      );
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      logger.error('Publish threw', { orderId, error: err.message });
      resolve(false);
    }
  });
}

/**
 * Safe to call when never initialised. The two closes are independent: a
 * failure closing the channel must not skip closing the connection, or the
 * connection leaks on shutdown.
 */
async function closePublisher() {
  // Set before touching the connection: closing it below fires the 'close'
  // event, and that must not trip the fail-fast exit above.
  shuttingDown = true;

  if (channel) {
    try {
      await channel.close();
    } catch (err) {
      logger.warn('Error closing channel', { error: err.message });
    }
  }

  if (connection) {
    try {
      await connection.close();
    } catch (err) {
      logger.warn('Error closing connection', { error: err.message });
    }
  }

  forgetConnection();
}

module.exports = {
  initPublisher,
  publishPaymentCompleted,
  closePublisher,
  EXCHANGE,
  ROUTING_KEY,
};
