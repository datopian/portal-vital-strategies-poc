import Head from 'next/head'
import Link from 'next/link'
import type { GetServerSideProps } from 'next'
import {
  ckan,
  toCard,
  publisherCounts,
  ORG_FILTER,
  GROUP_FILTER,
  MAX_DATASETS,
  type Facet,
} from '../lib/ckan'
import BrowseCard from '../components/BrowseCard'

type Props = { publishers: Facet[]; total: number }

export const getServerSideProps: GetServerSideProps<Props> = async () => {
  const { datasets, count } = await ckan.packageSearch({
    offset: 0,
    limit: MAX_DATASETS,
    tags: [],
    orgs: ORG_FILTER,
    groups: GROUP_FILTER,
  })
  const publishers = publisherCounts(datasets.map(toCard))
  return { props: { publishers, total: count } }
}

export default function Publishers({ publishers, total }: Props) {
  return (
    <>
      <Head>
        <title>Publishers — Vital Strategies Data Portal</title>
      </Head>

      <div className="border-b border-gray-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <nav className="mb-3 text-sm text-gray-500">
            <Link href="/" className="hover:text-brand">Home</Link>
            <span className="mx-2">/</span>
            <span className="text-gray-700">Publishers</span>
          </nav>
          <p className="eyebrow text-brand-red">Browse the catalog</p>
          <h1 className="mt-4 text-4xl leading-[1.05] text-ink sm:text-5xl">Publishers</h1>
          <p className="mt-5 max-w-2xl text-lg text-gray-600">
            The organizations that published this data — health ministries, surveillance
            secretariats, survey programmes. {total} datasets across {publishers.length}{' '}
            publishers.
          </p>
          <div className="mt-4 flex flex-wrap gap-2 text-sm">
            <Link
              href="/search"
              className="rounded-none border border-gray-200 px-3.5 py-1.5 font-medium text-brand hover:border-brand hover:bg-brand/5 sm:px-3 sm:py-1"
            >
              All datasets →
            </Link>
            <Link
              href="/programmes"
              className="rounded-none border border-gray-200 px-3.5 py-1.5 font-medium text-gray-600 hover:border-brand hover:text-brand sm:px-3 sm:py-1"
            >
              Browse by programme area →
            </Link>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 py-10">
        <div className="grid gap-x-12 sm:grid-cols-2">
          {publishers.map((p) => (
            <BrowseCard key={p.slug} facet={p} axis="publisher" />
          ))}
        </div>
      </div>
    </>
  )
}
