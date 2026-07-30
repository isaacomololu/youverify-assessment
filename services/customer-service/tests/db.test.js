'use strict';

jest.mock('mongoose');

const mongoose = require('mongoose');
const { connectWithRetry } = require('../src/utils/db');

describe('connectWithRetry', () => {
  it('resolves on first-attempt success', async () => {
    mongoose.connect.mockResolvedValue(undefined);

    await expect(connectWithRetry('mongodb://x', { delayMs: 1 })).resolves.toBeUndefined();
    expect(mongoose.connect).toHaveBeenCalledTimes(1);
  });

  it('retries and then succeeds on a later attempt', async () => {
    mongoose.connect
      .mockRejectedValueOnce(new Error('econnrefused'))
      .mockRejectedValueOnce(new Error('econnrefused'))
      .mockResolvedValueOnce(undefined);

    await expect(
      connectWithRetry('mongodb://x', { retries: 5, delayMs: 1 })
    ).resolves.toBeUndefined();
    expect(mongoose.connect).toHaveBeenCalledTimes(3);
  });

  it('throws after exhausting retries', async () => {
    mongoose.connect.mockRejectedValue(new Error('econnrefused'));

    await expect(
      connectWithRetry('mongodb://x', { retries: 3, delayMs: 1 })
    ).rejects.toThrow('econnrefused');
  });

  it('calls mongoose.connect exactly `retries` times when it never succeeds', async () => {
    mongoose.connect.mockRejectedValue(new Error('econnrefused'));

    await expect(
      connectWithRetry('mongodb://x', { retries: 4, delayMs: 1 })
    ).rejects.toThrow();
    expect(mongoose.connect).toHaveBeenCalledTimes(4);
  });

  it('respects the retries/delayMs overrides in opts', async () => {
    const start = Date.now();
    mongoose.connect.mockRejectedValue(new Error('econnrefused'));

    await expect(
      connectWithRetry('mongodb://x', { retries: 2, delayMs: 5 })
    ).rejects.toThrow();

    expect(mongoose.connect).toHaveBeenCalledTimes(2);
    // One retry delay (5ms) elapses between attempt 1 and attempt 2.
    expect(Date.now() - start).toBeGreaterThanOrEqual(4);
  });
});
