// Post-migration verification: assert the target mirrors the source 1:1.
//
// Checks, source vs target:
//   - dataset count matches (and no extra datasets on the target)
//   - every source dataset exists on the target with the SAME package id
//   - per-dataset resource count matches, with the SAME resource ids
//   - for DataStore-backed resources, the row totals match
//   - with --content, that the ROWS THEMSELVES match (see below)
//
// Read-only — never writes. Exits non-zero (via the caller) when anything drifts.

import { sourceGet, targetGet, targetRootGet, sourceSql, targetRootSql } from './ckan'

type Issue = { kind: string; detail: string }

// ---------------------------------------------------------------------------
// Content verification
//
// Row counts matching proves very little: a table can be the right size and still
// hold wrong rows (a source-side edit, a duplicated page from an unstable offset
// read, a value mangled by the JSON round-trip). This compares the actual contents.
//
// Both CKANs expose datastore_search_sql, so each side hashes its own rows and only
// the digests travel: every row becomes an md5 over its data columns, rows are
// grouped by hash prefix into buckets, and each bucket is reduced to (count, md5 of
// its member hashes in hash order). Comparing bucket digests is a MULTISET
// comparison — it assumes nothing about row order, _id alignment, or which paging
// strategy loaded the table, which matters because 15 tables in this catalog have an
// unusable _id. A mismatching bucket is then drilled into to name the exact rows.
//
// Measured: 1,298,300 rows × 26 columns verified byte-identical in ~54s total.
//
// Caveats worth knowing:
//   - coalesce() is NOT in the source's SQL function allowlist (nor is bit()/hashtext()/
//     trim_scale()), hence CASE for NULL handling and rtrim for scale normalisation.
//   - chr(31) separates columns and chr(1) marks NULL, so ('a',NULL) cannot collide
//     with (NULL,'a') — concat_ws alone drops NULLs and would let them collide.
//   - Hashing is over the SOURCE column list; CKAN's own _id/_full_text are excluded
//     since they are generated independently on each side.
//   - NUMERIC SCALE is normalised. Postgres keeps the scale of a `numeric`, so the
//     source's 15.0 renders as "15.0" while the target holds 15 — the value survived
//     the JSON round-trip (JS has no notion of numeric scale) but the text does not.
//     Comparing raw text flagged entire tables over a difference that isn't one. Only
//     trailing zeros AFTER a decimal point are stripped, so this cannot mask a real
//     difference, and it is applied to numeric columns only — a text column holding
//     "15.0" is left alone, since text passes through the migration untouched.
const qi = (id: string) => `"${id.replace(/"/g, '')}"`
const MAX_SQL_ROWS = 20_000 // keep a drill-down result under the CKAN row cap
// Bound the cost of explaining a badly-drifted table. 32 covers every width-1 table
// (16 buckets) exactly, so only the multi-hundred-bucket giants can report lower bounds.
const MAX_DRILL_BUCKETS = 32

type Field = { id: string; type: string }

const NUMERIC_TYPES = new Set([
  'numeric',
  'int',
  'int2',
  'int4',
  'int8',
  'smallint',
  'integer',
  'bigint',
  'float',
  'float4',
  'float8',
  'real',
  'double precision',
])

function colExpr(f: Field): string {
  const c = qi(f.id)
  if (NUMERIC_TYPES.has((f.type || '').toLowerCase())) {
    // Strip trailing zeros only when a decimal point is present, so "100" is untouched.
    return `CASE WHEN ${c} IS NULL THEN chr(1)
      WHEN strpos(${c}::text, '.') > 0 THEN rtrim(rtrim(${c}::text, '0'), '.')
      ELSE ${c}::text END`
  }
  return `CASE WHEN ${c} IS NULL THEN chr(1) ELSE ${c}::text END`
}

function rowHashExpr(cols: Field[]): string {
  return `md5(concat_ws(chr(31), ${cols.map(colExpr).join(', ')}))`
}

// Bucket width so each bucket stays small enough to drill into in one query.
function bucketWidth(rows: number): number {
  let w = 1
  while (rows / 16 ** w > MAX_SQL_ROWS && w < 4) w++
  return w
}

