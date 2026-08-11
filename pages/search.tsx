import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useEffect, useMemo, useState } from 'react'
import type { GetServerSideProps } from 'next'
import {
  ckan,
  toCard,
  programmeCounts,
  publisherCounts,
  ORG_FILTER,
  GROUP_FILTER,
  MAX_DATASETS,
  type DatasetCard as Card,
  type Facet,
} from '../lib/ckan'
import { ChevronDownIcon } from '@heroicons/react/20/solid'
import DatasetCard from '../components/DatasetCard'

const SORTS = [
  { value: 'recent', label: 'Recently updated' },
  { value: 'oldest', label: 'Oldest updated' },
  { value: 'az', label: 'Title A–Z' },
  { value: 'za', label: 'Title Z–A' },
] as const
type Sort = (typeof SORTS)[number]['value']

// How many facet values to show before collapsing behind a "Show more" toggle.
const FACET_LIMIT = 8

// Dataset cards per results page.
const PAGE_SIZE = 12

function ShowMore({
  open,
  hidden,
  onToggle,
}: {
  open: boolean
  hidden: number
  onToggle: () => void
}) {
  if (hidden <= 0) return null
  return (
    <button
      type="button"
      onClick={onToggle}
      className="mt-2 block w-full text-right text-xs font-medium text-brand hover:text-brand-dark"
    >
      {open ? 'Show less' : `Show more (${hidden})`}
    </button>
  )
}

// A single-select facet column. Extracted because the catalog now has two of them
// (programme area and publisher) and they must behave identically.
function FacetList({
  legend,
  allLabel,
  allCount,
  values,
  selected,
  onSelect,
  expanded,
  onToggleExpanded,
}: {
  legend: string
  allLabel: string
  allCount: number
  values: Facet[]
  selected: string
  onSelect: (slug: string) => void
  expanded: boolean
  onToggleExpanded: () => void
}) {
  const rowClass = (active: boolean) =>
    `flex w-full items-center justify-between rounded px-2 py-2 text-left text-sm sm:py-1.5 ${
      active ? 'bg-brand/10 font-medium text-brand' : 'text-gray-600 hover:bg-gray-100'
    }`
  return (
    // min-w-0 is load-bearing: a <fieldset> has a UA default of `min-width: min-content`,
    // so it refuses to shrink below its longest child. The long publisher name pushed this
    // fieldset 27px wider than the 256px sidebar column, overhanging the others, and the
    // label's `truncate` never engaged because the box grew instead of clipping.
    <fieldset className="min-w-0 font-sans">
      <legend className="mb-2 text-sm font-semibold text-gray-700">{legend}</legend>
      <div className="space-y-1">
        <button onClick={() => onSelect('')} className={rowClass(selected === '')}>
          <span>{allLabel}</span>
          <span className="text-xs text-gray-400">{allCount}</span>
        </button>
        {(expanded ? values : values.slice(0, FACET_LIMIT)).map((v) => (
          <button key={v.slug} onClick={() => onSelect(v.slug)} className={rowClass(selected === v.slug)}>
            <span className="min-w-0 truncate">{v.title}</span>
            <span className="ml-2 shrink-0 text-xs text-gray-400">{v.count}</span>
          </button>
        ))}
      </div>
      <ShowMore open={expanded} hidden={values.length - FACET_LIMIT} onToggle={onToggleExpanded} />
    </fieldset>
  )
}

type Props = { datasets: Card[]; programmes: Facet[]; publishers: Facet[]; formats: string[] }

export const getServerSideProps: GetServerSideProps<Props> = async () => {
  const { datasets } = await ckan.packageSearch({
    offset: 0,
    limit: MAX_DATASETS,
    tags: [],
    orgs: ORG_FILTER,
    groups: GROUP_FILTER,
  })
  const cards = datasets.map(toCard)
  const programmes = programmeCounts(cards)
  const publishers = publisherCounts(cards)
  const formats = Array.from(new Set(cards.flatMap((c) => c.formats))).sort()
  return { props: { datasets: cards, programmes, publishers, formats } }
}

