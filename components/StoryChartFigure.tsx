import Link from 'next/link'
import BarChart from './BarChart'
import type { StoryChart } from '../lib/stories'

// A chart inside a data story: title, scope note, the chart, and where it came from.
// Same anatomy as the homepage featured chart, so a figure reads the same wherever it
// appears — and always carries its own provenance.
export default function StoryChartFigure({ chart }: { chart: StoryChart }) {
  if (chart.error) {
    // A story is prose plus data; if the data cannot be read, say so in place rather
    // than leaving a gap the reader will misread as a design flourish.
    return (
      <aside className="my-8 border-l-2 border-brand-red bg-ground-cream p-5 font-sans text-sm text-ink">
        <strong className="font-semibold">This chart could not be built.</strong>{' '}
        {chart.error}. The dataset is at{' '}
        <Link href={chart.href} className="text-brand underline">
          {chart.datasetTitle}
        </Link>
        .
      </aside>
    )
  }

  return (
    <figure className="my-10 bg-ground-cream p-6">
      <figcaption className="mb-5">
        <h3 className="font-display text-2xl leading-tight text-ink">{chart.title}</h3>
        {chart.note && (
          <p className="mt-2 font-sans text-sm leading-snug text-gray-500">{chart.note}</p>
        )}
      </figcaption>
      <BarChart {...chart.spec} theme="light" />
      <p className="mt-3 font-sans text-xs text-gray-500">
        Computed from{' '}
        <Link href={chart.href} className="font-medium text-brand hover:underline">
          {chart.datasetTitle}
        </Link>{' '}
        when this page loaded.
      </p>
    </figure>
  )
}
