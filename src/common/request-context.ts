import type { NextFunction, Request, Response } from 'express';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export interface RequestContextStore {
  requestId: string;
  ipAddress?: string;
  userAgent?: string;
  actorUserId?: string;
}

const storage = new AsyncLocalStorage<RequestContextStore>();
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;
const MAX_IP_LENGTH = 64;
const MAX_USER_AGENT_LENGTH = 512;

export function getRequestContext(): RequestContextStore | undefined {
  return storage.getStore();
}

/** Se llama cuando una sesión válida resuelve el usuario a mitad de la petición. */
export function setRequestActor(userId: string): void {
  const store = storage.getStore();
  if (store) store.actorUserId = userId;
}

export function requestContextMiddleware(
  request: Request,
  response: Response,
  next: NextFunction,
): void {
  const incoming = request.get('x-request-id');
  const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();

  request.id = requestId;
  response.setHeader('X-Request-Id', requestId);

  const store: RequestContextStore = {
    requestId,
    ipAddress: request.ip ? request.ip.slice(0, MAX_IP_LENGTH) : undefined,
    userAgent: request.get('user-agent')?.slice(0, MAX_USER_AGENT_LENGTH),
  };

  storage.run(store, next);
}
