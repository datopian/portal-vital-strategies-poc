import Head from 'next/head'
import Link from 'next/link'
import type { GetServerSideProps } from 'next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { getReport, type Report } from '../../lib/reports'
import { ckan } from '../../lib/ckan'
import ReportChartFigure from '../../components/ReportChartFigure'

type RelatedDataset = { slug: string; title: string; href: string }
type Props = { report: Report; related: RelatedDataset[] }

export const getServerSideProps: GetServerSideProps<Props> = async ({ params }) => {
  const report = await getReport(String(params?.slug))
  if (!report) return { notFound: true }

  // Resolve the related datasets to real titles and URLs, so a report never links to a
  // slug that has since been renamed or removed.
  const related: RelatedDataset[] = []
  for (const slug of report.meta.relatedDatasets) {
    try {
      const pkg = await ckan.getDatasetDetails(slug)
      related.push({
        slug,
        title: pkg.title || slug,
        href: `/@${pkg.organization?.name || 'dataset'}/${slug}`,
      })
    } catch {
      // Left out rather than rendered as a dead link.
    }
  }
  return { props: { report, related } }
}

// timeZone: 'UTC' matters. A frontmatter date is date-only ("2026-08-10"), which
// Date parses as UTC midnight; formatting that in a negative-offset zone renders the
// previous day, so every report was displaying one day early.
function fmtDate(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('en-GB', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC',
      })
}

export default function ReportPage({ report, related }: Props) {
  const { meta, blocks } = report
  return (
    <>
      <Head>
        <title>{meta.title} — Vital Strategies Data Portal</title>
        <meta name="description" content={meta.summary} />
      </Head>

      {/* Header band: cream, so a report reads as editorial rather than as another
          catalog surface. */}
      <div className="border-b border-sand-300 bg-ground-cream">
        <div className="mx-auto max-w-3xl px-4 py-16">
          <nav className="mb-3 font-sans text-sm text-gray-500">
            <Link href="/" className="hover:text-brand">Home</Link>
            <span className="mx-2">/</span>
            <Link href="/reports" className="hover:text-brand">Reports</Link>
          </nav>
          <p className="eyebrow text-brand-red">{fmtDate(meta.date) || 'Analysis'}</p>
          <h1 className="mt-4 text-4xl leading-[1.06] text-ink sm:text-5xl">{meta.title}</h1>
          <p className="mt-6 text-lg leading-relaxed text-gray-600 lg:text-xl">{meta.summary}</p>
        </div>
      </div>

      <article className="mx-auto max-w-3xl px-4 py-16">
        {blocks.map((block, i) =>
          block.kind === 'chart' ? (
            <ReportChartFigure key={i} chart={block} />
          ) : (
            <div
              key={i}
              /* Serif body at a comfortable measure; headings stay on the display face.
                 prose-headings:font-normal because the brand's serif headlines are light. */
              className="prose prose-lg max-w-none prose-headings:font-display prose-headings:font-normal prose-headings:text-ink prose-p:text-ink/85 prose-a:text-brand prose-strong:text-ink prose-code:font-sans prose-code:text-sm"
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{block.markdown}</ReactMarkdown>
            </div>
          )
        )}

        {related.length > 0 && (
          <section className="mt-16 border-t-2 border-brand-red pt-8">
            <h2 className="font-display text-2xl leading-tight text-ink">The data behind this</h2>
            <div className="mt-5 grid gap-x-12 sm:grid-cols-2">
              {related.map((d) => (
                <Link
                  key={d.slug}
                  href={d.href}
                  className="group flex items-baseline justify-between gap-4 border-t border-gray-200 py-4 transition-colors hover:border-brand-red"
                >
                  <span className="font-display text-lg text-ink transition-colors group-hover:text-brand">
                    {d.title}
                  </span>
                  <span aria-hidden="true" className="text-gray-300 transition-colors group-hover:text-brand-red">
                    &rarr;
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </article>
    </>
  )
}
