'use strict';

jest.mock('amqplib');
jest.mock('../src/messaging/handle-message');

const amqp = require('amqplib');
const { handleMessage } = require('../src/messaging/handle-message');
const {
  startConsumer,
  closeConsumer,
  EXCHANGE,
  ROUTING_KEY,
  QUEUE,
  DLQ,
} = require('../src/messaging/consumer');

/** Capture the consume callback so tests can drive it directly. */
function mockChannel() {
  const channel = {
    onMessage: null,
    assertExchange: jest.fn().mockResolvedValue({}),
    assertQueue: jest.fn().mockResolvedValue({}),
    bindQueue: jest.fn().mockResolvedValue({}),
    prefetch: jest.fn().mockResolvedValue(undefined),
    consume: jest.fn(async (queue, callback) => {
      channel.onMessage = callback;
      return { consumerTag: 'tag-1' };
    }),
    ack: jest.fn(),
    nack: jest.fn(),
    close: jest.fn().mockResolvedValue(undefined),
  };
  return channel;
}

function mockConnection(channel) {
  return {
    createChannel: jest.fn().mockResolvedValue(channel),
    close: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
}

let channel;
let exitSpy;

beforeEach(async () => {
  channel = mockChannel();
  amqp.connect.mockResolvedValue(mockConnection(channel));
  // The connection error/close handlers now call process.exit(1) to fail
  // fast. Stub it so a test that triggers them does not kill the runner.
  exitSpy = jest.spyOn(process, 'exit').mockImplementation(() => {});
});

afterEach(async () => {
  await closeConsumer();
  exitSpy.mockRestore();
});

describe('startConsumer — topology', () => {
  it('asserts the durable exchange', async () => {
    await startConsumer();

    expect(channel.assertExchange).toHaveBeenCalledWith(EXCHANGE, 'topic', {
      durable: true,
    });
  });

  it('asserts the dead-letter queue before the main queue that feeds it', async () => {
    await startConsumer();

    // Positional, not just toHaveBeenCalledWith, so a regression that
    // reversed the order would actually fail this test.
    expect(channel.assertQueue).toHaveBeenCalledTimes(2);
    expect(channel.assertQueue.mock.calls[0]).toEqual([DLQ, { durable: true }]);
    expect(channel.assertQueue.mock.calls[1]).toEqual([
      QUEUE,
      {
        durable: true,
        deadLetterExchange: '',
        deadLetterRoutingKey: DLQ,
      },
    ]);
  });

  it('binds the queue to the payment.completed routing key', async () => {
    await startConsumer();

    expect(channel.bindQueue).toHaveBeenCalledWith(QUEUE, EXCHANGE, ROUTING_KEY);
  });

  it('takes one message at a time', async () => {
    await startConsumer();

    expect(channel.prefetch).toHaveBeenCalledWith(1);
  });

  it('retries then throws when the broker never comes up', async () => {
    amqp.connect.mockRejectedValue(new Error('ECONNREFUSED'));

    await expect(startConsumer({ retries: 2, delayMs: 1 })).rejects.toThrow(
      'ECONNREFUSED'
    );
    expect(amqp.connect).toHaveBeenCalledTimes(2);
  });
});

describe('startConsumer — partial-attempt cleanup', () => {
  it('closes the connection when createChannel rejects after connect succeeds, and clears module state', async () => {
    const failingConnection = mockConnection(channel);
    failingConnection.createChannel = jest.fn().mockRejectedValue(new Error('channel failed'));
    amqp.connect.mockResolvedValue(failingConnection);

    await expect(startConsumer({ retries: 1, delayMs: 1 })).rejects.toThrow(
      'channel failed'
    );

    expect(failingConnection.close).toHaveBeenCalledTimes(1);

    // If the module-level connection reference had not been nulled,
    // closeConsumer would try to close this same dead connection again.
    await closeConsumer();
    expect(failingConnection.close).toHaveBeenCalledTimes(1);
  });

  it('closes the connection when assertTopology rejects (e.g. assertExchange fails), and clears module state', async () => {
    const failingChannel = mockChannel();
    failingChannel.assertExchange = jest.fn().mockRejectedValue(new Error('assert failed'));
    const failingConnection = mockConnection(failingChannel);
    amqp.connect.mockResolvedValue(failingConnection);

    await expect(startConsumer({ retries: 1, delayMs: 1 })).rejects.toThrow(
      'assert failed'
    );

    expect(failingConnection.close).toHaveBeenCalledTimes(1);

    await closeConsumer();
    expect(failingConnection.close).toHaveBeenCalledTimes(1);
  });
});

describe('startConsumer — connection error/close handling', () => {
  it('stops using the channel once the connection reports an error', async () => {
    const handlers = {};
    const conn = {
      createChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await startConsumer();

    handlers.error(new Error('connection died'));

    // If the module-level connection/channel had not been nulled,
    // closeConsumer would try to close this same dead connection again.
    await closeConsumer();
    expect(conn.close).not.toHaveBeenCalled();
  });

  it('stops using the channel once the connection closes', async () => {
    const handlers = {};
    const conn = {
      createChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await startConsumer();

    handlers.close();

    await closeConsumer();
    expect(conn.close).not.toHaveBeenCalled();
  });

  it('exits the process when the connection errors and no shutdown is in progress', async () => {
    const handlers = {};
    const conn = {
      createChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await startConsumer();

    handlers.error(new Error('connection died'));

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('exits the process when the connection closes and no shutdown is in progress', async () => {
    const handlers = {};
    const conn = {
      createChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await startConsumer();

    handlers.close();

    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('does not exit when the connection dies during a graceful shutdown already in progress', async () => {
    const handlers = {};
    const conn = {
      createChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
      on: jest.fn((event, cb) => {
        handlers[event] = cb;
      }),
    };
    amqp.connect.mockResolvedValue(conn);
    await startConsumer();

    // closeConsumer marks the shutdown as intentional before the mocked
    // connection.close() below fires the (manually-simulated) 'close' event.
    await closeConsumer();
    handlers.close();
    handlers.error(new Error('connection died'));

    expect(exitSpy).not.toHaveBeenCalled();
  });
});

describe('startConsumer — message disposition', () => {
  const message = { content: Buffer.from('{}') };

  it('acks a message that was persisted', async () => {
    handleMessage.mockResolvedValue({ persisted: true });
    await startConsumer();

    await channel.onMessage(message);

    expect(handleMessage).toHaveBeenCalledWith(message.content);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('dead-letters a malformed message without requeueing it', async () => {
    handleMessage.mockResolvedValue({ persisted: false, reason: 'malformed' });
    await startConsumer();

    await channel.onMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('requeues a message whose write failed, so it can be retried', async () => {
    handleMessage.mockResolvedValue({ persisted: false, reason: 'write-failed' });
    await startConsumer();

    await channel.onMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('dead-letters rather than spinning when the handler itself throws', async () => {
    handleMessage.mockRejectedValue(new Error('unexpected'));
    await startConsumer();

    await channel.onMessage(message);

    expect(channel.nack).toHaveBeenCalledWith(message, false, false);
  });

  it('ignores a null message from a cancelled consumer', async () => {
    handleMessage.mockResolvedValue({ persisted: true });
    await startConsumer();

    await channel.onMessage(null);

    expect(handleMessage).not.toHaveBeenCalled();
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).not.toHaveBeenCalled();
  });
});
