'use strict';

const errorMiddleware = require('../src/middleware/error.middleware');
const AppError = require('../src/utils/app-error');

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function mockReq() {
  return { method: 'POST', originalUrl: '/orders' };
}

describe('errorMiddleware', () => {
  it('renders an AppError with its own status and message', () => {
    const err = new AppError('Product not found', 404);
    const res = mockRes();

    errorMiddleware(err, mockReq(), res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ message: 'Product not found' });
  });

  it('renders a non-AppError 4xx (e.g. a body-parser SyntaxError) with its own status and message', () => {
    // This is what express.json() throws for a malformed request body: a
    // plain Error carrying `status`, not an AppError.
    const err = new Error('Unexpected end of JSON input');
    err.status = 400;
    const res = mockRes();

    errorMiddleware(err, mockReq(), res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({
      message: 'Unexpected end of JSON input',
    });
  });

  it('renders an arbitrary Error as an opaque 500 and does not leak the original message', () => {
    const err = new Error('connection string leaked: mongodb://user:pass@host/db');
    const res = mockRes();

    errorMiddleware(err, mockReq(), res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({ message: 'Internal server error' });
    expect(res.json).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('mongodb://') })
    );
  });
});
