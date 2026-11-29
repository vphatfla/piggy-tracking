import { AsyncLocalStorage } from 'node:async_hooks'

/** Mutable, not replaced: `requireAuth` fills in `userId`/`email` after the
 *  context already exists for the request, so every logger call already in
 *  flight — including the pino-http access-line that fires on response
 *  finish — sees the update without a second `.run()`. */
export type LogContext = {
  traceId: string
  userId?: number
  email?: string
}

export const requestContext = new AsyncLocalStorage<LogContext>()

export function currentLogContext(): LogContext | undefined {
  return requestContext.getStore()
}
