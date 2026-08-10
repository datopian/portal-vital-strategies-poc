// Migrate every dataset (with resources + metadata) from the source CKAN to
// PortalJS Cloud.
//
// RESOURCE ids are preserved verbatim (this target's resource_create accepts an
// explicit id), which is what the DataStore mirroring and /datastore/dump URLs are
// keyed on. PACKAGE ids are NOT: this tenant's scoped package_create rejects an
// explicit `id` ("The input field id was not expected") and assigns its own, so a
// dataset is matched across the two catalogs by its `name`/slug, and resources are
// attached using the id the target handed back.
//
// Resource files are re-hosted: download from source, then the 3-step upload
// flow (resource_upload → PUT presigned → resource_upload_finalize).

import {
  HAS_SOURCE_TOKEN,
  sourceGet,
  sourceSql,
  targetGet,
  targetPost,
  targetRootGet,
  targetRootPost,
  putBytes,
  targetDumpUrl,
  CkanError,
} from './ckan'
import { programmesFor } from './programmes'

type SrcResource = {
  id: string
  name?: string
  format?: string
  description?: string
  url?: string
  mimetype?: string
  datastore_active?: boolean
  last_modified?: string
  metadata_modified?: string
}
type DatastoreField = { id: string; type: string }
type SrcPackage = {
  id: string
  name: string
  title?: string
  private?: boolean
  metadata_modified?: string
  notes?: string
  license_id?: string
  author?: string
  author_email?: string
  maintainer?: string
  maintainer_email?: string
  version?: string
  organization?: { name?: string }
  tags?: { name?: string }[]
  groups?: { name?: string; title?: string }[]
  extras?: { key?: string; value?: string }[]
  resources?: SrcResource[]
}

export type DatasetResult = {
  name: string
  action: 'created' | 'updated' | 'skipped' | 'planned' | 'failed'
  resources?: { ok: number; failed: number }
  error?: string
}

// The source's own group titles, comma-joined. Read straight off the source package —
// package_show already includes groups, so this costs no extra request.
const sourceThemes = (p: SrcPackage): string =>
  (p.groups || [])
    .map((g) => g.title || g.name || '')
    .filter(Boolean)
    .join(', ')

// NOTE: no `id` — the scoped package_create rejects it (see the header). The patch
// path adds the TARGET's own id at the call site.
function packagePayload(p: SrcPackage) {
  return {
    name: p.name,
    title: p.title || p.name,
    owner_org: p.organization?.name, // scoped route resolves to the tenant org
    notes: p.notes || '',
    license_id: p.license_id || '',
    author: p.author || '',
    author_email: p.author_email || '',
    maintainer: p.maintainer || '',
    maintainer_email: p.maintainer_email || '',
    version: p.version || '',
    tags: (p.tags || []).map((t) => ({ name: t.name })).filter((t) => t.name),
    // Programme areas — the AUTHORED taxonomy from programmes.ts, not the source's own
    // groups (see the note at the top of that file). CKAN drops a group that doesn't
    // exist on the target WITHOUT erroring, so the runner creates them first.
    groups: programmesFor(p.name),
    extras: [
      ...(p.extras || [])
        .filter((e) => e.key && e.value != null)
        .map((e) => ({ key: e.key, value: e.value })),
      // The source's own group names, kept so replacing its taxonomy with the authored
      // one doesn't silently discard what the source recorded.
      ...(sourceThemes(p) ? [{ key: 'Source themes', value: sourceThemes(p) }] : []),
    ],
    // Mirror the source's visibility. This MUST track the source: 33 of the 115 source
    // datasets are private, and hardcoding false here would publish all of them.
    private: p.private === true,
    type: 'dataset',
  }
}

const isDatastoreDump = (url?: string) => /\/datastore\/dump\//.test(url || '')
const isDatastoreResource = (res: SrcResource) => res.datastore_active === true || isDatastoreDump(res.url)

// Marker stored on the TARGET resource once the client's ETL owns that table. CKAN
// returns resource extras as strings, so compare loosely.
export const HANDOVER_KEY = 'migration_handed_over'
export const isHandedOver = (rec: any): boolean => String(rec?.[HANDOVER_KEY] ?? '').toLowerCase() === 'true'

