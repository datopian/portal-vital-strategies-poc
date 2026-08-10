// Convert the migrated catalog from DataStore-backed resources to plain CSV FILES.
//
// Why this exists: the ETL inherited from portal-santa-monica mirrors DataStore tables
// and repoints each resource at the target's /datastore/dump/<id>. That means the
// DataStore *is* the storage — nothing is uploaded, and every download link depends on
// a live table. This portal is a demonstration and wants CSV files instead, so this
// mode:
//
//   1. exports each CSV resource's rows from the TARGET DataStore into a CSV file,
//   2. uploads that file to the resource (url_type becomes `upload`),
//   3. drops the DataStore table,
//   4. deletes non-CSV resources (the two GeoJSONs), which are unwanted and are also
//      broken at the source (HTTP 500).
//
// The rows are read from the TARGET, not the source, deliberately: the target's tables
// were already verified row-identical to the source, and the source's own file endpoints
// return 500 for every upload — so the target is both the safer and the only reliable
// place to get these bytes.
//
// Row cap: files may be PARTIAL. A demo does not need 2.4M rows, and a browser cannot
// preview them anyway. Tables at or under KEEP_WHOLE rows are exported complete;
// anything larger is truncated to --max-rows and the truncation is recorded on the
// resource description so the file never silently misrepresents the dataset.

import { targetGet, targetPost, targetRootGet, targetRootPost, putBytes } from './ckan'

const KEEP_WHOLE = 100_000

export type FileResult = {
  dataset: string
  resource: string
  action: 'uploaded' | 'deleted' | 'skipped' | 'would-upload' | 'would-delete' | 'failed'
  rows?: number
  truncated?: boolean
  error?: string
}

// Minimal RFC4180 CSV escaping: quote when the value contains a comma, quote or newline,
// and double any embedded quotes.
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  const s = String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// Page every row out of a DataStore table and render CSV. `_id` and `_full_text` are
// CKAN bookkeeping columns, not data, so they are dropped from the export.
async function exportCsv(
  resourceId: string,
  cap: number
): Promise<{ csv: string; rows: number; truncated: boolean; total: number }> {
  const head = await targetRootGet('datastore_search', { resource_id: resourceId, limit: 0 })
  const total = Number(head?.total) || 0
  const cols: string[] = (head?.fields || [])
    .map((f: { id: string }) => f.id)
    .filter((id: string) => id !== '_id' && id !== '_full_text')

  const want = total > KEEP_WHOLE ? Math.min(cap, total) : total
  const lines: string[] = [cols.map(csvCell).join(',')]
  const PAGE = 10_000
  let fetched = 0
  while (fetched < want) {
    const limit = Math.min(PAGE, want - fetched)
    const page = await targetRootGet('datastore_search', {
      resource_id: resourceId,
      limit,
      offset: fetched,
    })
    const records: Record<string, unknown>[] = page?.records || []
    if (!records.length) break
    for (const rec of records) lines.push(cols.map((c) => csvCell(rec[c])).join(','))
    fetched += records.length
    if (fetched % 100_000 === 0) console.log(`      exported ${fetched}/${want} rows`)
  }
  return { csv: lines.join('\n') + '\n', rows: fetched, truncated: fetched < total, total }
}

export async function materializeCsvFiles(opts: {
  execute: boolean
  only?: string[]
  maxRows?: number
}): Promise<FileResult[]> {
  const cap = opts.maxRows ?? 50_000
  const names = opts.only ?? []
  if (!names.length) throw new Error('files mode needs --only=<dataset,...>')
  console.log(`\n[files] ${names.length} dataset(s); tables over ${KEEP_WHOLE} rows truncated to ${cap}`)
  const results: FileResult[] = []

  for (const name of names) {
    const pkg = await targetGet('package_show', { id: name })
    if (!pkg) {
      console.warn(`[files] MISSING ${name}`)
      continue
    }
    console.log(`\n[files] ${name}`)
    for (const res of pkg.resources || []) {
      const fmt = String(res.format || '').toUpperCase()
      const label = res.name || res.id

      // Non-CSV resources are not wanted in this portal.
      if (fmt !== 'CSV') {
        if (!opts.execute) {
          results.push({ dataset: name, resource: label, action: 'would-delete' })
          console.log(`   PLAN delete non-CSV  ${label} (${fmt})`)
          continue
        }
        try {
          await targetPost('resource_delete', { id: res.id })
          results.push({ dataset: name, resource: label, action: 'deleted' })
          console.log(`   deleted non-CSV      ${label} (${fmt})`)
        } catch (e) {
          const error = e instanceof Error ? e.message : String(e)
          results.push({ dataset: name, resource: label, action: 'failed', error })
          console.error(`   FAILED delete        ${label}: ${error}`)
        }
        continue
      }

      if (!res.datastore_active) {
        results.push({ dataset: name, resource: label, action: 'skipped' })
        console.log(`   skip (no table)      ${label}`)
        continue
      }

      if (!opts.execute) {
        const head = await targetRootGet('datastore_search', { resource_id: res.id, limit: 0 })
        const total = Number(head?.total) || 0
        const rows = total > KEEP_WHOLE ? Math.min(cap, total) : total
        results.push({ dataset: name, resource: label, action: 'would-upload', rows, truncated: rows < total })
        console.log(`   PLAN upload CSV      ${label}: ${rows}/${total} rows${rows < total ? ' (TRUNCATED)' : ''}`)
        continue
      }

      try {
        const { csv, rows, truncated, total } = await exportCsv(res.id, cap)
        const filename = `${String(label).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || res.id}.csv`
        const bytes = new TextEncoder().encode(csv)

        const up = await targetPost('resource_upload', { id: res.id, filename })
        await putBytes(up.presigned_url, bytes.buffer as ArrayBuffer, 'text/csv')
        await targetPost('resource_upload_finalize', { id: res.id })

        // Truncation must be visible on the resource itself, not just in this log.
        if (truncated) {
          const note = `Demonstration extract: first ${rows.toLocaleString()} of ${total.toLocaleString()} rows.`
          const existing = String(res.description || '').replace(/\s*Demonstration extract:[^\n]*/g, '').trim()
          await targetPost('resource_patch', {
            id: res.id,
            description: existing ? `${existing}\n\n${note}` : note,
          })
        }

        // Drop the table last: until the upload finalizes, it is the only copy.
        await targetRootPost('datastore_delete', { resource_id: res.id, force: true })

        results.push({ dataset: name, resource: label, action: 'uploaded', rows, truncated })
        console.log(
          `   uploaded CSV         ${label}: ${rows}/${total} rows` +
            `${truncated ? ' (TRUNCATED)' : ''}, ${(bytes.length / 1024).toFixed(0)} KB, table dropped`
        )
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e)
        results.push({ dataset: name, resource: label, action: 'failed', error })
        console.error(`   FAILED               ${label}: ${error}`)
      }
    }
  }
  return results
}
