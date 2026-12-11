import type { NextFunction, Request, Response } from 'express';
import { getRequestContext, requestContextMiddleware } from './request-context';

function createRequest(headers: Record<string, string> = {}): Request {
  return {
    ip: '10.0.0.5',
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
}

describe('requestContextMiddleware', () => {
  it('reuses a safe incoming request id and captures IP and user agent', (done) => {
    const request = createRequest({
      'x-request-id': 'req-12345678',
      'user-agent': 'jest-agent',
    });
    const setHeader = jest.fn();
    const response = { setHeader } as unknown as Response;

    requestContextMiddleware(request, response, (() => {
      expect(request.id).toBe('req-12345678');
      expect(setHeader).toHaveBeenCalledWith('X-Request-Id', 'req-12345678');
      expect(getRequestContext()).toEqual({
        requestId: 'req-12345678',
        ipAddress: '10.0.0.5',
        userAgent: 'jest-agent',
      });
      done();
    }) as NextFunction);
  });

  it('generates a request id when the incoming value is unsafe', (done) => {
    const request = createRequest({ 'x-request-id': 'bad id with spaces' });
    const response = { setHeader: jest.fn() } as unknown as Response;

    requestContextMiddleware(request, response, (() => {
      expect(request.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(getRequestContext()?.requestId).toBe(request.id);
      done();
    }) as NextFunction);
  });
});
