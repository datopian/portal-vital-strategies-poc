// Migration runner: copy organizations, datasets and resources from the Vital
// Strategies health data CKAN (vital-healthdata.org) to PortalJS Cloud.
//
// Usage (Bun auto-loads .env.local):
//   bun run scripts/migrate/index.ts [programmes|assign|orgs|datasets|files|all|verify] [flags]
//
// `verify` is read-only: it audits that the target mirrors the source 1:1 —
// dataset/resource counts, exact package & resource ids, and DataStore row totals.
// Exits non-zero on any mismatch (pass --skip-datastore to skip row-total checks).
//
// `verify --content` additionally proves the ROWS match, not just their count: each
// side hashes its own rows in SQL and only bucketed digests travel, so a mismatching
// table is reported with the exact number of rows missing on the target and rows the
// target holds that the source does not. Independent of row order and _id alignment.
// Measured ~54s for a 1.3M-row table; use --content-max-rows=N to skip the giants
// (skipped tables are reported as failures, never silently passed).
//
// Flags:
//   --execute      Actually write to the target. WITHOUT it, the script is a
//                  DRY RUN (source reads only, no target writes, no uploads).
//   --limit=N      Only process the first N datasets (handy for testing).
//   --force        Re-migrate even if unchanged, bypassing the modified-date
//                  check (package_update + re-upload resources; re-patch orgs).
//                  By default, existing datasets are updated only when the source
//                  metadata_modified is newer than the target's, and existing
//                  orgs are left untouched. For DataStore tables it requests a
//                  rebuild — HONOURED ONLY up to --rebuild-max rows (see below);
//                  bigger tables append their missing rows instead.
//   --resume       Revisit every package, ignoring the metadata-date check. The
//                  workflow always passes this: a DataStore table can change
//                  without its package metadata_modified moving.
//   --update       Alias of --resume (DataStore ingest is append-only by default).
//   --rebuild-max=N  Largest table (rows) that may be dropped and reloaded;
//                  default 50000. A full reload of the catalog is ~2.3h (measured), so
//                  above this size a table is NEVER deleted: missing rows are
//                  appended from the _id marker, and unrepairable drift (target
//                  rows > source rows) is reported as a failure instead.
//   --allow-big-rebuild  Lift --rebuild-max. Use with --only=<dataset>, knowingly.
//   --derive-marker  Allow recovering a missing _id marker on a table whose source
//                  range no longer starts at the head (a rolling window, e.g.
//                  police-calls-for-service). Cheap, but may permanently miss rows;
//                  without it such a table is skipped and reported instead.
//   --batch=N      Rows per DataStore upsert (write) batch (default 20000). Measured
//                  934 rows/s at 20000 versus 695 at 5000 and 332 at 1000 — the write
//                  path is per-request-overhead bound. Shrinks automatically if the
//                  server rejects an oversized payload.
//   --read-batch=N Rows per SOURCE read (default 30000). A source round trip is the
//                  expensive unit — measured 3600 rows/s at 30000 versus 1190 rows/s
//                  at 5000 — so reads are wide and writes are chunked to --batch.
//   --max-rows=N   Cap rows ingested per DataStore table (for quick test runs).
//   --only=a,b     Restrict to these dataset names. REQUIRED for an --execute run of
//                  `datasets`/`all` unless --all-datasets is passed: most of this source
//                  is functionality-test data, so migrating everything is never what you
//                  want here.
//   --all-datasets Opt out of that guard and migrate the entire source catalog.
//   --csv-only     (verify) Expect the post-`files` shape: CSV resources only, no
//                  DataStore tables. Without it, verify reports the deleted GeoJSONs
//                  and the dropped tables as failures, because it assumes a 1:1 mirror.
//
// `files` converts the migrated catalog to plain CSV FILES: it exports each CSV
// resource's rows from the target DataStore, uploads the file, drops the table, and
// deletes non-CSV resources. Tables over 100k rows are truncated to --max-rows (default
// 50000) and the truncation is written onto the resource description. One-way, so it is
// never part of `all`. See scripts/migrate/files.ts.
//   --orgs=a,b     Restrict organization migration to these org names. Without it
//                  every source org is created, including ones whose only datasets
//                  are functionality tests we are not migrating.
//   --skip=a,b     Exclude these dataset names. The schedule uses it so an unattended
//                  run never starts a multi-hour ingest that was not signed off.
//                  `assign` honours it too — skip a dataset that is mid-ingest.
//
// Programme areas are the one part of this migration that is AUTHORED rather than
// copied: the source has no programme taxonomy. `programmes` creates the groups,
// `assign` places datasets into them without touching resources or DataStore tables
// (so it needs no writer lock and can run during a long ingest). See
// scripts/migrate/programmes.ts for the list and the per-dataset assignments.
//
// DataStore sync model: each target resource carries `source_datastore_sig`
// (source timestamp # row count) and `source_last_id` (highest source _id
// ingested). A run compares the signature, and when it differs fetches only
// `WHERE _id > source_last_id` — so a changed 1.8M-row table costs one page, not
// a reload. Rows EDITED or DELETED in place at the source are not detected by
// this (append-only); repairing those needs an explicit --allow-big-rebuild.
//
// Examples:
//   bun run scripts/migrate/index.ts all                 # dry run, everything
//   bun run scripts/migrate/index.ts orgs --execute      # create/patch orgs
//   bun run scripts/migrate/index.ts datasets --execute --limit=3
//   bun run scripts/migrate/index.ts all --execute
//   bun run scripts/migrate/index.ts verify              # audit 1:1 after a run

