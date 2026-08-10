import Head from 'next/head'
import Link from 'next/link'
import type { GetServerSideProps } from 'next'
import { listStories, type StoryMeta } from '../../lib/stories'

type Props = { stories: StoryMeta[] }

export const getServerSideProps: GetServerSideProps<Props> = async () => ({
  props: { stories: listStories() },
})

function fmtDate(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' })
}

export default function Stories({ stories }: Props) {
  return (
    <>
      <Head>
        <title>Data stories — Vital Strategies Data Portal</title>
        <meta
          name="description"
          content="Short written analyses of the data in this portal, with charts computed from the published datasets."
        />
      </Head>

      <div className="border-b border-gray-200 bg-ground-white">
        <div className="mx-auto max-w-6xl px-4 py-16">
          <nav className="mb-3 font-sans text-sm text-gray-500">
            <Link href="/" className="hover:text-brand">Home</Link>
            <span className="mx-2">/</span>
            <span className="text-gray-700">Data stories</span>
          </nav>
          <p className="eyebrow text-brand-red">Analysis</p>
          <h1 className="mt-4 text-4xl leading-[1.05] text-ink sm:text-5xl">Data stories</h1>
          <p className="mt-5 max-w-2xl text-lg text-gray-600">
            Short written analyses of what the datasets in this portal actually show. Every
            chart is computed from the published data when the page loads, so a story cannot
            drift from the catalog it draws on.
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 py-20">
        {stories.length === 0 ? (
          <p className="text-gray-500">No stories published yet.</p>
        ) : (
          <div className="grid gap-x-12 sm:grid-cols-2">
            {stories.map((s) => (
              <Link
                key={s.slug}
                href={`/stories/${s.slug}`}
                className="group border-t-2 border-gray-200 py-6 transition-colors hover:border-brand-red"
              >
                {s.date && (
                  <span className="eyebrow block text-gray-400">{fmtDate(s.date)}</span>
                )}
                <span className="font-display mt-3 block text-2xl leading-tight text-ink transition-colors group-hover:text-brand">
                  {s.title}
                </span>
                <span className="mt-3 block text-base text-gray-600">{s.summary}</span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
