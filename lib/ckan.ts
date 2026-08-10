// Minimal server-side CKAN client — plain fetch, no dependency, no React coupling.
// Used ONLY in getStaticProps/getStaticPaths, so it never reaches the browser bundle.

// CKAN backend base URL. Set DMS (server) at deploy time; falls back to the
// public NEXT_PUBLIC_DMS so a single env var is enough, then to the Vital
// Strategies PortalJS Cloud tenant.
export const DMS = (
  process.env.DMS ||
  process.env.NEXT_PUBLIC_DMS ||
  'https://api.cloud.portaljs.com/@vital-strategies-poc'
).replace(/\/+$/, '')

// The DataStore API (datastore_search) lives on the UNSCOPED root, not the
// tenant-scoped @-route, so strip the trailing /@tenant segment. Used by the
// client-side datastore preview to page rows straight from the API.
export const DMS_ROOT = DMS.replace(/\/@[^/]+$/, '')

// Filters baked in by /portaljs-connect-ckan. Empty array = no filter.
export const ORG_FILTER: string[] = []
export const GROUP_FILTER: string[] = []

// Max datasets to pre-render at build time (SSG). Raise for larger catalogs;
// note every dataset becomes one statically generated page.
export const MAX_DATASETS = 200

// CKAN REST shapes — only the fields the pages read.
type CkanResource = {
  id: string
  name?: string
  format?: string
  url?: string
  description?: string
  size?: number | string | null
  mimetype?: string | null
  created?: string
  last_modified?: string
  datastore_active?: boolean
}
type CkanOrganization = { name?: string; title?: string }
type CkanGroup = { name?: string; title?: string }
export type CkanPackage = {
  name: string
  title?: string
  notes?: string
  metadata_modified?: string
  metadata_created?: string
  language?: string
  coverage?: string
  source?: string | string[]
  // CKAN resolves license_id against its licence register and returns the title and
  // (usually) a URL alongside it. The migrated catalog mixes cc-by and cc-by-sa, so
  // the dataset page must render this rather than assume one licence.
  license_id?: string
  license_title?: string
  license_url?: string
  num_resources?: number
  organization?: CkanOrganization
  groups?: CkanGroup[]
  tags?: { name?: string; display_name?: string }[]
  resources?: CkanResource[]
  extras?: { key?: string; value?: string }[]
}

// A single human-readable custom-metadata row derived from CKAN `extras`.
export type ExtraField = { label: string; value: string }

// Title-case a raw extras key: "update_frequency" → "Update Frequency". Words
// that already carry capitals (e.g. "Time Period") are left untouched.
function humanizeKey(k: string): string {
  return k
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w+/g, (w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w))
}

function isBlank(v: unknown): boolean {
  if (v == null) return true
  const s = String(v).trim().toLowerCase()
  return s === '' || s === 'none' || s === 'null' || s === 'n/a'
}

// Turn CKAN `extras` (arbitrary custom {key,value} fields) into a flat list of
// human-readable rows, so the dataset page can surface whatever a catalog happens
// to attach without hardcoding field names. Values that are JSON objects (e.g. a
// catalog's "Data Freshness" → {"Update Frequency","Time Period"})
// are expanded into one row per sub-field; JSON arrays are joined; blanks dropped.
export function parseExtras(extras?: CkanPackage['extras']): ExtraField[] {
  const rows: ExtraField[] = []
  for (const e of extras || []) {
    const key = (e.key || '').trim()
    if (!key || isBlank(e.value)) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(e.value as string)
    } catch {
      parsed = undefined
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (!isBlank(v)) rows.push({ label: humanizeKey(k), value: String(v).trim() })
      }
    } else if (Array.isArray(parsed)) {
      const vals = parsed.filter((v) => !isBlank(v)).map((v) => String(v).trim())
      if (vals.length) rows.push({ label: humanizeKey(key), value: vals.join(', ') })
    } else {
      rows.push({ label: humanizeKey(key), value: String(e.value).trim() })
    }
  }
  return rows
}

export type SearchArgs = {
  offset?: number
  limit?: number
  tags?: string[]
  orgs?: string[]
  groups?: string[]
}