import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs'
import { SOURCE, TARGET } from './ckan'
import { migrateOrganizations } from './organizations'
import { migrateProgrammes, assignProgrammes } from './programmes'
import { materializeCsvFiles } from './files'
import { migrateDatasets, setHandover } from './datasets'
import { verifyMigration } from './verify'

// Single-writer lock: prevents two --execute runs from racing on the same tables
// (concurrent inserts duplicate rows). A stale lock (dead pid) is reclaimed.
const LOCK = '/tmp/vs-migrate.lock'
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
function acquireLock() {
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, 'utf8').trim())
    if (pid && isAlive(pid)) {
      console.error(`Another migration is already running (pid ${pid}); exiting to avoid duplicate writes.`)
      process.exit(0)
    }
  }
  writeFileSync(LOCK, String(process.pid))
  const release = () => {
    try {
      if (existsSync(LOCK) && Number(readFileSync(LOCK, 'utf8').trim()) === process.pid) unlinkSync(LOCK)
    } catch {}
  }
  process.on('exit', release)
  process.on('SIGINT', () => { release(); process.exit(130) })
  process.on('SIGTERM', () => { release(); process.exit(143) })
}

async function main() {
  const argv = process.argv.slice(2)
  const mode = (argv.find((a) => !a.startsWith('-')) || 'all') as
    | 'programmes'
    | 'assign'
    | 'files'
    | 'orgs'
    | 'datasets'
    | 'all'
    | 'verify'
    | 'handover'
  const execute = argv.includes('--execute')
  const force = argv.includes('--force')
  const resume = argv.includes('--resume')
  const update = argv.includes('--update')
  const limitArg = argv.find((a) => a.startsWith('--limit='))
  const limit = limitArg ? Number(limitArg.split('=')[1]) : undefined
  const onlyArg = argv.find((a) => a.startsWith('--only='))
  const only = onlyArg ? onlyArg.split('=')[1].split(',').filter(Boolean) : undefined
  const skipArg = argv.find((a) => a.startsWith('--skip='))
  const skip = skipArg ? skipArg.split('=')[1].split(',').filter(Boolean) : undefined
  const orgsArg = argv.find((a) => a.startsWith('--orgs='))
  const orgsOnly = orgsArg ? orgsArg.split('=')[1].split(',').filter(Boolean) : undefined
  const batchArg = argv.find((a) => a.startsWith('--batch='))
  const batch = batchArg ? Number(batchArg.split('=')[1]) : undefined
  const readBatchArg = argv.find((a) => a.startsWith('--read-batch='))
  const readBatch = readBatchArg ? Number(readBatchArg.split('=')[1]) : undefined
  const maxRowsArg = argv.find((a) => a.startsWith('--max-rows='))
  const maxRows = maxRowsArg ? Number(maxRowsArg.split('=')[1]) : undefined
  const rebuildMaxArg = argv.find((a) => a.startsWith('--rebuild-max='))
  const rebuildMax = rebuildMaxArg ? Number(rebuildMaxArg.split('=')[1]) : undefined
  const allowBigRebuild = argv.includes('--allow-big-rebuild')
  const deriveMarker = argv.includes('--derive-marker')

  if (!['programmes', 'assign', 'orgs', 'datasets', 'files', 'all', 'verify', 'handover'].includes(mode)) {
    console.error(
      `Unknown mode "${mode}". Use: programmes | assign | orgs | datasets | files | all | verify | handover`
    )
    process.exit(1)
  }

  // handover marks datasets as owned by the client's ETL, so no future sync run touches
  // their DataStore tables. Run it the moment an ETL is repointed at the target.
  if (mode === 'handover') {
    if (!only?.length) {
      console.error('handover needs --only=<dataset,...>')
      process.exit(1)
    }
    const unset = argv.includes('--unset')
    console.log(`handover: ${unset ? 'RETURNING TO SYNC' : 'marking handed over'} — ${only.join(', ')}`)
    if (!execute) console.log('(dry run — pass --execute to apply)')
    await setHandover(only, !unset, execute)
    process.exit(0)
  }

  // verify is a read-only post-migration audit (source vs target 1:1).
  if (mode === 'verify') {
    console.log('CKAN migration — VERIFY')
    console.log(`  source : ${SOURCE}`)
    console.log(`  target : ${TARGET}`)
    const contentMaxRowsArg = argv.find((a) => a.startsWith('--content-max-rows='))
    const ok = await verifyMigration({
      only,
      skipDatastore: argv.includes('--skip-datastore'),
      csvOnly: argv.includes('--csv-only'),
      content: argv.includes('--content'),
      contentMaxRows: contentMaxRowsArg ? Number(contentMaxRowsArg.split('=')[1]) : undefined,
    })
    process.exit(ok ? 0 : 1)
  }

  // Guard: this source catalog is MOSTLY functionality-test data (map-test, cambodia-test,
  // test-data*, geo-point, ph, topic-2, user-guide, senegal*), so "migrate everything" is
  // the wrong default here — a bare `datasets --execute` once created 8 unwanted datasets
  // and their DataStore tables on the target, which then had to be deleted by hand.
  // Dataset-writing runs must therefore name what they want, or opt in explicitly.
  if (execute && (mode === 'datasets' || mode === 'all') && !only?.length && !argv.includes('--all-datasets')) {
    console.error(
      'Refusing to migrate the WHOLE source catalog.\n' +
        '  Most of the source is functionality-test data. Pass --only=<dataset,...> to name\n' +
        '  what to migrate, or --all-datasets if you really do mean everything.'
    )
    process.exit(1)
  }

  // The writer lock exists to stop two runs inserting into the SAME DataStore tables.
  // Only the dataset-writing modes do that; `programmes`/`assign`/`orgs` touch metadata
  // only, so locking them would just block them behind a multi-hour ingest for no gain.
  if (execute && (mode === 'datasets' || mode === 'all')) acquireLock()

  console.log('CKAN migration')
  console.log(`  source : ${SOURCE}`)
  console.log(`  target : ${TARGET}`)
  console.log(`  mode   : ${mode}`)
  console.log(`  execute: ${execute ? 'YES (writing to target)' : 'no (DRY RUN)'}${force ? ' --force' : ''}${limit ? `  limit=${limit}` : ''}`)
  console.log(`  rebuild: tables > ${rebuildMax ?? 50000} rows are append-only${allowBigRebuild ? ' — OVERRIDDEN by --allow-big-rebuild' : ''}`)

  // files: turn DataStore-backed resources into uploaded CSV files and drop the tables.
  // Not part of `all` — it is a one-way conversion, so it must be asked for by name.
  if (mode === 'files') {
    const res = await materializeCsvFiles({ execute, only, maxRows })
    summarize('files', res.map((r) => r.action))
    if (!execute) console.log('\nDRY RUN — nothing was written. Re-run with --execute to apply.')
    process.exit(res.some((r) => r.action === 'failed') ? 1 : 0)
  }

  if (mode === 'assign') {
    const res = await assignProgrammes({ execute, only, skip })
    summarize('assignments', res.map((r) => r.action))
    if (!execute) console.log('\nDRY RUN — nothing was written. Re-run with --execute to apply.')
    process.exit(res.some((r) => r.action === 'failed') ? 1 : 0)
  }

  // Programme areas first: package_create silently DROPS a `groups` entry whose group
  // doesn't exist on the target yet, so a datasets run before this one loses every
  // programme assignment without erroring.
  if (mode === 'programmes' || mode === 'all') {
    const progs = await migrateProgrammes({ execute, force })
    summarize('programmes', progs.map((p) => p.action))
  }
  if (mode === 'orgs' || mode === 'all') {
    const orgs = await migrateOrganizations({ execute, force, only: orgsOnly })
    summarize('organizations', orgs.map((o) => o.action))
  }
  if (mode === 'datasets' || mode === 'all') {
    const ds = await migrateDatasets({ execute, limit, force, resume, update, only, skip, batch, readBatch, maxRows, rebuildMax, allowBigRebuild, deriveMarker })
    summarize('datasets', ds.map((d) => d.action))
    const res = ds.reduce(
      (acc, d) => ({ ok: acc.ok + (d.resources?.ok ?? 0), failed: acc.failed + (d.resources?.failed ?? 0) }),
      { ok: 0, failed: 0 }
    )
    if (execute) console.log(`\nresources: ${res.ok} uploaded, ${res.failed} failed`)
  }

  if (!execute) console.log('\nDRY RUN — nothing was written. Re-run with --execute to apply.')
}

function summarize(label: string, actions: string[]) {
  const counts: Record<string, number> = {}
  for (const a of actions) counts[a] = (counts[a] || 0) + 1
  console.log(`\n== ${label} ==`)
  for (const [k, v] of Object.entries(counts)) console.log(`  ${k}: ${v}`)
}

main().catch((e) => {
  console.error('\nMigration aborted:', e instanceof Error ? e.message : e)
  process.exit(1)
})
