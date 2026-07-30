'use strict';

const amqp = require('amqplib');
const config = require('../config');
const logger = require('../utils/logger');
const { handleMessage } = require('./handle-message');

/** Must match this same service's publisher exactly — both use one exchange. */
const EXCHANGE = 'ecommerce.payments';
const ROUTING_KEY = 'payment.completed';
const QUEUE = 'transaction.history';
const DLQ = 'transaction.history.dlq';

let connection = null;
let channel = null;
/**
 * True while a graceful shutdown (closeConsumer) is in progress. Guards the
 * connection's `error`/`close` handlers below: closing the connection
 * ourselves also fires `close`, and that must not be mistaken for an
 * unexpected broker failure.
 */
let shuttingDown = false;

/**
 * Stop using a connection/channel pair once it is known to be dead, so the
 * next attempt fails fast via the null checks instead of touching a
 * connection/channel that will never respond again.
 */
function forgetConnection() {
  channel = null;
  connection = null;
}

/**
 * Idempotent on the broker: asserting existing topology is a no-op.
 *
 * Runs on its own connection/channel, separate from this service's
 * publisher (`messaging/publisher.js`) — a publish-confirm channel and a
 * manual-ack consume channel have different lifecycles and failure modes,
 * and keeping them independent means a problem on one side (e.g. the
 * consumer exiting on a dead connection) can't take the other down with it.
 *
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
 * - persisted        -> ack
 * - malformed        -> nack without requeue, so it dead-letters instead of
 *                       spinning forever
 * - write-failed     -> nack with requeue, so a transient DB problem retries
 * - handler threw    -> nack without requeue; an unexpected throw is treated
 *                       as unrecoverable rather than risking a hot loop
 *
 * Acks/nacks against the module-level `channel`, not a channel captured
 * per-delivery. That is only safe because there is no reconnection path:
 * `channel` is set once by `startConsumer` and only ever nulled by
 * `forgetConnection`, so it can never point at a stale channel while
 * deliveries for the current channel are still arriving. If reconnection is
 * ever added, this must capture the delivering channel instead of reading
 * the module-level one, or a delivery from a since-replaced connection
 * could be acked/nacked on the wrong channel.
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
  // A fresh start begins a fresh lifecycle: any earlier graceful shutdown no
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
        // means the worker silently stops consuming forever. Exit and let
        // Docker's restart policy bring up a clean process.
        if (!shuttingDown) process.exit(1);
      });
      connection.on('close', () => {
        logger.warn('RabbitMQ connection closed');
        forgetConnection();
        if (!shuttingDown) process.exit(1);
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

      // amqp.connect() may have succeeded even though a later step (channel
      // creation, topology assertion, or starting to consume) failed. Close
      // that connection before discarding the reference, or it leaks —
      // wrapped in its own try/catch so a failure to close never masks the
      // original error that put us in this catch block.
      if (connection) {
        try {
          await connection.close();
        } catch (closeErr) {
          logger.warn('Error closing connection after failed attempt', {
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
 * Safe to call when never started. The two closes are independent: a
 * failure closing the channel must not skip closing the connection, or the
 * connection leaks on shutdown.
 */
async function closeConsumer() {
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
  startConsumer,
  closeConsumer,
  EXCHANGE,
  ROUTING_KEY,
  QUEUE,
  DLQ,
};
