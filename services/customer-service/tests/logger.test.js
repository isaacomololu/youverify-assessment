'use strict';

const logger = require('../src/utils/logger');

describe('logger', () => {
  let logSpy;
  let errorSpy;

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    logSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('routes info to console.log', () => {
    logger.info('all good');

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('routes warn to console.log', () => {
    logger.warn('careful');

    expect(logSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('routes error to console.error', () => {
    logger.error('boom');

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('emits a valid JSON line carrying level, service, and message', () => {
    logger.info('hello world');

    const line = JSON.parse(logSpy.mock.calls[0][0]);
    expect(line).toMatchObject({
      level: 'info',
      service: 'customer-service',
      message: 'hello world',
    });
  });

  it('includes meta under a meta key when passed', () => {
    logger.error('failed', { attempt: 2 });

    const line = JSON.parse(errorSpy.mock.calls[0][0]);
    expect(line.meta).toEqual({ attempt: 2 });
  });

  it('omits the meta key when not passed', () => {
    logger.warn('no extra data');

    const line = JSON.parse(logSpy.mock.calls[0][0]);
    expect(line.meta).toBeUndefined();
    expect('meta' in line).toBe(false);
  });
});