// Build a CKAN `fq` filter-query from org/group/tag lists (OR within a field).
function buildFq({ orgs = [], groups = [], tags = [] }: SearchArgs): string {
  const clause = (field: string, vals: string[]) =>
    vals.length ? `${field}:(${vals.map((v) => `"${v}"`).join(' OR ')})` : ''
  return [clause('organization', orgs), clause('groups', groups), clause('tags', tags)]
    .filter(Boolean)
    .join(' ')
}

async function ckanAction(action: string, params: Record<string, string>): Promise<any> {
  const qs = new URLSearchParams(params).toString()
  const res = await fetch(`${DMS}/api/3/action/${action}?${qs}`)
  if (!res.ok) throw new Error(`CKAN ${action} failed: ${res.status} ${res.statusText}`)
  const body = await res.json()
  if (!body?.success) throw new Error(`CKAN ${action} returned success=false`)
  return body.result
}

// The PortalJS Cloud CKAN embeds each resource's full parent package under
// `resource.package` (which itself re-embeds the resource list), so a handful of
// datasets balloon to tens of MB and bloat every SSR payload. We never read that
// field, so drop it before the package is serialized into page props.
function stripResourcePackages(pkg: CkanPackage): CkanPackage {
  for (const r of pkg.resources || []) {
    delete (r as Record<string, unknown>).package
  }
  return pkg
}

// Server-side response cache. The upstream package_search is slow (the backend
// recomputes the nested-package bloat on every call), so cache by query for a
// short TTL. The module is shared across SSR requests, so repeat navigations are
// served from memory instead of re-hitting CKAN.
const CACHE_TTL_MS = 5 * 60 * 1000
const cache = new Map<string, { at: number; value: unknown }>()

async function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value as T
  const value = await fetcher()
  cache.set(key, { at: Date.now(), value })
  return value
}

// The two-method surface the pages use. Add more actions (organization_list,
// datastore_search, …) here as you extend the portal.
export const ckan = {
  async packageSearch(
    args: SearchArgs = {}
  ): Promise<{ datasets: CkanPackage[]; count: number }> {
    const params: Record<string, string> = {
      start: String(args.offset ?? 0),
      rows: String(args.limit ?? MAX_DATASETS),
    }
    const fq = buildFq(args)
    if (fq) params.fq = fq
    return cached(`search:${new URLSearchParams(params).toString()}`, async () => {
      const result = await ckanAction('package_search', params)
      const datasets: CkanPackage[] = (result.results ?? []).map(stripResourcePackages)
      return { datasets, count: result.count ?? 0 }
    })
  },
  async getDatasetDetails(slug: string): Promise<CkanPackage> {
    return cached(`show:${slug}`, async () =>
      stripResourcePackages(await ckanAction('package_show', { id: slug }))
    )
  },

}

// Fetch a resource file by URL and return its raw text. Server-side only (used in
// getStaticProps and by the report chart loader). Returns null on any failure so callers
// can degrade gracefully instead of failing the whole build.
export async function fetchResourceText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    return await res.text()
  } catch {
    return null
  }
}

// Fetch a resource file by URL and return its bytes (for binary formats like XLSX).
// Server-side only. Returns null on failure.
export async function fetchResourceBytes(url: string): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch(url)
    if (!res.ok) return null
    return await res.arrayBuffer()
  } catch {
    return null
  }
}

// Find the first resource on a dataset matching one of the given formats (case-
// insensitive), returning its download URL. Used by report loaders to locate the
// CSV/XLSX behind a curated dataset slug.
export async function findResourceUrl(
  slug: string,
  formats: string[]
): Promise<string | null> {
  try {
    const pkg = await ckan.getDatasetDetails(slug)
    const want = formats.map((f) => f.toLowerCase())
    const match = (pkg.resources || []).find((r) =>
      want.includes((r.format || '').toLowerCase())
    )
    return match?.url || null
  } catch {
    return null
  }
}