// Flip the handover marker for whole datasets. Run this the moment a table's ETL is
// repointed at the target — BEFORE the next scheduled sync, which would otherwise treat
// ETL-written rows as drift.
export async function setHandover(names: string[], on: boolean, execute: boolean): Promise<void> {
  for (const name of names) {
    const pkg = await targetGet('package_show', { id: name })
    if (!pkg) {
      console.error(`[handover] ${name}: not found on target`)
      continue
    }
    for (const r of pkg.resources || []) {
      const already = isHandedOver(r)
      if (already === on) {
        console.log(`[handover] ${name}/${r.id}: already ${on ? 'handed over' : 'active'} — unchanged`)
        continue
      }
      if (!execute) {
        console.log(`[handover] PLAN ${name}/${r.id}: ${on ? 'mark handed over' : 'return to sync'}`)
        continue
      }
      await targetPost('resource_patch', { id: r.id, [HANDOVER_KEY]: on ? 'true' : 'false' })
      const check = await targetGet('resource_show', { id: r.id })
      const ok = isHandedOver(check) === on
      console.log(`[handover] ${name}/${r.id}: ${on ? 'HANDED OVER' : 'returned to sync'}${ok ? '' : ' — VERIFY FAILED, marker did not stick'}`)
    }
  }
}

type ResourceOpts = {
  force?: boolean
  resume?: boolean
  update?: boolean
  batch: number
  readBatch: number
  maxRows?: number
  rebuildMax: number
  allowBigRebuild?: boolean
  deriveMarker?: boolean
  stats?: CatalogStats
}

const q = (id: string) => `"${id.replace(/"/g, '')}"`

// Rows a single datastore_search may return on the source (its ckan.datastore.search.rows_max;
// verified serving 30,000 in one call). Used to read an offset-paged table in one shot.
const SINGLE_PAGE_MAX = 30_000

// Floor for the adaptive write-chunk shrink. Below this the per-request overhead dominates
// so badly (332 rows/s at 1,000 versus 934 at 20,000) that failing loudly is better.
const MIN_WRITE_BATCH = 1000

type SourceProbe = { total: number; minId: number; maxId: number; unique: boolean; fields: DatastoreField[] }

// Row stats for MANY tables in one request. Every call to the source costs a round trip
// (~1s at best, tens of seconds for a wide scan), so asking 104 tables for their row
// count one at a time is the single most wasteful thing this script can do. UNION ALL
// collapses it: all 104 counts plus _id ranges came back in 7.9s in one request.
// Chunked so the SQL text stays a sane length.
const PROBE_CHUNK = 40

export type CatalogStats = Map<string, { total: number; minId: number; maxId: number; unique: boolean }>

export async function probeCatalog(resIds: string[]): Promise<CatalogStats> {
  const stats: CatalogStats = new Map()
  const dead: string[] = []

  // A UNION ALL fails atomically, so ONE bad table would otherwise cost the whole batch.
  // That is not hypothetical: `test-data-types` is flagged datastore_active on the source
  // but its table does not exist, and it blinded all 32 private tables in one go. Bisect
  // on failure so a phantom table costs only its own probe.
  const probeChunk = async (chunk: string[]): Promise<void> => {
    const sql = chunk
      .map((id) => `SELECT '${id}' AS r, count(*) AS c, min(_id) AS mn, max(_id) AS mx FROM ${q(id)}`)
      .join(' UNION ALL ')
    try {
      for (const rec of (await sourceSql(sql)).records || []) {
        const total = Number(rec.c) || 0
        const minId = Number(rec.mn) || 0
        const maxId = Number(rec.mx) || 0
        // A dense range proves _id is unique without a second (much heavier) query.
        stats.set(String(rec.r), { total, minId, maxId, unique: total > 0 && maxId - minId + 1 === total })
      }
    } catch (e) {
      if (chunk.length === 1) {
        dead.push(chunk[0])
        return
      }
      const mid = Math.floor(chunk.length / 2)
      await probeChunk(chunk.slice(0, mid))
      await probeChunk(chunk.slice(mid))
    }
  }

  for (let i = 0; i < resIds.length; i += PROBE_CHUNK) {
    await probeChunk(resIds.slice(i, i + PROBE_CHUNK))
  }
  if (dead.length) {
    console.warn(`[ds] ${dead.length} resource(s) are datastore_active on the source but have no table — they will be reported as failures, not silently skipped:`)
    for (const id of dead.slice(0, 10)) console.warn(`[ds]   ${id}`)
  }

  // Only the non-dense tables need the expensive DISTINCT check, and they batch too.
  const sparse = Array.from(stats.entries())
    .filter(([, s]) => !s.unique && s.total > 0)
    .map(([id]) => id)
  for (let i = 0; i < sparse.length; i += PROBE_CHUNK) {
    const chunk = sparse.slice(i, i + PROBE_CHUNK)
    const sql = chunk.map((id) => `SELECT '${id}' AS r, count(DISTINCT _id) AS d FROM ${q(id)}`).join(' UNION ALL ')
    try {
      for (const rec of (await sourceSql(sql)).records || []) {
        const s = stats.get(String(rec.r))
        if (s) s.unique = Number(rec.d) === s.total
      }
    } catch (e) {
      console.warn(`[ds] batched DISTINCT probe failed for ${chunk.length} table(s) (${e instanceof Error ? e.message.split('.')[0] : e})`)
    }
  }
  console.log(`[ds] probed ${stats.size}/${resIds.length} datastore table(s) in ${Math.ceil(resIds.length / PROBE_CHUNK) + Math.ceil(sparse.length / PROBE_CHUNK)} request(s)`)
  return stats
}

