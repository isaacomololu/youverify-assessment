'use strict';

jest.mock('amqplib');

const amqp = require('amqplib');
const config = require('../src/config');
const {
  initPublisher,
  publishPaymentCompleted,
  closePublisher,
  EXCHANGE,
  ROUTING_KEY,
} = require('../src/messaging/publisher');

function mockChannel() {
  return {
    assertExchange: jest.fn().mockResolvedValue({}),
    publish: jest.fn((exchange, key, content, options, callback) => {
      callback(null);
      return true;
    }),
    close: jest.fn().mockResolvedValue(undefined),
  };
}

function mockConnection(channel) {
  return {
    createConfirmChannel: jest.fn().mockResolvedValue(channel),
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
}

let exitSpy;

beforeEach(() => {
  // The connection error/close handlers now call process.exit(1) to fail
  // fast. Stub it so a test that triggers them does not kill the runner.
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
});

afterEach(async () => {
  await closePublisher();
  exitSpy.mockRestore();
});

describe('initPublisher', () => {
  it('asserts a durable topic exchange', async () => {
    const channel = mockChannel();
    amqp.connect.mockResolvedValue(mockConnection(channel));

    await initPublisher();

    expect(channel.assertExchange).toHaveBeenCalledWith(EXCHANGE, 'topic', {
      durable: true,
    });
  });

  it('retries then throws when the broker never comes up', async () => {
    amqp.connect.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(initPublisher({ retries: 2, delayMs: 1 })).rejects.toThrow(
      'ECONNREFUSED'
    );
    expect(amqp.connect).toHaveBeenCalledTimes(2);
  });

  it('closes the connection when channel setup fails, instead of leaking it', async () => {
    const conn = {
      createConfirmChannel: jest.fn().mockRejectedValue(new Error('channel setup failed')),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn(),
    };
    amqp.connect.mockResolvedValue(conn);

    await expect(initPublisher({ retries: 1, delayMs: 1 })).rejects.toThrow(
      'channel setup failed'
    );
    expect(conn.close).toHaveBeenCalledTimes(1);
  });

  it('does not let a failed connection.close() mask the original init error', async () => {
    const conn = {
      createConfirmChannel: jest.fn().mockRejectedValue(new Error('channel setup failed')),
      close: jest.fn().mockRejectedValue(new Error('close also failed')),
      on: jest.fn(),
    };
    amqp.connect.mockResolvedValue(conn);

    await expect(initPublisher({ retries: 1, delayMs: 1 })).rejects.toThrow(
      'channel setup failed'
    );
  });

  it('stops using the channel once the connection reports an error', async () => {
    const channel = mockChannel();
    const handlers = {};
    const conn = {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await initPublisher();

    handlers.error(new Error('connection died'));

    await expect(
      publishPaymentCompleted({ orderId: 'irrelevant' })
    ).resolves.toBe(false);
    expect(channel.publish).not.toHaveBeenCalled();
  });

  it('stops using the channel once the connection closes', async () => {
    const channel = mockChannel();
    const handlers = {};
    const conn = {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await initPublisher();

    handlers.close();

    await expect(
      publishPaymentCompleted({ orderId: 'irrelevant' })
    ).resolves.toBe(false);
    expect(channel.publish).not.toHaveBeenCalled();
  });

  it('exits the process when the connection errors and no shutdown is in progress', async () => {
    const channel = mockChannel();
    const handlers = {};
    const conn = {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await initPublisher();

    handlers.error(new Error('connection died'));

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('exits the process when the connection closes and no shutdown is in progress', async () => {
    const channel = mockChannel();
    const handlers = {};
    const conn = {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await initPublisher();

    handlers.close();

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('does not exit when the connection dies during a graceful shutdown already in progress', async () => {
    const channel = mockChannel();
    const handlers = {};
    const conn = {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await initPublisher();

    // closePublisher marks the shutdown as intentional before the mocked
    // connection.close() below fires the (manually-simulated) 'close' event.
    await closePublisher();
    handlers.close();
    handlers.error(new Error('connection died'));

    expect(exitSpy).not.toHaveBeenCalled();
  });
});

describe('publishPaymentCompleted', () => {
  const payload = {
    customerId: '664c1f0a1a2b3c4d5e6f7081',
    orderId: 'b3f1c2d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    productId: '664c1f0a1a2b3c4d5e6f7082',
    amount: 45000,
    paymentReference: 'pay_9f8e7d6c',
    status: 'success',
    occurredAt: '2026-07-29T10:00:00.000Z',
  };

  it('publishes a persistent JSON message on the payment.completed key', async () => {
    const channel = mockChannel();
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    const published = await publishPaymentCompleted(payload);

    expect(published).toBe(true);
    const [exchange, routingKey, content, options] = channel.publish.mock.calls[0];
    expect(exchange).toBe(EXCHANGE);
    expect(routingKey).toBe(ROUTING_KEY);
    expect(JSON.parse(content.toString())).toEqual(payload);
    expect(options).toMatchObject({ persistent: true, contentType: 'application/json' });
  });

  it('resolves false when the broker nacks the message', async () => {
    const channel = mockChannel();
    channel.publish = jest.fn((exchange, key, content, options, callback) => {
      callback(new Error('nacked'));
      return true;
    });
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    await expect(publishPaymentCompleted(payload)).resolves.toBe(false);
  });

  it('resolves false when the publisher was never initialised', async () => {
    await expect(publishPaymentCompleted(payload)).resolves.toBe(false);
  });

  it('does not throw when called with no payload before initialisation', async () => {
    await expect(publishPaymentCompleted(undefined)).resolves.toBe(false);
  });

  it('resolves true when the broker acks on a later tick, not synchronously', async () => {
    const channel = mockChannel();
    channel.publish = jest.fn((exchange, key, content, options, callback) => {
      setImmediate(() => callback(null));
      return true;
    });
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    await expect(publishPaymentCompleted(payload)).resolves.toBe(true);
  });

  it('resolves false when the broker nacks on a later tick, not synchronously', async () => {
    const channel = mockChannel();
    channel.publish = jest.fn((exchange, key, content, options, callback) => {
      setImmediate(() => callback(new Error('nacked')));
      return true;
    });
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    await expect(publishPaymentCompleted(payload)).resolves.toBe(false);
  });

  it('resolves false instead of rejecting when channel.publish throws synchronously', async () => {
    const channel = mockChannel();
    channel.publish = jest.fn(() => {
      throw new Error('channel is closing');
    });
    amqp.connect.mockResolvedValue(mockConnection(channel));
    await initPublisher();

    await expect(publishPaymentCompleted(payload)).resolves.toBe(false);
  });

  it('resolves false when the broker never acks or nacks (publish timeout)', async () => {
    jest.useFakeTimers();
    try {
      const channel = mockChannel();
      // Never invokes the confirm callback — simulates a hung broker.
      channel.publish = jest.fn(() => true);
      amqp.connect.mockResolvedValue(mockConnection(channel));
      await initPublisher();

      const pending = publishPaymentCompleted(payload);
      jest.advanceTimersByTime(config.publishTimeoutMs);

      await expect(pending).resolves.toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});
