import Head from 'next/head'
import Link from 'next/link'
import { useState } from 'react'
import type { GetServerSideProps } from 'next'
import { ChevronDownIcon } from '@heroicons/react/20/solid'
import ResponsiveGridWrapper from '../../components/responsiveGrid'
import XlsxPreview from '../../components/XlsxPreview'
import GeoPreview from '../../components/GeoPreview'
import DatastorePreview from '../../components/DatastorePreview'
import Badge, { formatTone } from '../../components/Badge'
import { ckan, DMS, parseExtras, resolveFormat, type CkanPackage, type ExtraField } from '../../lib/ckan'

type ResourceView = {
  id: string
  name: string
  format: string
  url: string
  kind: 'table' | 'pdf' | 'geojson' | 'xlsx' | 'other'
  description: string
  size: number | null
  modified: string
  datastoreActive: boolean
}
type DatasetView = {
  slug: string
  namespace: string
  title: string
  notes: string
  org: string
  modified: string
  created: string
  language: string
  coverage: string
  sources: string[]
  license: { label: string; url: string } | null
  groups: { name: string; title: string }[]
  tags: string[]
  extras: ExtraField[]
  resources: ResourceView[]
}

const TABULAR = ['csv', 'tsv']

// Licence links for the ids used across this catalog. CKAN returns license_title and
// often license_url from its own register, so those win; this only fills the gap when
// the register gives an id with no URL.
const LICENSE_URLS: Record<string, string> = {
  'cc-by': 'https://creativecommons.org/licenses/by/4.0/',
  'cc-by-sa': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'cc-zero': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'cc-nc': 'https://creativecommons.org/licenses/by-nc/4.0/',
  'odc-by': 'https://opendatacommons.org/licenses/by/1-0/',
  'odc-odbl': 'https://opendatacommons.org/licenses/odbl/1-0/',
  'odc-pddl': 'https://opendatacommons.org/licenses/pddl/1-0/',
}

// The dataset's actual licence. Previously hardcoded to ODC-BY 1.0, which was true of
// the Santa Monica catalog this frontend came from but wrong here — the migrated Vital
// Strategies datasets are a mix of cc-by and cc-by-sa.
function resolveLicense(d: CkanPackage): { label: string; url: string } | null {
  const id = (d.license_id || '').trim()
  const label = (d.license_title || '').trim() || id
  if (!label || id === 'notspecified') return null
  return { label, url: (d.license_url || '').trim() || LICENSE_URLS[id.toLowerCase()] || '' }
}

function resourceKind(format: string): ResourceView['kind'] {
  const f = format.toLowerCase()
  if (TABULAR.includes(f)) return 'table'
  if (f === 'pdf') return 'pdf'
  if (f === 'geojson') return 'geojson'
  if (f === 'xlsx' || f === 'xls') return 'xlsx'
  return 'other'
}

export const getServerSideProps: GetServerSideProps<{ dataset: DatasetView }> = async ({ params }) => {
  const namespace = String(params?.owner ?? '').replace(/^@/, '')
  const slug = String(params?.slug)
  try {
    const d = await ckan.getDatasetDetails(slug)
    const dataset: DatasetView = {
      slug: d.name,
      namespace,
      title: d.title || d.name,
      notes: d.notes || '',
      org: d.organization?.title || d.organization?.name || 'Vital Strategies',
      modified: d.metadata_modified || '',
      created: d.metadata_created || '',
      language: d.language || '',
      coverage: d.coverage || '',
      sources: (Array.isArray(d.source) ? d.source : d.source ? [d.source] : []).filter(Boolean),
      license: resolveLicense(d),
      groups: (d.groups || []).map((g) => ({ name: g.name || '', title: g.title || g.name || '' })).filter((g) => g.name),
      tags: (d.tags || []).map((t) => t.display_name || t.name || '').filter(Boolean),
      extras: parseExtras(d.extras),
      resources: (d.resources || []).map((r) => {
        const format = resolveFormat(r)
        const sizeNum = typeof r.size === 'string' ? Number(r.size) : r.size
        return {
          id: r.id,
          name: r.name || r.id,
          format,
          url: r.url || '',
          kind: resourceKind(format),
          description: r.description || '',
          size: typeof sizeNum === 'number' && Number.isFinite(sizeNum) ? sizeNum : null,
          modified: r.last_modified || r.created || '',
          datastoreActive: r.datastore_active === true,
        }
      }),
    }
    return { props: { dataset } }
  } catch {
    return { notFound: true }
  }
}

