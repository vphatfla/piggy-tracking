import { readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import pino from 'pino'
import { createStream, type GeneratorArguments } from 'rotating-file-stream'
import { env } from '../env.ts'
import { currentLogContext } from './context.ts'

const APP_NAME = 'piggy-backend'

// `piggy-backend_202611281530.log` — UTC, matching this repo's existing habit
// of keeping date/month arithmetic off the server's local timezone (see
// recurring.ts). `args` is null for the live, still-being-written-to file —
// rotating-file-stream requires that name to be structurally distinct from
// every timestamped one it can ever produce (it asserts this at startup), so
// the live file keeps a fixed "_current" name and only takes on its real
// rotation timestamp once `history/pruneOldLogs` would actually consider it.
// `index` is only nonzero if more than one size-triggered rotation happens
// within the same minute — included so those don't collide either.
function logFilename(args: GeneratorArguments | null): string {
  if (!args) return `${APP_NAME}_current.log`
  const pad = (n: number) => String(n).padStart(2, '0')
  const { time, index } = args
  const stamp =
    `${time.getUTCFullYear()}${pad(time.getUTCMonth() + 1)}${pad(time.getUTCDate())}` +
    `${pad(time.getUTCHours())}${pad(time.getUTCMinutes())}`
  const suffix = index ? `-${index}` : ''
  return `${APP_NAME}_${stamp}${suffix}.log`
}

const FILENAME_RE = new RegExp(`^${APP_NAME}_(\\d{4})(\\d{2})(\\d{2})(\\d{2})(\\d{2})(?:-\\d+)?\\.log$`)

// Retention is age-based, not rotating-file-stream's own `maxFiles` — that
// caps a file *count*, which a size-triggered rotation on a busy day would
// make shave time off the window instead of a clean 7 days. Swept on every
// rotation and once at boot (to catch files aged past the limit while the
// process was simply down), same "no cron, sweep lazily" shape as
// ensureGenerated in recurring.ts.
async function pruneOldLogs(): Promise<void> {
  const cutoff = Date.now() - env.logRetentionDays * 24 * 60 * 60 * 1000
  let entries: string[]
  try {
    entries = await readdir(env.logDir)
  } catch {
    return
  }
  for (const name of entries) {
    const match = FILENAME_RE.exec(name)
    if (!match) continue
    const [, y, mo, d, h, mi] = match
    const fileTime = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi))
    if (fileTime < cutoff) await unlink(join(env.logDir, name)).catch(() => {})
  }
}

const fileStream = createStream(logFilename, {
  path: env.logDir,
  size: env.logMaxSize,
  interval: '1d',
  intervalUTC: true,
})
fileStream.on('rotated', () => void pruneOldLogs())
void pruneOldLogs()

export const logger = pino(
  {
    level: env.logLevel,
    // Merged into every log line emitted through this instance — including
    // pino-http's own access-log line, since it's constructed with this same
    // logger — with no plumbing needed at any individual call site.
    mixin() {
      const ctx = currentLogContext()
      return ctx ? { traceId: ctx.traceId, userId: ctx.userId, email: ctx.email } : {}
    },
    serializers: { err: pino.stdSerializers.err },
    // pino-http's request/response serializers log full headers by default.
    // The access token lives in `authorization`; the refresh token's raw
    // value exists *only* in Set-Cookie (backend/CLAUDE.md's Auth section:
    // "never log one") — both must never reach a file on disk.
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[redacted]',
    },
  },
  pino.multistream([{ stream: fileStream }, { stream: process.stdout }]),
)