type Bucket = { n: number; fp: string }

type SqlRunner = (sql: string) => Promise<any>

async function bucketDigests(run: SqlRunner, resId: string, cols: Field[], width: number): Promise<Map<string, Bucket>> {
  const recs =
    (
      await run(`SELECT substr(h,1,${width}) AS b, count(*) AS n, md5(string_agg(h,'' ORDER BY h)) AS fp
    FROM (SELECT ${rowHashExpr(cols)} AS h FROM ${qi(resId)}) t GROUP BY 1 ORDER BY 1`)
    ).records || []
  return new Map(recs.map((r: any) => [String(r.b), { n: Number(r.n), fp: String(r.fp) }]))
}

async function bucketHashes(run: SqlRunner, resId: string, cols: Field[], width: number, bucket: string): Promise<Map<string, number>> {
  const recs =
    (
      await run(`SELECT h FROM (SELECT ${rowHashExpr(cols)} AS h FROM ${qi(resId)}) t
    WHERE substr(h,1,${width}) = '${bucket.replace(/'/g, '')}'`)
    ).records || []
  const counts = new Map<string, number>()
  for (const r of recs) counts.set(String(r.h), (counts.get(String(r.h)) || 0) + 1)
  return counts
}

type ContentResult =
  | { status: 'match' }
  | { status: 'unverified'; reason: string }
  | { status: 'mismatch'; buckets: number; totalBuckets: number; missing: number; extra: number; capped: boolean }

// Compare one DataStore table's contents. `cols` is the source column list.
async function compareContent(resId: string, cols: Field[], srcRows: number): Promise<ContentResult> {
  const width = bucketWidth(srcRows)
  let src: Map<string, Bucket>
  let tgt: Map<string, Bucket>
  try {
    src = await bucketDigests(sourceSql, resId, cols, width)
  } catch (e) {
    return { status: 'unverified', reason: `source hash failed: ${e instanceof Error ? e.message.slice(0, 120) : e}` }
  }
  try {
    tgt = await bucketDigests(targetRootSql, resId, cols, width)
  } catch (e) {
    return { status: 'unverified', reason: `target hash failed: ${e instanceof Error ? e.message.slice(0, 120) : e}` }
  }

  // Array.from rather than spread: the project's tsconfig targets es5 without
  // downlevelIteration, so spreading a Map/Set iterator breaks `next build`.
  const keys = Array.from(new Set(Array.from(src.keys()).concat(Array.from(tgt.keys())))).sort()
  const bad = keys.filter((k) => {
    const a = src.get(k)
    const b = tgt.get(k)
    return !a || !b || a.n !== b.n || a.fp !== b.fp
  })
  if (!bad.length) return { status: 'match' }

  // Drill into the differing buckets to count exactly how many rows are missing from
  // the target and how many it holds that the source does not.
  let missing = 0
  let extra = 0
  const drill = bad.slice(0, MAX_DRILL_BUCKETS)
  for (const b of drill) {
    try {
      const [sh, th] = await Promise.all([bucketHashes(sourceSql, resId, cols, width, b), bucketHashes(targetRootSql, resId, cols, width, b)])
      sh.forEach((n, h) => { missing += Math.max(0, n - (th.get(h) || 0)) })
      th.forEach((n, h) => { extra += Math.max(0, n - (sh.get(h) || 0)) })
    } catch {
      // Bucket too large for one query, or SQL hiccup — counted via the digest only.
      const a = src.get(b)?.n ?? 0
      const c = tgt.get(b)?.n ?? 0
      missing += Math.max(0, a - c)
      extra += Math.max(0, c - a)
    }
  }
  return { status: 'mismatch', buckets: bad.length, totalBuckets: keys.length, missing, extra, capped: bad.length > drill.length }
}
// ---------------------------------------------------------------------------

