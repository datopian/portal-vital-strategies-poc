import Head from 'next/head'
import Link from 'next/link'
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
import { CircleStackIcon, Squares2X2Icon, BuildingLibraryIcon } from '@heroicons/react/24/outline'
import Hero, { type HeroStat } from '../components/Hero'
import { listReports, getReport, type ReportMeta, type ReportChart } from '../lib/reports'
import DatasetCard from '../components/DatasetCard'
import BrowseCard from '../components/BrowseCard'
import SectionHeading from '../components/SectionHeading'
import BarChart from '../components/BarChart'

// Chips are query strings, so keep them to terms the migrated catalog actually
// matches (tobacco/diabetes/hypertension/alcohol from STEPS, natality for Mexico,
// mortality for the Brasil GBD tables).
const SUGGESTED_QUERIES = ['tobacco', 'mortality', 'diabetes', 'natality']

type Props = {
  total: number
  programmes: Facet[]
  publishers: Facet[]
  recent: Card[]
  // The featured report: its metadata plus the first chart from its body, so the
  // homepage shows the report's own visual rather than a separately-maintained one.
  featured: { meta: ReportMeta; chart: ReportChart | null } | null
  reports: ReportMeta[]
}

export const getServerSideProps: GetServerSideProps<Props> = async () => {
  const { datasets, count } = await ckan.packageSearch({
    offset: 0,
    limit: MAX_DATASETS,
    tags: [],
    orgs: ORG_FILTER,
    groups: GROUP_FILTER,
  })
  const cards = datasets.map(toCard)
  const programmes = programmeCounts(cards)
  const publishers = publisherCounts(cards)
  const recent = [...cards]
    .sort((a, b) => (b.modified || '').localeCompare(a.modified || ''))
    .slice(0, 6)
  // Real numbers from a real dataset, read out of the DataStore at request time.
  // Returns null rather than throwing, so a backend hiccup costs the chart, not the page.
  // Feature the most recent report, and lift its first chart onto the homepage.
  const all = listReports()
  let featured: Props['featured'] = null
  if (all.length) {
    const full = await getReport(all[0].slug)
    const firstChart = full?.blocks.find((b): b is ReportChart => b.kind === 'chart' && !b.error) ?? null
    featured = { meta: all[0], chart: firstChart }
  }
  return {
    props: {
      total: count,
      programmes,
      publishers,
      recent,
      featured,
      // Every report. The featured band above is a promotion, not a listing, so the
      // featured report appears here too rather than being held back.
      reports: all,
    },
  }
}

