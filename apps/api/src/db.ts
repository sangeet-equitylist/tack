import { SQL } from 'bun'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

export const sql = new SQL(process.env.DATABASE_URL ?? 'postgres://localhost/visual_review')

// Applies migrations/*.sql in name order, once each, tracked in schema_migrations.
export async function migrate(db: SQL = sql) {
  await db`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`
  const dir = join(import.meta.dir, '..', 'migrations')
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()
  const done = new Set((await db`select name from schema_migrations`).map((r: { name: string }) => r.name))
  for (const f of files) {
    if (done.has(f)) continue
    await db.begin(async (tx) => {
      await tx.file(join(dir, f))
      await tx`insert into schema_migrations (name) values (${f})`
    })
    console.log(`migrated ${f}`)
  }
}
