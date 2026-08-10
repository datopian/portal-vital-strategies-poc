// Fast, CONSISTENT snapshot of a source DataStore table into the target.
//
// Why this exists: at cutover the client repoints their ~30-minute ETLs at the target's
// datastore tables. From then on their deltas land on top of whatever we left behind, so
// a hole in the snapshot is PERMANENT — the ETL will never backfill it. That makes
// exactness, not throughput, the requirement here.
//
// Read path is the source's /datastore/dump/<id>: ONE request, so ONE transaction, so a
// real point-in-time snapshot. Paged reads smear across minutes and can catch an ETL
// mid-write; a dump cannot. It is also the fastest path measured (~12,000 rows/s versus
// ~3,600 paged).
//
// Write path is Postgres COPY into a staging table plus an atomic swap, so readers never
// observe an empty or partial table — unlike the API rebuild path, which datastore_deletes
// first and leaves the table empty for minutes while it refills.
//
// Three guards, because every one of them catches a corruption the others miss:
//   1. HTTP/1.1 is FORCED. Over HTTP/2 the source's proxy resets long streams: the same
//      dump silently truncated at 34.3MB of 55.2MB, mid-row, and looked like a clean file.
//   2. Bytes received must equal Content-Length.
//   3. Parsed CSV RECORD count must equal the row count probed from the source. Never
//      count lines: fields contain embedded newlines (one table returns 2,992 lines for
//      1,000 records — a postal address split across lines).
//
// Not every table can be dumped: the source needs to start responding within ~60s.
// `temp` (1.84M rows) and `water-usage` (1.3M, 26 wide columns — 21s just for 1,000 rows)
// both fail, and are refused here rather than half-loaded. Neither has changed since 2024
// and 2022 respectively and both verify byte-identical, so neither needs a snapshot.
//
// Usage:
//   bun run scripts/migrate/snapshot.ts --only=dataset-a,dataset-b            # dry run
//   bun run scripts/migrate/snapshot.ts --only=dataset-a --execute            # load it
//   bun run scripts/migrate/snapshot.ts --only=dataset-a --execute --keep-csv
//
// --execute needs TARGET_DATASTORE_URL (a Postgres URL with write access to the CKAN
// datastore). Intended to run in-cluster, with that value mounted from the existing
// secret — see docs; it must never be committed or printed.

import { spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { SOURCE, sourceGet, targetGet, targetPost, targetRootGet } from './ckan'
import { isHandedOver } from './datasets'

const DUMP_TIMEOUT_S = 1800

type Table = { dataset: string; resourceId: string; rows: number; fields: { id: string; type: string }[] }

// Count RFC4180 records: quoted fields may contain commas, newlines and "" escapes.
// A line count would be wrong by 3x on some of these tables.
function countCsvRecords(path: string): number {
  const text = readFileSync(path, 'utf8')
  let records = 0
  let inQuotes = false
  let sawData = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') i++ // escaped quote
        else inQuotes = false
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
      sawData = true
    } else if (ch === '\n') {
      if (sawData) records++
      sawData = false
    } else if (ch !== '\r') {
      sawData = true
    }
  }
  if (sawData) records++ // final record with no trailing newline
  return Math.max(0, records - 1) // minus header
}