export default function Home({ total, programmes, publishers, recent, featured, reports }: Props) {
  const stats: HeroStat[] = [
    { value: String(total), label: 'Datasets', icon: CircleStackIcon },
    { value: String(programmes.length), label: 'Programme areas', icon: Squares2X2Icon },
    { value: String(publishers.length), label: 'Publishers', icon: BuildingLibraryIcon },
  ]

  return (
    <>
      <Head>
        <title>Vital Strategies Data Portal</title>
        <meta
          name="description"
          content="The Vital Strategies Data Portal — open public health data across tobacco control, road safety, air quality, overdose prevention and civil registration."
        />
      </Head>

      <Hero
        eyebrow="Vital Strategies Data Portal"
        statement="The evidence behind public health, open to everyone."
        description="Data from Vital Strategies programmes — tobacco control, alcohol policy, civil registration and vital statistics — published as open records you can explore, query and download."
        suggestedQueries={SUGGESTED_QUERIES}
        stats={stats}
      />

      {/* Featured report. This band used to show a standalone chart maintained separately
          from the reports; it now features an actual report and lifts the first chart out
          of its body, so there is one place a finding is authored. */}
      {featured && (
        <section className="bg-ground-darkblue text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 lg:grid-cols-2 lg:py-20">
            <div>
              <p className="eyebrow text-brand-red">Featured report</p>
              <h2 className="font-display mt-4 text-3xl leading-tight text-white sm:text-4xl">
                {featured.meta.title}
              </h2>
              <p className="mt-4 text-base leading-relaxed text-white/75">{featured.meta.summary}</p>
              <Link
                href={`/reports/${featured.meta.slug}`}
                className="mt-6 inline-block border-b border-brand-green pb-1 font-sans text-base font-semibold text-white hover:text-brand-green"
              >
                Read the report &rarr;
              </Link>
            </div>
            {featured.chart && (
              <figure className="bg-ground-cream p-6">
                <figcaption className="mb-5">
                  <h3 className="font-display text-2xl leading-tight text-ink">
                    {featured.chart.title}
                  </h3>
                  {featured.chart.note && (
                    <p className="mt-2 font-sans text-sm leading-snug text-gray-500">
                      {featured.chart.note}
                    </p>
                  )}
                </figcaption>
                <BarChart {...featured.chart.spec} theme="light" />
                <p className="mt-3 font-sans text-xs text-gray-500">
                  Computed from{' '}
                  <Link href={featured.chart.href} className="font-medium text-brand hover:underline">
                    {featured.chart.datasetTitle}
                  </Link>{' '}
                  when this page loaded.
                </p>
              </figure>
            )}
          </div>
        </section>
      )}

      {/* Reports — narrative analysis, above the browse surfaces because it is the
          most immediately readable thing the portal offers. */}
      {reports.length > 0 && (
        <section className="bg-ground-white text-ink">
          <div className="mx-auto max-w-6xl px-4 py-20">
            <SectionHeading
              title="Reports"
              subtitle="Short analyses of what these datasets show, with charts computed from the published data."
              linkHref="/reports"
              linkLabel="All reports"
            />
            <div className="grid gap-x-12 sm:grid-cols-2">
              {reports.map((s) => (
                <Link
                  key={s.slug}
                  href={`/reports/${s.slug}`}
                  className="group border-t-2 border-gray-200 py-6 transition-colors hover:border-brand-red"
                >
                  <span className="font-display block text-2xl leading-tight text-ink transition-colors group-hover:text-brand">
                    {s.title}
                  </span>
                  <span className="mt-3 block text-base text-gray-600">{s.summary}</span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Recently updated */}
      <section className="bg-ground-white text-ink">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <SectionHeading title="Recently updated" linkHref="/search" linkLabel="All datasets" />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((d) => (
              <DatasetCard key={`${d.namespace}/${d.slug}`} dataset={d} />
            ))}
          </div>
        </div>
      </section>

      {/* Browse by programme area (CKAN group) */}
      <section className="mx-auto max-w-6xl bg-ground-white px-4 py-20 text-ink">
        <SectionHeading
          title="Browse by programme area"
          subtitle="What public health programme the data serves."
          linkHref="/programmes"
          linkLabel="All programme areas"
        />
        <div className="grid gap-x-12 sm:grid-cols-2">
          {programmes.map((p) => (
            <BrowseCard key={p.slug} facet={p} axis="programme" />
          ))}
        </div>
      </section>

      {/* Browse by publisher (CKAN org) — a separate axis, not a relabelling of the above */}
      <section className="bg-ground-white text-ink">
        <div className="mx-auto max-w-6xl px-4 py-20">
          <SectionHeading
            title="Browse by publisher"
            subtitle="Who published the data."
            linkHref="/publishers"
            linkLabel="All publishers"
          />
          <div className="grid gap-x-12 sm:grid-cols-2">
            {publishers.map((p) => (
              <BrowseCard key={p.slug} facet={p} axis="publisher" />
            ))}
          </div>
        </div>
      </section>

      {/* Action box — their homepage closes on full-bleed CTA bands (two of them,
          `hp__section--action-box`), not an inset card. */}
      <section className="bg-ground-white">
        <div className="mx-auto max-w-6xl px-4 py-20">
         <div className="bg-ground-cream px-6 py-14 text-center text-ink sm:px-12">
          <h2 className="font-display mx-auto max-w-3xl text-3xl leading-tight text-ink sm:text-[2.75rem]">
            Data that makes the case
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-gray-600">
            Every dataset is documented, openly licensed, and served live from the programme
            data catalog — with a machine-readable API for reuse.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-4">
            <Link
              href="/search"
              className="bg-brand-red px-6 py-3 font-sans text-base font-semibold text-white transition-colors hover:bg-ink"
            >
              Explore datasets
            </Link>
            <Link
              href="/programmes"
              className="border border-ink/30 px-6 py-3 font-sans text-base font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
            >
              Browse programme areas
            </Link>
          </div>
         </div>
        </div>
      </section>
    </>
  )
}
