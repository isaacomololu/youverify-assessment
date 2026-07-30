'use strict';

const Transaction = require('../models/transaction.model');
const logger = require('../utils/logger');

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
