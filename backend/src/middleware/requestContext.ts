import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { requestContext } from '../logging/context.ts'

// Loose on purpose: an inbound x-request-id is just reused for correlation,
// never trusted for anything security-sensitive, so this only guards against
// a header value that would be unreadable or awkward to grep in a log file.
const TRACE_ID_RE = /^[\w-]{1,64}$/

/** Mounted first, before CORS, so a trace id exists for every request this
 *  process handles — including a rejected CORS preflight or a 401 that never
 *  reaches a route. requireAuth fills in userId/email later in the same
 *  context; see logging/context.ts. */
export function withRequestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get('x-request-id')
  const traceId = incoming && TRACE_ID_RE.test(incoming) ? incoming : randomUUID()
  // Echoed back so a bug report naming "what happened" can be matched to a
  // log line after the fact.
  res.setHeader('x-request-id', traceId)
  requestContext.run({ traceId }, next)
}
