// Minimal CKAN client for the Vital Strategies migration.
//
//   Source  = vital-healthdata.org (public read; no token needed).
//   Target  = PortalJS Cloud, addressed via the PORTAL-SCOPED route
//             (…/@vital-strategies-poc/api/3/action/…). The scoped route
//             transparently namespaces orgs/datasets to the tenant, so we send
//             plain names.
//
// Bun auto-loads .env.local, where SOURCE_CKAN / TARGET_CKAN / TARGET_CKAN_TOKEN live.

function req(key: string): string {
  const v = process.env[key]
  if (!v) throw new Error(`Missing required env var ${key} (set it in .env.local)`)
  return v
}

export const SOURCE = req('SOURCE_CKAN').replace(/\/+$/, '')
export const TARGET = req('TARGET_CKAN').replace(/\/+$/, '')
const TOKEN = req('TARGET_CKAN_TOKEN')

// Optional: an API token for the SOURCE, required to read the client's PRIVATE datasets.
// Without it the source only returns public ones, so a run would silently migrate a subset
// (package_search just reports a smaller count — nothing errors).
const SOURCE_TOKEN = process.env.SOURCE_CKAN_TOKEN || ''
export const HAS_SOURCE_TOKEN = Boolean(SOURCE_TOKEN)
const sourceHeaders = (extra: Record<string, string> = {}): Record<string, string> =>
  SOURCE_TOKEN ? { Authorization: SOURCE_TOKEN, ...extra } : { ...extra }

// The tenant-scoped route (…/@vital-strategies-poc) namespaces orgs/datasets, but the
// DataStore actions (datastore_create/_upsert/_search) and the /datastore/dump
// endpoint are only exposed on the UNSCOPED root. Resource ids are preserved
// across the migration, so datastore calls keyed by resource_id resolve there.
export const TARGET_ROOT = TARGET.replace(/\/@[^/]+$/, '')

// Public dump URL on the target root — mirrors vital-healthdata.org's
// /datastore/dump/<id> so migrated resources keep the same shape.
export function targetDumpUrl(resourceId: string): string {
  return `${TARGET_ROOT}/datastore/dump/${resourceId}`
}

export class CkanError extends Error {
  constructor(public action: string, public detail: unknown) {
    super(`${action}: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
    this.name = 'CkanError'
  }
}

const RETRIES = 8
const FETCH_TIMEOUT_MS = 120000 // abort a hung request so it retries instead of blocking forever
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// fetch with a hard per-attempt timeout — the source/target APIs occasionally hang
// a connection open with no response, which would otherwise block the run forever.
async function fetchT(url: string, init: RequestInit = {}): Promise<Response> {
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS)
  try {
    return await fetch(url, { ...init, signal: ac.signal })
  } finally {
    clearTimeout(timer)
  }
}

// fetch with a timeout AND exponential backoff on 5xx / network / timeout errors.
async function fetchRetry(url: string, init: RequestInit, label: string, retries = RETRIES): Promise<Response> {
  let last: unknown
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetchT(url, init)
      if (res.status >= 500 && i < retries) {
        last = `HTTP ${res.status}`
        await sleep(500 * 2 ** i)
        continue
      }
      return res
    } catch (e) {
      last = e
      if (i < retries) {
        await sleep(500 * 2 ** i)
        continue
      }
    }
  }
  throw new Error(`${label} failed after ${retries} retries: ${last instanceof Error ? last.message : last}`)
}

// Parse a CKAN action-API envelope, throwing a useful error on failure.
async function unwrap(action: string, res: Response): Promise<any> {
  const text = await res.text()
  let json: any
  try {
    json = JSON.parse(text)
  } catch {
    throw new CkanError(action, `HTTP ${res.status}: ${text.slice(0, 200)}`)
  }
  if (!json.success) throw new CkanError(action, json.error ?? `HTTP ${res.status}`)
  return json.result
}

// GET on the source catalog (public). Retries with a timeout — the source
// DataStore API sometimes hangs a connection, which used to stall the whole run.
export async function sourceGet(action: string, params: Record<string, string | number> = {}): Promise<any> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
  const res = await fetchRetry(`${SOURCE}/api/3/action/${action}?${qs}`, { headers: sourceHeaders() }, `source ${action}`)
  return unwrap(action, res)
}

// POST an action on the SOURCE. Needed for datastore_search_sql over a wide table:
// the generated SQL names every column, which overruns the URI length limit on GET
// (the server answers HTTP 414 with an HTML body).
export async function sourcePost(action: string, body: unknown, retries?: number): Promise<any> {
  const res = await fetchRetry(
    `${SOURCE}/api/3/action/${action}`,
    { method: 'POST', headers: sourceHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify(body) },
    `source ${action}`,
    retries
  )
  return unwrap(action, res)
}

export const sourceSql = (sql: string): Promise<any> => sourcePost('datastore_search_sql', { sql })
export const targetRootSql = (sql: string): Promise<any> => targetRootPost('datastore_search_sql', { sql })

// GET on the target (scoped route). Returns null on a not-found rather than throwing,
// so callers can use it as an existence check.
export async function targetGet(action: string, params: Record<string, string | number> = {}): Promise<any> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
  const res = await fetchRetry(`${TARGET}/api/3/action/${action}?${qs}`, { headers: { Authorization: TOKEN } }, action)
  if (res.status === 404) return null
  try {
    return await unwrap(action, res)
  } catch (e) {
    if (e instanceof CkanError && /not found/i.test(String(e.detail))) return null
    throw e
  }
}

// POST a JSON action on the target (scoped, authenticated).
export async function targetPost(action: string, body: unknown, retries?: number): Promise<any> {
  const res = await fetchRetry(
    `${TARGET}/api/3/action/${action}`,
    {
      method: 'POST',
      headers: { Authorization: TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    action,
    retries
  )
  return unwrap(action, res)
}

// GET on the target ROOT (unscoped) — used for DataStore reads. Returns null on a
// not-found (e.g. resource has no datastore table yet) instead of throwing.
export async function targetRootGet(action: string, params: Record<string, string | number> = {}): Promise<any> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
  const res = await fetchRetry(`${TARGET_ROOT}/api/3/action/${action}?${qs}`, { headers: { Authorization: TOKEN } }, action)
  if (res.status === 404) return null
  try {
    return await unwrap(action, res)
  } catch (e) {
    if (e instanceof CkanError && /not found|does not exist/i.test(String(e.detail))) return null
    throw e
  }
}

// POST a JSON action on the target ROOT (unscoped, authenticated) — DataStore writes.
export async function targetRootPost(action: string, body: unknown, retries?: number): Promise<any> {
  const res = await fetchRetry(
    `${TARGET_ROOT}/api/3/action/${action}`,
    {
      method: 'POST',
      headers: { Authorization: TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    action,
    retries
  )
  return unwrap(action, res)
}

// PUT raw bytes to a presigned upload URL (step 2 of the resource upload flow).
export async function putBytes(url: string, data: ArrayBuffer, contentType: string): Promise<void> {
  const res = await fetchRetry(
    url,
    { method: 'PUT', headers: { 'Content-Type': contentType || 'application/octet-stream' }, body: data },
    'presigned PUT'
  )
  if (!res.ok) throw new Error(`presigned PUT failed: HTTP ${res.status}`)
}