// Cheap source probe: field list, row total, _id range, and whether _id is UNIQUE.
// Uniqueness (not density) is what keyset paging needs, so a sparse-but-unique table
// — e.g. permit-inspections-schedule, 258,994 rows spanning _id 1..259,187 after
// source-side deletes — still gets the exact WHERE _id > marker path. min/max is one
// indexed aggregate (~1s even at 1.8M rows); the count(DISTINCT) fallback only runs
// for the sparse minority. If SQL is unavailable the table falls back to offset paging.
async function probeSource(res: SrcResource, cached?: CatalogStats): Promise<SourceProbe | null> {
  const meta = await sourceGet('datastore_search', { resource_id: res.id, limit: 0 })
  const fields: DatastoreField[] = (meta.fields || [])
    .filter((f: any) => f.id !== '_id') // CKAN auto-generates the _id column
    .map((f: any) => ({ id: f.id, type: f.type }))
  if (!fields.length) return null
  const total = Number(meta.total) || 0

  // Already covered by the batched catalog probe → no further source round trips.
  const hit = cached?.get(res.id)
  if (hit) return { total: hit.total || total, minId: hit.minId, maxId: hit.maxId, unique: hit.unique, fields }

  let minId = 0
  let maxId = 0
  let unique = false
  try {
    const agg = (
      await sourceGet('datastore_search_sql', {
        sql: `SELECT count(*) AS c, min(_id) AS mn, max(_id) AS mx FROM ${q(res.id)}`,
      })
    ).records?.[0]
    const c = Number(agg?.c) || total
    minId = Number(agg?.mn) || 0
    maxId = Number(agg?.mx) || 0
    // Dense range ⇒ unique, no second query needed.
    unique = c > 0 && maxId - minId + 1 === c
    if (!unique && c > 0) {
      const d = (await sourceGet('datastore_search_sql', { sql: `SELECT count(DISTINCT _id) AS d FROM ${q(res.id)}` })).records?.[0]
      unique = Number(d?.d) === c
    }
  } catch (e) {
    console.warn(`[ds]     datastore ${res.id}: _id probe failed (${e instanceof Error ? e.message.split('.')[0] : e}) — offset paging`)
  }
  return { total, minId, maxId, unique, fields }
}

// Recover a keyset marker for a table whose marker was never stored (ingested by an
// older script version, or whose resource_patch failed). The target holds the first
// `count` source rows in _id order — both paging strategies load ascending — so the
// marker is the _id of the count-th row. One indexed query (~1s at 1.8M rows).
//
// Only sound when the source's _id range still starts at the beginning. On a rolling
// window (police-calls-for-service currently starts at _id 155,752) the target keeps
// rows the source has since dropped, so the count-th CURRENT row sits too far along
// and the rows in between would be skipped for good — with the row totals still
// matching afterwards, hiding it. Those tables are gated behind --derive-marker.
async function deriveMarker(resId: string, count: number): Promise<number> {
  const r = (
    await sourceGet('datastore_search_sql', {
      sql: `SELECT max(_id) AS m FROM (SELECT _id FROM ${q(resId)} ORDER BY _id ASC LIMIT ${count}) s`,
    })
  ).records?.[0]
  return Number(r?.m) || 0
}

// Source schema grew a column → add it to the target table, otherwise the next
// append fails on an unknown field. datastore_create on an existing resource ALTERs
// the table (existing columns are left alone). Non-fatal.
async function ensureFields(resId: string, fields: DatastoreField[], existingDs: any) {
  const have = new Set((existingDs?.fields || []).map((f: any) => f.id))
  const missing = fields.filter((f) => !have.has(f.id))
  if (!missing.length) return
  console.log(`[ds]     datastore ${resId}: adding column(s) ${missing.map((f) => f.id).join(', ')}`)
  await targetRootPost('datastore_create', { resource_id: resId, fields, force: true }).catch((e) =>
    console.warn(`[ds]     datastore ${resId}: could not add columns (${e instanceof Error ? e.message : e})`)
  )
}