// A card is the serializable shape passed to client components from the
// server-side data functions (never pass the raw CKAN responses around unfiltered).
export type DatasetCard = {
  slug: string
  namespace: string // CKAN org name — the @<namespace> URL segment
  name: string // display title
  description: string
  org: string // publisher display title (e.g. "STEPS Survey")
  formats: string[] // distinct uppercased resource formats (e.g. ["PDF", "CSV"])
  formatCounts: { format: string; count: number }[] // per-format resource counts, desc
  numResources: number
  modified: string // ISO date, '' if unknown
  groups: { name: string; title: string }[] // themes this dataset belongs to
  tags: string[] // free-text tags (display names)
}

// Resolve a resource's display format. Migrated catalogs often
// leave `format` blank on CKAN DataStore resources, whose download URL is a
// `/datastore/dump/<id>` endpoint that serves CSV by default. Fall back to the
// URL's file extension, then to CSV for those dump endpoints.
export function resolveFormat(r: CkanResource): string {
  const f = (r.format || '').trim().toUpperCase()
  if (f) return f
  const url = (r.url || '').split('?')[0]
  const ext = url.includes('.') ? url.slice(url.lastIndexOf('.') + 1).toUpperCase() : ''
  if (ext && ext.length <= 5 && /^[A-Z0-9]+$/.test(ext)) return ext
  if (/\/datastore\/dump\//.test(url)) return 'CSV'
  return ''
}

// Map a raw CKAN package to the serializable card shape the pages render.
export function toCard(d: CkanPackage): DatasetCard {
  const fmtTally = new Map<string, number>()
  for (const r of d.resources || []) {
    const f = resolveFormat(r)
    if (f) fmtTally.set(f, (fmtTally.get(f) ?? 0) + 1)
  }
  const formatCounts = Array.from(fmtTally, ([format, count]) => ({ format, count })).sort(
    (a, b) => b.count - a.count || a.format.localeCompare(b.format)
  )
  const formats = formatCounts.map((f) => f.format)
  return {
    slug: d.name,
    namespace: d.organization?.name || 'dataset',
    name: d.title || d.name,
    description: d.notes ? d.notes.slice(0, 240) : '',
    org: d.organization?.title || d.organization?.name || 'Vital Strategies',
    formats,
    formatCounts,
    numResources: d.num_resources ?? (d.resources || []).length,
    modified: d.metadata_modified || '',
    groups: (d.groups || []).map((g) => ({ name: g.name || '', title: g.title || g.name || '' })).filter((g) => g.name),
    tags: (d.tags || []).map((t) => t.display_name || t.name || '').filter(Boolean),
  }
}

// A browse tile: one facet value with the number of datasets under it.
//
// The portal has exactly TWO browse axes and they are different CKAN concepts —
// conflating them is what made the earlier "programme areas" tiles nonsense (they
// were organizations wearing a programme-area label):
//
//   programme area = CKAN GROUP  — what public health programme the data serves
//   publisher      = CKAN ORG    — who published it
//
// A dataset has exactly one publisher but may sit in several programme areas, so
// programme counts can sum to more than the dataset total. That is correct, not a bug.
export type Facet = { slug: string; title: string; count: number }

// Count datasets per programme area (CKAN group). A dataset with no group is absent
// from every tile rather than bucketed into a fake "other".
export function programmeCounts(cards: DatasetCard[]): Facet[] {
  const map = new Map<string, Facet>()
  for (const c of cards) {
    for (const g of c.groups) {
      const f = map.get(g.name) || { slug: g.name, title: g.title || g.name, count: 0 }
      f.count += 1
      map.set(g.name, f)
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
}

// Count datasets per publisher (CKAN org), sorted by count desc, only non-empty.
export function publisherCounts(cards: DatasetCard[]): Facet[] {
  const map = new Map<string, Facet>()
  for (const c of cards) {
    const f = map.get(c.namespace) || { slug: c.namespace, title: c.org, count: 0 }
    f.count += 1
    map.set(c.namespace, f)
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
}

// Canonical showcase URL — keeps the template's /@<namespace>/<slug> structure.
// The CKAN organization name is the namespace (it groups datasets by publisher,
// i.e. the 'owner' namespace mode); falls back to 'dataset' when an org is absent.
export function datasetHref(d: { namespace: string; slug: string }): string {
  return `/@${d.namespace}/${d.slug}`
}
