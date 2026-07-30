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