// Mirror a source DataStore table into the target's DataStore so the target serves
// its own /datastore/dump/<id> (1:1 with vital-healthdata.org). The DataStore API
// lives on the unscoped target root; resource ids are preserved, so calls keyed by
// resource_id resolve there.
//
// APPEND-ONLY BY DEFAULT. A full re-ingest of this catalog takes >24h, so a table
// is never dropped implicitly: when the source has changed, only the rows the target
// is missing are fetched (keyset from the stored/derived _id marker). Rebuilds are
// capped by --rebuild-max (default 50k rows) and need --allow-big-rebuild above it.
async function ingestDatastore(res: SrcResource, existingRec: any, opts: ResourceOpts, stats?: CatalogStats): Promise<boolean> {
  // HANDED OVER: the client's ETL now writes this table directly. Our sync state
  // (source_last_id / source_datastore_sig) no longer describes reality, so an append
  // would duplicate rows and — worse — a target-ahead or --force rebuild would
  // datastore_delete the client's fresh data and refill it from the stale source.
  // Never touch a handed-over table again; only `handover --unset` re-enables it.
  if (isHandedOver(existingRec)) {
    console.log(`[ds]     datastore ${res.id}: HANDED OVER to the client's ETL — skipped (no read, no write)`)
    return true
  }

  const probe = await probeSource(res, stats)
  if (!probe) {
    console.warn(`[ds]   datastore ${res.id} exposes no fields — skipped`)
    return false
  }
  const { fields } = probe
  const srcTotal = probe.total
  const target = opts.maxRows ? Math.min(srcTotal, opts.maxRows) : srcTotal

  // Change-detection signature: the source resource's modified timestamp plus the
  // row total. Stored on the target resource after a successful load; the signature
  // is written LAST, so a run that dies mid-load leaves the old one → retried.
  const sig = `${res.last_modified || res.metadata_modified || ''}#${target}`

  const existingDs = await targetRootGet('datastore_search', { resource_id: res.id, limit: 0 })
  const existingTotal = Number(existingDs?.total) || 0

  // Skip only when the signature MATCHES and the rows are actually there. (The old
  // fast path skipped on the mere presence of a signature, so a changed table was
  // never re-visited — the probe above is ~1-2s, cheap enough to always compare.)
  if (!opts.force && existingRec?.source_datastore_sig === sig && existingTotal >= target) {
    console.log(`[ds]     datastore ${res.id}: unchanged (${sig}) — skipped`)
    return true
  }

  // Keyset (WHERE _id > marker) is an index seek that stays fast at any depth, and is
  // exact whenever _id is unique. OFFSET reads by position — correct for non-unique
  // _id (e.g. 711 rows spanning _id 1..298, where keyset would skip rows) but it
  // scans O(offset) per page and crawls on deep tables.
  const useKeyset = probe.unique
  if (!useKeyset && target > SINGLE_PAGE_MAX) {
    console.warn(
      `[ds]     datastore ${res.id}: ${target} rows with non-unique _id — needs ${Math.ceil(target / SINGLE_PAGE_MAX)} ` +
        `offset pages, whose row order is not guaranteed stable; row count may end up short or over`
    )
  }

  const fresh = !existingDs
  const targetAhead = existingTotal > target
  const rebuildAllowed = fresh || existingTotal === 0 || target <= opts.rebuildMax || !!opts.allowBigRebuild
  // A non-unique _id table has no reliable marker: appending by OFFSET assumes the
  // already-loaded prefix never shifted, which a source-side delete breaks (rows get
  // skipped or duplicated). Such tables are small in this catalog, so when one changes
  // the honest fix is a reload — still bounded by --rebuild-max, so a big one falls
  // through to the append path with the warning below rather than costing hours.
  const needsReload = !probe.unique && existingTotal > 0

  if (fresh) {
    await targetRootPost('datastore_create', { resource_id: res.id, fields, force: true })
  } else if ((opts.force || targetAhead || needsReload) && rebuildAllowed) {
    const why = targetAhead ? ' (target ahead of source)' : needsReload ? ' (non-unique _id — no safe append)' : ' (--force)'
    console.warn(`[ds]     datastore ${res.id}: rebuilding ${existingTotal} → ${target} rows${why}`)
    await targetRootPost('datastore_delete', { resource_id: res.id, force: true }).catch(() => {})
    await targetRootPost('datastore_create', { resource_id: res.id, fields, force: true })
  } else if (targetAhead) {
    // Rows vanished at source (or duplicates got in). Repairing means a full reload,
    // which for a big table costs hours — refuse and report instead of silently doing it.
    console.error(
      `[ds]     datastore ${res.id}: target ${existingTotal} > source ${target} — drifted, NOT rebuilding ` +
        `(${target} rows > --rebuild-max=${opts.rebuildMax}); re-run with --only=<dataset> --allow-big-rebuild to reload`
    )
    return false
  } else {
    if (opts.force || needsReload) {
      console.warn(
        `[ds]     datastore ${res.id}: reload skipped (${target} rows > --rebuild-max=${opts.rebuildMax}) — appending missing rows instead` +
          (needsReload ? ' (non-unique _id: offset append may skip rows if the source deleted any)' : '')
      )
    }
    await ensureFields(res.id, fields, existingDs)
  }

  const rebuilt = fresh || ((opts.force || targetAhead || needsReload) && rebuildAllowed)
  let loaded = rebuilt ? 0 : existingTotal
  let lastId = 0
  if (!rebuilt && useKeyset && loaded > 0) {
    lastId = Number(existingRec?.source_last_id) || 0
    // The marker is stored just AFTER the rows it describes, so a run killed in that window
    // leaves it behind the data. Appending from a stale marker re-inserts a whole chunk.
    // source_rows is written in the same patch, so a disagreement with the live target count
    // proves the marker cannot be trusted.
    const storedRows = Number(existingRec?.source_rows) || 0
    if (lastId && storedRows && storedRows !== loaded) {
      const headIntact = probe.minId <= 1
      if (useKeyset && (headIntact || opts.deriveMarker)) {
        const derived = await deriveMarker(res.id, loaded)
        console.warn(
          `[ds]     datastore ${res.id}: stored marker describes ${storedRows} rows but the target holds ${loaded} — ` +
            `re-deriving from the live count (_id ${derived} instead of ${lastId}) to avoid duplicating a chunk`
        )
        lastId = derived
      } else {
        console.error(
          `[ds]     datastore ${res.id}: stored marker describes ${storedRows} rows but the target holds ${loaded}, and the ` +
            `source range starts at _id ${probe.minId} so it cannot be safely re-derived — skipped. Reload it with ` +
            `--only=<dataset> --force --allow-big-rebuild, or snapshot.ts, either of which is exact`
        )
        return false
      }
    }
    if (!lastId) {
      // headIntact: the source still starts where it did, so the count-th row really is
      // the last one ingested. Otherwise derivation can silently skip rows (see above).
      const headIntact = probe.minId <= 1
      if (!headIntact && !opts.deriveMarker) {
        console.error(
          `[ds]     datastore ${res.id}: no stored _id marker and the source range starts at _id ${probe.minId} ` +
            `(rows dropped at the head), so a derived marker could skip rows — skipped. Re-run with --derive-marker ` +
            `to accept that, or --only=<dataset> --allow-big-rebuild for an exact reload of ${target} rows`
        )
        return false
      }
      lastId = await deriveMarker(res.id, loaded)
      console.log(
        `[ds]     datastore ${res.id}: no stored marker — derived _id ${lastId} from ${loaded} target rows` +
          (headIntact ? '' : ` (--derive-marker; source head starts at _id ${probe.minId}, rows may be missed)`)
      )
    }
    // Marker recovery failed (SQL error / empty result). Keyset-appending from 0 onto a
    // populated table would DUPLICATE every row, so bail out and leave the table alone.
    if (!lastId) {
      console.error(`[ds]     datastore ${res.id}: cannot establish an _id marker for ${loaded} existing rows — skipped (no append, no rebuild)`)
      return false
    }
  } else if (useKeyset) {
    // Fresh load: the keyset predicate is strictly `_id > lastId`, so starting at 0 would
    // silently drop a row whose _id IS 0 — and these tables do have them (this catalog's
    // _id is often source data, not CKAN's 1-based serial: web-analytics runs
    // [0, 1, 19392014, ...]). The table would then never reach its row count, stay
    // unsigned, and be retried forever. Start one below the real minimum instead.
    lastId = probe.minId - 1
  }
  if (loaded > 0) {
    const verb = loaded >= target ? 'checking for rows after' : 'appending from'
    console.log(`[ds]     datastore ${res.id}: ${verb} ${useKeyset ? `_id ${lastId}` : `offset ${loaded}`} (${loaded}/${target})`)
  }

  // Both read and write are wrapped: a transient failure retries the page rather than
  // aborting the table; the stall guard bounds a genuinely stuck table.
  let stalls = 0
  // Keyset drains until a page comes back empty rather than stopping at the row count:
  // when the source both deleted and added rows the totals can match while rows past
  // the marker are still missing, and a count-bounded loop would silently skip them.
  while (useKeyset ? !opts.maxRows || loaded < target : loaded < target) {
    let advanced = false
    try {
      let rows: any[]
      if (useKeyset) {
        // Keyset by _id — advances only after a committed upsert, so a retry never skips.
        // Read wide (readBatch), write in smaller chunks: a source round trip is the
        // expensive unit, and a bigger page amortises it — 30,000 rows read at 3,600
        // rows/s versus 1,190 rows/s at 5,000, measured. Writes stay at `batch` so the
        // upsert payload stays modest.
        const limit = opts.maxRows ? Math.min(opts.readBatch, target - loaded) : opts.readBatch
        const sql = `SELECT * FROM ${q(res.id)} WHERE _id > ${lastId} ORDER BY _id ASC LIMIT ${limit}`
        rows = (await sourceSql(sql)).records || []
      } else {
        // Offset by position, for tables whose _id can't drive a keyset. ORDER BY _id
        // is not a total order there — 15 tables in this catalog have _id all-NULL or
        // duplicated (it's a data column, not CKAN's serial) — and Postgres breaks ties
        // arbitrarily, so a MULTI-page offset read can repeat or skip rows. Hence one
        // page as wide as the table whenever it fits under the source's row cap.
        const page = await sourceGet('datastore_search', {
          resource_id: res.id,
          limit: Math.min(Math.max(opts.readBatch, SINGLE_PAGE_MAX), target - loaded),
          offset: loaded,
          sort: '_id asc',
        })
        rows = page.records || []
      }
      if (!rows.length) break
      const strip = (row: any) => {
        const { _id, _full_text, ...rest } = row // drop CKAN internal columns
        return rest
      }
      if (useKeyset) {
        // Write the page in `batch`-sized chunks, recording the position after each
        // COMMITTED chunk. datastore_upsert is atomic per call, so a chunk either lands
        // whole or not at all — but the rows land BEFORE the marker is stored, and if the
        // process dies in that gap the rows are in while the marker still points at the
        // previous chunk. A later resume then re-reads and re-inserts that chunk.
        //
        // That is not hypothetical: an interrupted run left this table at 300,000 rows with
        // a marker describing 280,000, and the resume duplicated 20,000 rows — while the
        // row count looked plausible enough to stamp a signature.
        //
        // Two mitigations, since the write cannot be made atomic with the marker:
        //   - store the row count alongside the marker, so a resume can DETECT staleness
        //     (see the resume path above) instead of trusting a stale cursor;
        //   - never swallow a failed marker write. Continuing to insert with an unrecorded
        //     position is what turns a crash into duplicates.
        let i = 0
        let chunk = opts.batch
        while (i < rows.length) {
          const slice = rows.slice(i, i + chunk)
          try {
            // force:true — CKAN flags a resource's datastore table read-only unless the
            // resource url_type is 'datastore'; force allows the write regardless.
            await targetRootPost('datastore_upsert', { resource_id: res.id, method: 'insert', records: slice.map(strip), force: true }, 8)
          } catch (e) {
            // Big chunks are much faster (measured 934 rows/s at 20k versus 332 at 1k),
            // but a wide table's payload can be too large for the server to accept. Halve
            // and retry rather than failing the table; nothing was committed.
            if (chunk > MIN_WRITE_BATCH) {
              chunk = Math.max(MIN_WRITE_BATCH, Math.floor(chunk / 2))
              console.warn(`[ds]     datastore ${res.id}: upsert of ${slice.length} rows failed, retrying at ${chunk}/chunk`)
              continue
            }
            throw e
          }
          i += slice.length
          lastId = Number(slice[slice.length - 1]._id)
          loaded += slice.length
          // Marker AND row count in one patch, so the pair is always self-consistent.
          try {
            await targetPost('resource_patch', { id: res.id, source_last_id: String(lastId), source_rows: String(loaded) })
          } catch (e) {
            throw new Error(
              `committed ${loaded} rows but could not record the resume position (${e instanceof Error ? e.message.slice(0, 120) : e}) — ` +
                `stopping so a later resume cannot duplicate them`
            )
          }
        }
      } else {
        const records = rows.map(strip)
        await targetRootPost('datastore_upsert', { resource_id: res.id, method: 'insert', records, force: true }, 8)
        // Trust the live target count so a partial commit self-corrects the offset.
        const now = Number((await targetRootGet('datastore_search', { resource_id: res.id, limit: 0 }))?.total) || 0
        loaded = now > loaded ? now : loaded + records.length
      }
      advanced = true
      console.log(`[ds]     datastore ${res.id}: ${loaded}/${target} rows${useKeyset ? ` (≤_id ${lastId})` : ''}`)
    } catch (e) {
      console.warn(`[ds]     datastore ${res.id}: page at ${loaded} failed (${e instanceof Error ? e.message.split('.')[0] : e}); retrying`)
    }
    if (!advanced && ++stalls >= 25) throw new Error(`datastore ingest stalled at ${loaded}/${target} rows`)
    if (advanced) stalls = 0
  }

  // Point the resource at the target's own dump (mirroring the source shape) and stamp
  // the sync signature so the next run can skip an unchanged table. The signature is
  // only stamped when the row target was actually reached — a short load (source page
  // ran dry early) must stay unsigned so the next run picks it up again. The marker is
  // kept either way, and only for keyset tables (it is meaningless for non-unique _id).
  // Only an EXACT match may be signed. `>=` used to sign an over-full table, which is how a
  // duplicated chunk got marked "synced" and would then have been skipped by every later run.
  const complete = loaded === target
  const patch: Record<string, string> = { id: res.id, url: targetDumpUrl(res.id) }
  if (complete) patch.source_datastore_sig = sig
  if (useKeyset && lastId > 0) patch.source_last_id = String(lastId)
  patch.source_rows = String(loaded)
  await targetPost('resource_patch', patch).catch(() => {})
  if (loaded > target) {
    console.error(
      `[ds]     datastore ${res.id}: DUPLICATES — target holds ${loaded} rows, source has ${target} (+${loaded - target}). ` +
        `Left unsigned. Reload with --only=<dataset> --force --allow-big-rebuild, or snapshot.ts`
    )
    return false
  }
  if (!complete) console.warn(`[ds]     datastore ${res.id}: incomplete (${loaded}/${target}) — left unsigned, next run retries`)
  return complete
}