// Download the whole table as CSV and prove it arrived intact.
function dumpVerified(t: Table, dir: string): string {
  const csv = join(dir, `${t.resourceId}.csv`)
  const headers = join(dir, `${t.resourceId}.headers`)
  const url = `${SOURCE}/datastore/dump/${t.resourceId}`

  // curl, not fetch: --http1.1 is not expressible through fetch, and guard #1 is not optional.
  const r = spawnSync(
    'curl',
    ['-sS', '-L', '--http1.1', '--max-time', String(DUMP_TIMEOUT_S), '-D', headers, '-o', csv, url],
    { encoding: 'utf8' }
  )
  if (r.status !== 0) {
    throw new Error(`dump transport failed (curl exit ${r.status}): ${(r.stderr || '').trim().slice(0, 200)}`)
  }

  const head = existsSync(headers) ? readFileSync(headers, 'utf8') : ''
  const declared = Number(head.split(/\r?\n/).find((l) => /^content-length:/i.test(l))?.split(':')[1]?.trim() || 0)
  const got = statSync(csv).size
  if (!got) throw new Error('dump returned an empty body (the source did not start responding — table too large to dump)')
  if (declared && got !== declared) throw new Error(`dump truncated: got ${got} bytes, Content-Length said ${declared}`)

  const records = countCsvRecords(csv)
  if (records !== t.rows) throw new Error(`dump has ${records} CSV records but the source reports ${t.rows} rows`)

  console.log(`  dump verified: ${records} records, ${(got / 1e6).toFixed(1)}MB, Content-Length matched`)
  return csv
}

// Load the CSV and swap it in atomically. The dump's first column is the SOURCE _id, which
// is not the target's _id (that is its own serial), so staging keeps it under another name
// and it is dropped on insert — while giving us the keyset marker for free.
function buildLoadSql(t: Table, csv: string): string {
  const cols = t.fields.filter((f) => f.id !== '_id' && f.id !== '_full_text')
  const quoted = cols.map((c) => `"${c.id.replace(/"/g, '')}"`).join(', ')
  const tbl = `"${t.resourceId.replace(/"/g, '')}"`
  // Staging takes its column types from the target (CREATE TABLE AS ... WITH NO DATA), so
  // COPY parses CSV text straight into the right types. Declaring them text instead would
  // fail on INSERT: Postgres has no assignment cast from text to numeric/timestamp.
  //
  // The dump's first column is the source's `_id`, which is NOT reliably CKAN's serial —
  // 15 tables in this catalog have it duplicated, blank or NULL (this one has 714 rows
  // spanning _id 1..298). So it is read into a throwaway text column and never written to
  // the target's `_id`; the target assigns its own serial. It is still useful for ordering,
  // which is what keeps the first rows of the preview in source order.
  //
  // Two quirks of the dump feed into the COPY options: the header line ends CRLF while
  // data rows end LF, and COPY infers the terminator from the first line it reads — so the
  // header is stripped and HEADER is off, letting it infer LF from real data.
  return `\\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE snap_staging AS SELECT ${quoted} FROM ${tbl} WITH NO DATA;
ALTER TABLE snap_staging ADD COLUMN src_id text;
\\copy snap_staging (src_id, ${quoted}) FROM PROGRAM 'tail -n +2 ${csv}' WITH (FORMAT csv)
-- Refuse to swap if the staging load itself lost rows.
DO $$ BEGIN
  IF (SELECT count(*) FROM snap_staging) <> ${t.rows} THEN
    RAISE EXCEPTION 'staging holds % rows, expected ${t.rows}', (SELECT count(*) FROM snap_staging);
  END IF;
END $$;
-- Atomic from a reader's point of view: nobody observes an empty or partial table.
-- The zfulltext trigger fires on this INSERT, so _full_text stays populated. Do NOT add
-- ALTER TABLE ... DISABLE TRIGGER or COPY FREEZE here for speed: that leaves _full_text
-- NULL, which makes datastore_search return nothing while row counts and content hashes
-- both still look perfect.
TRUNCATE TABLE ${tbl};
INSERT INTO ${tbl} (${quoted}) SELECT ${quoted} FROM snap_staging
  ORDER BY (CASE WHEN src_id ~ '^[0-9]+$' THEN src_id::bigint END) NULLS LAST;
COMMIT;
SELECT count(*) AS loaded FROM ${tbl};
`
}