function fmtBytes(n: number | null): string {
  if (n === null || n <= 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`
}

function fmtDate(iso: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
}

// One resource card. The preview (table grid / PDF embed) fetches the underlying
// file, so it is NOT mounted until the user expands it — no point loading data the
// user hasn't asked to see. Formats with no inline preview show a static note.
function ResourceSection({ r }: { r: ResourceView }) {
  const [open, setOpen] = useState(false)
  // DataStore-backed resources preview via the API (no file needed); others need a url.
  const canPreview = r.datastoreActive || (r.kind !== 'other' && Boolean(r.url))

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="flex items-start justify-between gap-3 px-5 py-3">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-words font-medium text-gray-800">{r.name}</h3>
            {r.format && <Badge tone={formatTone(r.format)}>{r.format.toUpperCase()}</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500">
            {fmtBytes(r.size) && <span>{fmtBytes(r.size)}</span>}
            {fmtBytes(r.size) && r.modified && <span aria-hidden className="text-gray-300">·</span>}
            {r.modified && <span>Updated {fmtDate(r.modified)}</span>}
          </div>
          {r.description && (
            <p className="mt-2 max-w-2xl whitespace-pre-line text-sm text-gray-600">{r.description}</p>
          )}
        </div>
        {r.url && (
          <a
            href={r.url}
            className="shrink-0 rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-brand-dark sm:px-3 sm:py-1.5"
          >
            Download
          </a>
        )}
      </div>

      {canPreview ? (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="flex w-full items-center justify-between border-t border-gray-100 px-5 py-3 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-50 hover:text-brand"
          >
            <span>{open ? 'Hide preview' : 'Show preview'}</span>
            <ChevronDownIcon className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <div className="border-t border-gray-100 p-5">
              {r.kind === 'xlsx' ? (
                <XlsxPreview url={r.url} />
              ) : r.kind === 'geojson' ? (
                <GeoPreview url={r.url} />
              ) : r.datastoreActive ? (
                <DatastorePreview resourceId={r.id} />
              ) : r.kind === 'table' ? (
                <ResponsiveGridWrapper dataUrl={r.url} />
              ) : (
                <object data={r.url} type="application/pdf" className="h-[640px] w-full rounded-md border border-gray-200">
                  <p className="text-sm text-gray-500">
                    This browser can&rsquo;t display the PDF inline.{' '}
                    <a href={r.url} className="text-brand underline">Open the PDF</a>.
                  </p>
                </object>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="border-t border-gray-100 p-5">
          <p className="text-sm text-gray-500">
            Preview isn&rsquo;t available for {r.format ? r.format.toUpperCase() : 'this format'}.{' '}
            {r.url && <a href={r.url} className="text-brand underline">Download the file</a>} to view it.
          </p>
        </div>
      )}
    </section>
  )
}

export default function DatasetPage({ dataset }: { dataset: DatasetView }) {
  const formats = Array.from(new Set(dataset.resources.map((r) => r.format.toUpperCase()).filter(Boolean)))
  const apiUrl = `${DMS}/api/3/action/package_show?id=${dataset.slug}`

  return (
    <>
      <Head>
        <title>{dataset.title} — Vital Strategies Data Portal</title>
        {dataset.notes && <meta name="description" content={dataset.notes.slice(0, 160)} />}
      </Head>

      {/* header band */}
      <div className="border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8">
          <nav className="mb-3 text-sm text-gray-500">
            <Link href="/" className="hover:text-brand">Home</Link>
            <span className="mx-2">/</span>
            <Link href="/search" className="hover:text-brand">Datasets</Link>
            <span className="mx-2">/</span>
            <Link href={`/search?publisher=${encodeURIComponent(dataset.namespace)}`} className="hover:text-brand">
              {dataset.org}
            </Link>
          </nav>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="navy">{dataset.org}</Badge>
            {formats.map((f) => (
              <Badge key={f} tone={formatTone(f)}>{f}</Badge>
            ))}
          </div>
          <h1 className="mt-3 text-3xl text-ink">{dataset.title}</h1>
          {dataset.notes && (
            <p className="mt-3 max-w-3xl whitespace-pre-line text-gray-600">{dataset.notes}</p>
          )}
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[1fr_18rem]">
        {/* Main: resources */}
        <div className="min-w-0">
          <h2 className="mb-4 text-xl font-semibold text-gray-900">
            {dataset.resources.length} {dataset.resources.length === 1 ? 'Resource' : 'Resources'}
          </h2>
          {dataset.resources.length === 0 ? (
            <p className="text-gray-400">This dataset has no resources.</p>
          ) : (
            <div className="space-y-6">
              {dataset.resources.map((r) => (
                <ResourceSection key={r.id} r={r} />
              ))}
            </div>
          )}
        </div>

        {/* Sidebar: metadata */}
        <aside className="lg:sticky lg:top-20 lg:self-start">
          <div className="rounded-xl border border-gray-200 bg-white p-5">
            <h2 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">Details</h2>
            <dl className="space-y-4 text-sm">
              <div>
                <dt className="text-gray-500">Publisher</dt>
                <dd className="mt-0.5 font-medium text-gray-800">{dataset.org}</dd>
              </div>
              <div>
                <dt className="text-gray-500">Formats</dt>
                <dd className="mt-1 flex flex-wrap gap-1.5">
                  {formats.length ? (
                    formats.map((f) => <Badge key={f} tone={formatTone(f)}>{f}</Badge>)
                  ) : (
                    <span className="text-gray-400">—</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-gray-500">Resources</dt>
                <dd className="mt-0.5 font-medium text-gray-800">{dataset.resources.length}</dd>
              </div>
              {/* Licence read from the dataset's own CKAN record — the catalog mixes
                  cc-by and cc-by-sa, so it must not be assumed. */}
              {dataset.license && (
                <div>
                  <dt className="text-gray-500">License</dt>
                  <dd className="mt-0.5">
                    {dataset.license.url ? (
                      <a
                        href={dataset.license.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium text-brand hover:text-brand-dark hover:underline"
                      >
                        {dataset.license.label}
                      </a>
                    ) : (
                      <span className="font-medium text-gray-800">{dataset.license.label}</span>
                    )}
                  </dd>
                </div>
              )}
              {/* Custom catalog metadata (CKAN extras) — rendered dynamically, only
                  the fields a dataset actually carries (e.g. Data Freshness). */}
              {dataset.extras.map((x, i) => (
                <div key={`${x.label}-${i}`}>
                  <dt className="text-gray-500">{x.label}</dt>
                  <dd className="mt-0.5 font-medium text-gray-800">{x.value}</dd>
                </div>
              ))}
              {dataset.coverage && (
                <div>
                  <dt className="text-gray-500">Time coverage</dt>
                  <dd className="mt-0.5 font-medium text-gray-800">{dataset.coverage}</dd>
                </div>
              )}
              {dataset.language && (
                <div>
                  <dt className="text-gray-500">Language</dt>
                  <dd className="mt-0.5 font-medium text-gray-800">
                    {dataset.language === 'EN' ? 'English' : dataset.language}
                  </dd>
                </div>
              )}
              {dataset.groups.length > 0 && (
                <div>
                  <dt className="text-gray-500">Programme areas</dt>
                  <dd className="mt-1 flex flex-wrap gap-1.5">
                    {dataset.groups.map((g) => (
                      <Link
                        key={g.name}
                        // ?programme= — the param /search actually reads. This was
                        // ?group=, which /search ignores, so the pill silently linked
                        // to an unfiltered catalog.
                        href={`/search?programme=${encodeURIComponent(g.name)}`}
                        className="rounded-none bg-brand-green/15 px-2.5 py-0.5 text-xs font-medium text-gray-700 hover:bg-brand-green/25"
                      >
                        {g.title}
                      </Link>
                    ))}
                  </dd>
                </div>
              )}
              {dataset.tags.length > 0 && (
                <div>
                  <dt className="text-gray-500">Tags</dt>
                  <dd className="mt-1 flex flex-wrap gap-1.5">
                    {dataset.tags.map((t) => (
                      <span key={t} className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                        {t}
                      </span>
                    ))}
                  </dd>
                </div>
              )}
              {dataset.sources.length > 0 && (
                <div>
                  <dt className="text-gray-500">Source</dt>
                  <dd className="mt-1 space-y-1">
                    {dataset.sources.map((s) => (
                      <a
                        key={s}
                        href={s}
                        target="_blank"
                        rel="noreferrer"
                        className="block break-all text-brand hover:text-brand-dark"
                      >
                        {s.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}
                      </a>
                    ))}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-gray-500">Last updated</dt>
                <dd className="mt-0.5 font-medium text-gray-800">{fmtDate(dataset.modified)}</dd>
              </div>
              {dataset.created && (
                <div>
                  <dt className="text-gray-500">Published</dt>
                  <dd className="mt-0.5 font-medium text-gray-800">{fmtDate(dataset.created)}</dd>
                </div>
              )}
            </dl>
            <div className="mt-5 space-y-2 border-t border-gray-100 pt-4 text-sm">
              <a href={apiUrl} target="_blank" rel="noreferrer" className="block text-brand hover:text-brand-dark">
                API (JSON) &rarr;
              </a>
            </div>
          </div>
        </aside>
      </div>
    </>
  )
}