// Create-or-refresh one resource. DataStore-backed resources are mirrored into the
// target DataStore (see ingestDatastore); plain file resources are re-hosted:
// download from source, then the 3-step upload flow. Idempotent throughout.
async function migrateResource(pkgId: string, res: SrcResource, opts: ResourceOpts): Promise<boolean> {
  const filename = (res.name || res.url?.split('/').pop() || res.id).slice(0, 100)

  // DataStore-backed resource → mirror its table into the target DataStore.
  if (isDatastoreResource(res)) {
    // Ensure the resource record exists first (datastore_create needs the FK).
    const existingRec = await targetGet('resource_show', { id: res.id })
    // Checked here as well as inside ingestDatastore: this path must not even create or
    // patch a record for a table the client's ETL owns.
    if (isHandedOver(existingRec)) {
      console.log(`[ds]   resource ${res.id}: HANDED OVER — skipped`)
      return true
    }
    if (!existingRec) {
      await targetPost(
        'resource_create',
        {
          id: res.id,
          package_id: pkgId,
          name: res.name || res.id,
          format: res.format || '',
          description: res.description || '',
          url: res.url || '',
        },
        2
      )
    }
    try {
      return await ingestDatastore(res, existingRec, opts, opts.stats)
    } catch (e) {
      console.warn(`[ds]   datastore ${res.id} ingest failed (${e instanceof Error ? e.message.split(':').slice(0, 2).join(':') : e}); record left pointing at source`)
      return false
    }
  }

  // Idempotent: if this resource already has a re-hosted file on the target, skip
  // the (slow) re-download+upload. Lets a --force retry fill only the gaps.
  const existingRes = await targetGet('resource_show', { id: res.id })
  if (existingRes && (Number(existingRes.size) > 0 || /blob\./.test(existingRes.url || ''))) {
    return true
  }
  try {
    await targetPost('resource_create', {
      id: res.id, // preserved
      package_id: pkgId,
      name: res.name || res.id,
      format: res.format || '',
      description: res.description || '',
      url: res.url || '',
    })
  } catch (e) {
    // Already exists on a re-run → fine, fall through to re-upload.
    if (!(e instanceof CkanError && /already exists|exists/i.test(String(e.detail)))) throw e
  }

  if (!res.url) {
    console.warn(`[ds]   resource ${res.id} has no url — record created, no file uploaded`)
    return false
  }
  // Download from source.
  const dl = await fetch(res.url)
  if (!dl.ok) {
    console.warn(`[ds]   resource ${res.id} download failed (HTTP ${dl.status}) — kept source url`)
    return false
  }
  const bytes = await dl.arrayBuffer()
  // Step 1: presigned URL.
  const up = await targetPost('resource_upload', { id: res.id, filename })
  // Step 2: PUT bytes.
  await putBytes(up.presigned_url, bytes, res.mimetype || dl.headers.get('content-type') || '')
  // Step 3: finalize (writes url/size/format/mimetype).
  await targetPost('resource_upload_finalize', { id: res.id })
  return true
}