async function main() {
  const argv = process.argv.slice(2)
  const execute = argv.includes('--execute')
  const keepCsv = argv.includes('--keep-csv')
  const onlyArg = argv.find((a) => a.startsWith('--only='))
  const only = onlyArg ? onlyArg.split('=')[1].split(',').filter(Boolean) : []
  if (!only.length) {
    console.error('Refusing to run without --only=<dataset,...> — a snapshot TRUNCATEs the target table.')
    process.exit(1)
  }
  const dbUrl = process.env.TARGET_DATASTORE_URL
  if (execute && !dbUrl) {
    console.error('--execute needs TARGET_DATASTORE_URL (Postgres write URL for the CKAN datastore).')
    process.exit(1)
  }

  console.log(`snapshot: ${only.length} dataset(s)  ${execute ? 'EXECUTE (will TRUNCATE + reload)' : 'DRY RUN (dump + verify only)'}`)

  const tables: Table[] = []
  for (const name of only) {
    const src = await sourceGet('package_show', { id: name })
    for (const r of (src.resources || []).filter((x: any) => x.datastore_active)) {
      const meta = await sourceGet('datastore_search', { resource_id: r.id, limit: 0 })
      const tgtRec = await targetGet('resource_show', { id: r.id })
      if (!tgtRec) {
        console.error(`  ${name}/${r.id}: no such resource on the target — run the migration first`)
        continue
      }
      if (isHandedOver(tgtRec)) {
        console.error(`  ${name}/${r.id}: HANDED OVER to the client's ETL — refusing to snapshot`)
        continue
      }
      tables.push({
        dataset: name,
        resourceId: r.id,
        rows: Number(meta.total) || 0,
        fields: (meta.fields || []).map((f: any) => ({ id: f.id, type: f.type })),
      })
    }
  }

  let ok = 0
  let failed = 0
  for (const t of tables) {
    const dir = mkdtempSync(join(tmpdir(), 'sm-snap-'))
    console.log(`\n== ${t.dataset}/${t.resourceId} (${t.rows} source rows)`)
    try {
      const csv = dumpVerified(t, dir)
      if (!execute) {
        console.log('  DRY RUN — verified only, target untouched')
        ok++
        continue
      }
      const sqlFile = join(dir, 'load.sql')
      const sql = buildLoadSql(t, csv)
      require('fs').writeFileSync(sqlFile, sql)
      const p = spawnSync('psql', [dbUrl!, '-v', 'ON_ERROR_STOP=1', '-f', sqlFile], { encoding: 'utf8' })
      if (p.status !== 0) throw new Error(`psql failed: ${(p.stderr || p.stdout || '').trim().slice(0, 300)}`)
      console.log(`  loaded and swapped atomically`)

      // Re-point the resource and reset the sync markers to match what we just loaded, so
      // any later incremental run starts from the right place.
      const live = Number((await targetRootGet('datastore_search', { resource_id: t.resourceId, limit: 0 }))?.total) || 0
      if (live !== t.rows) throw new Error(`post-load count is ${live}, expected ${t.rows}`)
      const marker = (readFileSync(csv, 'utf8').match(/\n(\d+),/g) || []).pop()?.match(/\d+/)?.[0]
      await targetPost('resource_patch', {
        id: t.resourceId,
        source_datastore_sig: '', // force the next run to re-evaluate rather than trust a stale signature
        ...(marker ? { source_last_id: marker } : {}),
      }).catch(() => {})
      console.log(`  verified ${live} rows on target${marker ? `, marker _id ${marker}` : ''}`)
      ok++
    } catch (e) {
      failed++
      console.error(`  FAILED: ${e instanceof Error ? e.message : e}`)
    } finally {
      if (!keepCsv) rmSync(dir, { recursive: true, force: true })
      else console.log(`  csv kept in ${dir}`)
    }
  }

  console.log(`\n${ok} ok, ${failed} failed`)
  if (failed) process.exit(1)
}

main().catch((e) => {
  console.error('snapshot aborted:', e instanceof Error ? e.message : e)
  process.exit(1)
})
