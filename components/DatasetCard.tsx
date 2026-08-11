import Link from 'next/link'
import { datasetHref, type DatasetCard as Card } from '../lib/ckan'
import Badge, { formatTone } from './Badge'

// A single dataset tile: publisher → title → description → tags → formats.
//
// Type-led, no icon. The previous version led with a generic heroicon in a tinted square,
// picked from the dataset's programme area. Two problems with that: the icons were doing
// no work — a folder or a chart glyph says nothing a reader can use, and several datasets
// fell back to the same one — and it is the stock product-card pattern, which is exactly
// what the browse rows were moved away from. The publisher name in the eyebrow position
// carries the same "what is this" job with actual information in it.
export default function DatasetCard({ dataset }: { dataset: Card }) {
  return (
    <Link
      href={datasetHref(dataset)}
      className="group relative flex h-full flex-col overflow-hidden border border-gray-200 bg-white p-5 transition-colors hover:border-brand"
    >
      {/* Top accent bar revealed on hover — flat coral, not an indigo gradient. The
          brand's accents are single hard-edged colours; gradients read as generic. */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-brand-red transition-transform duration-300 group-hover:scale-x-100"
      />

      <p className="eyebrow text-gray-400">{dataset.org}</p>
      <h3 className="font-display mt-2 line-clamp-2 text-xl leading-snug text-ink transition-colors group-hover:text-brand">
        {dataset.name}
      </h3>

      {dataset.description && (
        <p className="mt-2.5 line-clamp-2 text-base text-gray-500">{dataset.description}</p>
      )}

      {dataset.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" title={dataset.tags.join(', ')}>
          {dataset.tags.slice(0, 3).map((t) => (
            <span key={t} className="border border-gray-200 px-2 py-0.5 font-sans text-xs text-gray-500">
              {t}
            </span>
          ))}
          {dataset.tags.length > 3 && (
            <span className="font-sans text-xs text-gray-400">+{dataset.tags.length - 3}</span>
          )}
        </div>
      )}

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-gray-100 pt-4 font-sans text-sm">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          {dataset.formatCounts.slice(0, 3).map(({ format, count }) => (
            <Badge key={format} tone={formatTone(format)}>
              {format} {count}
            </Badge>
          ))}
          {dataset.formatCounts.length > 3 && (
            <span className="text-xs text-gray-400">+{dataset.formatCounts.length - 3}</span>
          )}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1.5 font-semibold text-brand">
          View
          <span aria-hidden="true" className="transition-transform duration-200 group-hover:translate-x-1">
            &rarr;
          </span>
        </span>
      </div>
    </Link>
  )
}