export default function Search({ datasets, programmes, publishers, formats }: Props) {
  const router = useRouter()
  const [q, setQ] = useState('')
  // Two independent facets: programme area (CKAN group) and publisher (CKAN org).
  const [programme, setProgramme] = useState('')
  const [publisher, setPublisher] = useState('')
  const [fmts, setFmts] = useState<string[]>([])
  const [tags, setTags] = useState<string[]>([])
  const [sort, setSort] = useState<Sort>('recent')
  const [showAllProgrammes, setShowAllProgrammes] = useState(false)
  const [showAllPublishers, setShowAllPublishers] = useState(false)
  const [showAllFormats, setShowAllFormats] = useState(false)
  const [showAllTags, setShowAllTags] = useState(false)

  // All distinct tags across the catalog, alphabetical.
  const allTags = useMemo(
    () => Array.from(new Set(datasets.flatMap((d) => d.tags))).sort((a, b) => a.localeCompare(b)),
    [datasets]
  )

  // Per-value dataset counts across the whole catalog (deduped per dataset), so each
  // format/tag pill shows how many datasets carry it — mirrors the facet counts.
  const formatCounts = useMemo(() => {
    const m = new Map<string, number>()
    datasets.forEach((d) => new Set(d.formats).forEach((f) => m.set(f, (m.get(f) ?? 0) + 1)))
    return m
  }, [datasets])
  const tagCounts = useMemo(() => {
    const m = new Map<string, number>()
    datasets.forEach((d) => new Set(d.tags).forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)))
    return m
  }, [datasets])

  // Sync filters from the URL (?q=, ?programme=, ?publisher=) once the router is
  // ready, so links from the home page and the browse pages pre-filter the catalog.
  // Each param names the CKAN concept it filters on — no more `dept` standing in for
  // an org that the UI called a topic.
  useEffect(() => {
    if (!router.isReady) return
    setQ(typeof router.query.q === 'string' ? router.query.q : '')
    setProgramme(typeof router.query.programme === 'string' ? router.query.programme : '')
    setPublisher(typeof router.query.publisher === 'string' ? router.query.publisher : '')
  }, [router.isReady, router.query.q, router.query.programme, router.query.publisher])

  const toggleFormat = (f: string) =>
    setFmts((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]))
  const toggleTag = (t: string) =>
    setTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return datasets.filter((d) => {
      if (programme && !d.groups.some((g) => g.name === programme)) return false
      if (publisher && d.namespace !== publisher) return false
      if (fmts.length && !fmts.some((f) => d.formats.includes(f))) return false
      if (tags.length && !tags.some((t) => d.tags.includes(t))) return false
      if (needle) {
        const hay = `${d.name} ${d.description} ${d.org} ${d.tags.join(' ')}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }, [datasets, q, programme, publisher, fmts, tags])

  const sorted = useMemo(() => {
    const arr = [...results]
    switch (sort) {
      case 'oldest':
        return arr.sort((a, b) => (a.modified || '').localeCompare(b.modified || ''))
      case 'az':
        return arr.sort((a, b) => a.name.localeCompare(b.name))
      case 'za':
        return arr.sort((a, b) => b.name.localeCompare(a.name))
      case 'recent':
      default:
        return arr.sort((a, b) => (b.modified || '').localeCompare(a.modified || ''))
    }
  }, [results, sort])

  // Client-side pagination over the sorted results.
  const [page, setPage] = useState(1)
  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE))
  // Snap back to page 1 whenever the result set or its order changes.
  useEffect(() => setPage(1), [q, programme, publisher, fmts, tags, sort])
  // Guard against the current page falling past the end (e.g. results shrank).
  const safePage = Math.min(page, totalPages)
  const paged = useMemo(
    () => sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [sorted, safePage]
  )
  const goToPage = (p: number) => {
    setPage(Math.min(totalPages, Math.max(1, p)))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const activeProgrammeTitle = programmes.find((p) => p.slug === programme)?.title
  const activePublisherTitle = publishers.find((p) => p.slug === publisher)?.title
  const hasFilters = Boolean(q || programme || publisher || fmts.length || tags.length)
  const clearAll = () => {
    setQ('')
    setProgramme('')
    setPublisher('')
    setFmts([])
    setTags([])
    router.replace('/search', undefined, { shallow: true })
  }

  return (
    <>
      <Head>
        <title>Datasets — Vital Strategies Data Portal</title>
      </Head>

      {/* page header band */}
      <div className="border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8">
          <nav className="mb-3 text-sm text-gray-500">
            <Link href="/" className="hover:text-brand">Home</Link>
            <span className="mx-2">/</span>
            <span className="text-gray-700">Datasets</span>
          </nav>
          <h1 className="text-4xl leading-[1.05] text-ink sm:text-5xl">Datasets</h1>
          <p className="mt-5 max-w-2xl text-lg text-gray-600">
            {datasets.length} public health datasets, served live from the programme data catalog.
          </p>
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[16rem_1fr]">
        {/* Facet sidebar */}
        <aside>
          <div className="space-y-7">
            <div>
              <label htmlFor="catalog-search" className="mb-2 block text-sm font-semibold text-gray-700">
                Search
              </label>
              <input
                id="catalog-search"
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Filter datasets…"
                className="w-full rounded-md border border-gray-300 px-3 py-2.5 text-sm shadow-sm max-sm:text-base focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/40 sm:py-2"
              />
            </div>

            <FacetList
              legend="Programme area"
              allLabel="All programme areas"
              allCount={datasets.length}
              values={programmes}
              selected={programme}
              onSelect={setProgramme}
              expanded={showAllProgrammes}
              onToggleExpanded={() => setShowAllProgrammes((v) => !v)}
            />

            <FacetList
              legend="Publisher"
              allLabel="All publishers"
              allCount={datasets.length}
              values={publishers}
              selected={publisher}
              onSelect={setPublisher}
              expanded={showAllPublishers}
              onToggleExpanded={() => setShowAllPublishers((v) => !v)}
            />

            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-semibold text-gray-700">Format</legend>
              <div className="flex flex-wrap gap-2">
                {(showAllFormats ? formats : formats.slice(0, FACET_LIMIT)).map((f) => (
                  <button
                    key={f}
                    onClick={() => toggleFormat(f)}
                    className={`rounded-none border px-3.5 py-1.5 text-sm font-medium transition-colors sm:px-3 sm:py-1 sm:text-xs ${
                      fmts.includes(f)
                        ? 'border-brand bg-brand text-white'
                        : 'border-gray-300 text-gray-600 hover:border-brand hover:text-brand'
                    }`}
                  >
                    {f}
                    <span className={fmts.includes(f) ? 'ml-1.5 text-white/80' : 'ml-1.5 text-gray-500'}>
                      {formatCounts.get(f) ?? 0}
                    </span>
                  </button>
                ))}
              </div>
              <ShowMore
                open={showAllFormats}
                hidden={formats.length - FACET_LIMIT}
                onToggle={() => setShowAllFormats((v) => !v)}
              />
            </fieldset>

            {allTags.length > 0 && (
              <fieldset className="min-w-0">
                <legend className="mb-2 text-sm font-semibold text-gray-700">Tags</legend>
                <div className="flex flex-wrap gap-2">
                  {(showAllTags ? allTags : allTags.slice(0, FACET_LIMIT)).map((t) => (
                    <button
                      key={t}
                      onClick={() => toggleTag(t)}
                      className={`rounded-none border px-3 py-1 text-sm font-medium transition-colors sm:text-xs ${
                        tags.includes(t)
                          ? 'border-brand bg-brand text-white'
                          : 'border-gray-300 text-gray-600 hover:border-brand hover:text-brand'
                      }`}
                    >
                      {t}
                      <span className={tags.includes(t) ? 'ml-1.5 text-white/80' : 'ml-1.5 text-gray-500'}>
                        {tagCounts.get(t) ?? 0}
                      </span>
                    </button>
                  ))}
                </div>
                <ShowMore
                  open={showAllTags}
                  hidden={allTags.length - FACET_LIMIT}
                  onToggle={() => setShowAllTags((v) => !v)}
                />
              </fieldset>
            )}

            {hasFilters && (
              <button onClick={clearAll} className="block w-full text-right text-sm font-medium text-brand hover:text-brand-dark">
                Clear all filters
              </button>
            )}
          </div>
        </aside>

        {/* Results */}
        <div>
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="text-sm text-gray-500">
              {results.length} {results.length === 1 ? 'result' : 'results'}
              {activeProgrammeTitle && (
                <> in <span className="font-medium text-gray-700">{activeProgrammeTitle}</span></>
              )}
              {activePublisherTitle && (
                <> from <span className="font-medium text-gray-700">{activePublisherTitle}</span></>
              )}
              {q && <> for &ldquo;<span className="font-medium text-gray-700">{q}</span>&rdquo;</>}
            </p>

            {results.length > 0 && (
              <label className="relative shrink-0 text-sm text-gray-500">
                <span className="sr-only">Sort datasets by</span>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as Sort)}
                  className="cursor-pointer appearance-none rounded bg-transparent py-1 pl-2 pr-6 text-sm text-gray-500 hover:text-gray-700 focus:text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand/30"
                >
                  {SORTS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <ChevronDownIcon className="pointer-events-none absolute right-1 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              </label>
            )}
          </div>

          {results.length === 0 ? (
            <div className="rounded-xl border-2 border-dashed border-gray-200 p-12 text-center text-gray-400">
              <p className="text-lg font-medium">No datasets match your filters</p>
              <button onClick={clearAll} className="mt-2 text-sm font-medium text-brand hover:text-brand-dark">
                Clear filters
              </button>
            </div>
          ) : (
            <>
              <div className="grid gap-5 sm:grid-cols-2">
                {paged.map((d) => (
                  <DatasetCard key={`${d.namespace}/${d.slug}`} dataset={d} />
                ))}
              </div>

              {totalPages > 1 && (
                <nav
                  className="mt-8 flex items-center justify-between border-t border-gray-100 pt-4 text-sm"
                  aria-label="Pagination"
                >
                  <button
                    onClick={() => goToPage(safePage - 1)}
                    disabled={safePage === 1}
                    className="rounded-md border border-gray-300 px-3 py-1.5 font-medium text-gray-600 hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-gray-300 disabled:hover:text-gray-600"
                  >
                    Previous
                  </button>
                  <span className="text-gray-500">
                    Page <span className="font-medium text-gray-700">{safePage}</span> of {totalPages}
                  </span>
                  <button
                    onClick={() => goToPage(safePage + 1)}
                    disabled={safePage === totalPages}
                    className="rounded-md border border-gray-300 px-3 py-1.5 font-medium text-gray-600 hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-gray-300 disabled:hover:text-gray-600"
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          )}
        </div>
      </div>
    </>
  )
}
