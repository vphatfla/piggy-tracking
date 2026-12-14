import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from './generated/prisma/client.ts'
import { env } from './env.ts'

// Prisma 7 talks to Postgres through a driver adapter rather than a bundled
// query engine, so the pg adapter is wired up explicitly here.
//
// **`?schema=` in the URL is not enough, and silently so.** The adapter opens
// a plain `pg` connection, and `pg` ignores query parameters it does not
// recognise — so a URL ending `?schema=test` connected to `public` and every
// query ran there. The schema has to be handed to the adapter separately, as
// below. This was found by asserting `current_schema()` from a spec: the test
// suite was pointed at `?schema=test`, had its migrations applied there, and
// then read and wrote dev data in `public` the whole time. `prisma migrate`
// does honour the URL, which is what made the two disagree without an error.
// Parsed defensively: this runs at import, so a throw here is the process
// failing to boot. `new URL()` rejects some connection strings `pg` itself
// accepts — a '#' in the password, for one, which starts a URL fragment — and
// falling back to `undefined` just restores the adapter's own default (the
// `public` schema), which is what every deployment used before this was
// passed explicitly. Losing the test redirection is a bad test run; throwing
// here would be a failed deploy.
function schemaFromUrl(url: string): string | undefined {
  try {
    return new URL(url).searchParams.get('schema') ?? undefined
  } catch {
    return undefined
  }
}

const adapter = new PrismaPg(
  { connectionString: env.databaseUrl },
  { schema: schemaFromUrl(env.databaseUrl) },
)

export const prisma = new PrismaClient({ adapter })