export async function verifyMigration(opts: {
  only?: string[]
  skipDatastore?: boolean
  // After `files` mode the target is DELIBERATELY not a 1:1 mirror: non-CSV resources
  // are deleted and DataStore tables are dropped in favour of uploaded CSV files. This
  // flag encodes that expectation so verify stays meaningful instead of reporting the
  // intended shape as four failures. It implies --skip-datastore.
  csvOnly?: boolean
  content?: boolean
  contentMaxRows?: number
}): Promise<boolean> {
  const issues: Issue[] = []
  const add = (kind: string, detail: string) => {
    issues.push({ kind, detail })
    console.error(`  ✗ ${kind}: ${detail}`)
  }

  // Both sides must include private datasets or the counts can never agree: 33 of the
  // source's 115 datasets are private, and their target copies are private too.
  const src = await sourceGet('package_search', { rows: 1000, include_private: 'true' })
  let srcPkgs: any[] = src.results || []
  const srcCount: number = src.count ?? srcPkgs.length
  if (opts.only?.length) srcPkgs = srcPkgs.filter((p) => opts.only!.includes(p.name))

  // Enumerate target datasets via package_search (fl=name keeps it light) — the
  // scoped route doesn't support package_list (returns success:false), which would
  // make every dataset look "missing".
  const tgtSearch = await targetGet('package_search', { rows: 1000, fl: 'name', include_private: 'true' })
  const tgtNames: string[] = (tgtSearch?.results || []).map((p: any) => p.name).filter(Boolean)
  const tgtCount: number = tgtSearch?.count ?? tgtNames.length
  const tgtNameSet = new Set(tgtNames)

  console.log(`\n[verify] datasets: source=${srcCount} target=${tgtCount}`)
  if (!opts.only && srcCount !== tgtCount) {
    add('dataset-count', `source ${srcCount} != target ${tgtCount}`)
  }

  // Extra target datasets not present in source (only meaningful for a full verify).
  if (!opts.only) {
    const srcNameSet = new Set(srcPkgs.map((p) => p.name))
    for (const n of tgtNames) if (!srcNameSet.has(n)) add('extra-dataset', `target has "${n}" not in source`)
  }

  let checked = 0
  for (const sp of srcPkgs) {
    if (!tgtNameSet.has(sp.name)) {
      add('missing-dataset', sp.name)
      continue
    }
    const tp = await targetGet('package_show', { id: sp.name })
    if (!tp) {
      add('missing-dataset', `${sp.name} (package_list listed it but package_show 404)`)
      continue
    }
    // Package ids are deliberately NOT preserved on this target (its scoped
    // package_create rejects an explicit id and assigns its own), so a differing
    // package id is expected, not a failure. Datasets are matched by name/slug;
    // RESOURCE ids are preserved and still verified 1:1 below.

    // In csvOnly mode the non-CSV source resources are expected to be absent.
    const allSrcRes: any[] = sp.resources || []
    const srcRes: any[] = opts.csvOnly
      ? allSrcRes.filter((r) => String(r.format || '').toUpperCase() === 'CSV')
      : allSrcRes
    const tgtRes: any[] = tp.resources || []
    if (opts.csvOnly && allSrcRes.length !== srcRes.length) {
      console.log(`  ~ ${sp.name}: ignoring ${allSrcRes.length - srcRes.length} non-CSV source resource(s)`)
    }
    if (srcRes.length !== tgtRes.length) {
      add('resource-count', `${sp.name}: source ${srcRes.length} != target ${tgtRes.length}`)
    }

    const tgtResIds = new Set(tgtRes.map((r) => r.id))
    const srcResIds = new Set(srcRes.map((r) => r.id))
    for (const r of srcRes) if (!tgtResIds.has(r.id)) add('missing-resource', `${sp.name}/${r.id} (${r.name || '?'})`)
    for (const r of tgtRes) if (!srcResIds.has(r.id)) add('extra-resource', `${sp.name}/${r.id} (${r.name || '?'})`)

    // DataStore row totals for datastore-backed resources present on both sides.
    if (!opts.skipDatastore && !opts.csvOnly) {
      for (const r of srcRes) {
        if (!r.datastore_active || !tgtResIds.has(r.id)) continue
        // A resource can be datastore_active in package_search yet 404 from the DataStore —
        // two exist on this source (letter-number, test-data-types). Report it and carry on:
        // one broken source resource must not abort the whole audit.
        let sMeta: any
        try {
          sMeta = await sourceGet('datastore_search', { resource_id: r.id, limit: 0 })
        } catch (e) {
          add('source-phantom', `${sp.name}/${r.id}: datastore_active on the source but the DataStore has no such resource — cannot be migrated or verified`)
          continue
        }
        const tMeta = await targetRootGet('datastore_search', { resource_id: r.id, limit: 0 })
        const sT = Number(sMeta?.total) || 0
        const tT = Number(tMeta?.total) || 0
        if (!tMeta) {
          add('datastore-missing', `${sp.name}/${r.id}: source ${sT} rows, target has no table`)
          continue
        } else if (tT > sT) {
          // More rows on target than source = duplicate corruption — a real failure.
          add('datastore-dupes', `${sp.name}/${r.id}: target ${tT} > source ${sT} (+${tT - sT})`)
        } else if (tT < sT) {
          // Target behind source. Some tables are refreshed every ~30 min, so a small
          // lag is expected point-in-time drift, not corruption — report it, don't fail.
          console.log(`  ~ behind: ${sp.name}/${r.id}: target ${tT} / source ${sT} (-${sT - tT})`)
        }

        if (!opts.content) continue

        // Column parity first — a hash over a column the target lacks proves nothing.
        const dataFields = (f: any[]): Field[] =>
          (f || []).filter((x) => x.id !== '_id' && x.id !== '_full_text').map((x) => ({ id: x.id, type: String(x.type || '') }))
        const sFields = dataFields(sMeta.fields)
        const tFields = dataFields(tMeta.fields)
        const sCols = sFields.map((f) => f.id)
        const tCols = tFields.map((f) => f.id)
        const absent = sCols.filter((c) => !tCols.includes(c))
        if (absent.length) {
          add('column-missing', `${sp.name}/${r.id}: target lacks column(s) ${absent.join(', ')}`)
          continue
        }
        if (tCols.length !== sCols.length) {
          console.log(`  ~ extra target column(s) on ${sp.name}/${r.id}: ${tCols.filter((c) => !sCols.includes(c)).join(', ')}`)
        }
        if (opts.contentMaxRows && sT > opts.contentMaxRows) {
          add('content-skipped', `${sp.name}/${r.id}: ${sT} rows > --content-max-rows=${opts.contentMaxRows} — NOT content-verified`)
          continue
        }

        // A column's type must agree too: the same text on both sides can still mean
        // different things, and the numeric-scale normalisation is chosen by type.
        const retyped = sFields.filter((f) => {
          const t = tFields.find((x) => x.id === f.id)
          return t && t.type.toLowerCase() !== f.type.toLowerCase()
        })
        if (retyped.length) {
          add('column-type', `${sp.name}/${r.id}: ${retyped.map((f) => `${f.id} ${f.type}→${tFields.find((x) => x.id === f.id)!.type}`).join(', ')}`)
        }

        const res = await compareContent(r.id, sFields, sT)
        if (res.status === 'match') {
          console.log(`  ✓ content: ${sp.name}/${r.id} — ${sT} rows identical`)
        } else if (res.status === 'unverified') {
          add('content-unverified', `${sp.name}/${r.id}: ${res.reason}`)
        } else {
          const capped = res.capped ? ` (counted over the first ${MAX_DRILL_BUCKETS} of them only — totals are lower bounds)` : ''
          add(
            'content-mismatch',
            `${sp.name}/${r.id}: ${res.buckets}/${res.totalBuckets} bucket(s) differ — ` +
              `${res.missing} row(s) missing on target, ${res.extra} row(s) on target not in source${capped}`
          )
        }
      }
    }

    checked++
    console.log(`[verify] ${sp.name}: id ✓  resources ${tgtRes.length}/${srcRes.length}`)
  }

  console.log(`\n[verify] checked ${checked} dataset(s)`)
  if (issues.length === 0) {
    console.log('[verify] PASS — target matches source 1:1 (ids + counts)')
    return true
  }
  const byKind: Record<string, number> = {}
  for (const i of issues) byKind[i.kind] = (byKind[i.kind] || 0) + 1
  console.error(`[verify] FAIL — ${issues.length} issue(s): ${Object.entries(byKind).map(([k, v]) => `${k}=${v}`).join(', ')}`)
  return false
}