export async function migrateDatasets(opts: {
  execute: boolean
  limit?: number
  force?: boolean
  resume?: boolean
  update?: boolean
  only?: string[]
  skip?: string[]
  batch?: number
  readBatch?: number
  maxRows?: number
  rebuildMax?: number
  allowBigRebuild?: boolean
  deriveMarker?: boolean
}): Promise<DatasetResult[]> {
  const resOpts: ResourceOpts = {
    force: opts.force,
    resume: opts.resume,
    update: opts.update,
    batch: opts.batch ?? 20_000,
    readBatch: opts.readBatch ?? 30_000,
    maxRows: opts.maxRows,
    rebuildMax: opts.rebuildMax ?? 50_000,
    allowBigRebuild: opts.allowBigRebuild,
    deriveMarker: opts.deriveMarker,
  }
  // include_private is what surfaces the client's private datasets — the token alone does
  // NOT change the result set. Without both, package_search quietly returns only the 82
  // public datasets of 115 and the run migrates a subset with no error at all.
  if (!HAS_SOURCE_TOKEN) {
    console.warn('[ds] WARNING: no SOURCE_CKAN_TOKEN — private source datasets are invisible and will NOT be migrated')
  }
  const search = await sourceGet('package_search', { rows: 1000, include_private: 'true' })
  let pkgs: SrcPackage[] = search.results
  if (opts.only?.length) pkgs = pkgs.filter((p) => opts.only!.includes(p.name))
  // Exclude named datasets. The scheduled run uses this to keep the incremental sync going
  // for the whole catalogue while leaving deliberately-excluded datasets alone — an
  // unattended cron must never start a multi-hour ingest nobody signed off on.
  if (opts.skip?.length) {
    const before = pkgs.length
    pkgs = pkgs.filter((p) => !opts.skip!.includes(p.name))
    if (before !== pkgs.length) console.log(`[ds] skipping ${before - pkgs.length} dataset(s) by --skip: ${opts.skip.join(', ')}`)
  }
  if (opts.limit) pkgs = pkgs.slice(0, opts.limit)
  // Defer the large datasets to the end. The source DataStore API is slow (tens of
  // seconds per deep page), so any big table ingested early blocks the ~60 tiny
  // tables behind it for hours. Doing the big ones last means every small dataset
  // finishes first; the big ones take whatever time remains (fully resumable).
  const DEFER_LAST = new Set([
    'temp', // 1.8M rows
    'water-usage', // 1.3M
    'police-calls-for-service', // several ~130k tables
    'fire-calls-for-service', // 186k
    'police-incidents', // 164k
    'maximum-allowable-rents', // 36k + 5k
  ])
  pkgs = [...pkgs.filter((p) => !DEFER_LAST.has(p.name)), ...pkgs.filter((p) => DEFER_LAST.has(p.name))]
  console.log(`\n[ds] ${pkgs.length} source datasets (of ${search.count})`)

  // One batched probe up front, instead of 2-3 source round trips per table inside the
  // loop. Skipped on a dry run (no ingest happens) and when nothing will be ingested.
  if (opts.execute) {
    const dsIds = pkgs.flatMap((p) => (p.resources || []).filter(isDatastoreResource).map((r) => r.id))
    if (dsIds.length) resOpts.stats = await probeCatalog(dsIds)
  }
  const results: DatasetResult[] = []

  for (const p of pkgs) {
    const existing = await targetGet('package_show', { id: p.name })
    try {
      if (!opts.execute) {
        results.push({ name: p.name, action: 'planned' })
        console.log(`[ds] PLAN   ${p.name}  (${(p.resources || []).length} resources)`)
        continue
      }
      if (existing && !opts.force && !opts.resume && !opts.update) {
        // Incremental: only re-migrate when the source was modified more recently
        // than what's on the target. CKAN timestamps are ISO 8601, so a string
        // comparison is chronological. Skips the (slow) resource re-upload for
        // anything unchanged since the last sync.
        const srcMod = p.metadata_modified || ''
        const tgtMod = existing.metadata_modified || ''
        if (!srcMod || (tgtMod && srcMod <= tgtMod)) {
          results.push({ name: p.name, action: 'skipped' })
          console.log(`[ds] skip   ${p.name} (up-to-date: src ${srcMod || '?'} <= target ${tgtMod || '?'})`)
          continue
        }
        console.log(`[ds] stale  ${p.name} (src ${srcMod} > target ${tgtMod}) — updating`)
      }
      // The target assigns its own package id, so capture it: resources are attached
      // with `package_id`, and the source id is meaningless on this target.
      let targetPkgId: string
      if (existing) {
        // package_patch (not package_update) so the existing resource list is
        // never dropped mid-refresh; resources are synced separately below.
        await targetPost('package_patch', { id: existing.id, ...packagePayload(p) })
        targetPkgId = existing.id
        console.log(`[ds] update ${p.name}`)
      } else {
        const created = await targetPost('package_create', packagePayload(p))
        targetPkgId = created?.id
        if (!targetPkgId) throw new Error('package_create returned no id')
        console.log(`[ds] create ${p.name} (target id ${targetPkgId})`)
      }
      let ok = 0
      let failed = 0
      for (const res of p.resources || []) {
        try {
          ;(await migrateResource(targetPkgId, res, resOpts)) ? ok++ : failed++
        } catch (e) {
          failed++
          console.error(`[ds]   resource ${res.id} FAILED: ${e instanceof Error ? e.message : e}`)
        }
      }
      results.push({ name: p.name, action: existing ? 'updated' : 'created', resources: { ok, failed } })
      console.log(`[ds]   resources: ${ok} uploaded, ${failed} failed`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      results.push({ name: p.name, action: 'failed', error: msg })
      console.error(`[ds] FAILED ${p.name}: ${msg}`)
    }
  }
  return results
}
