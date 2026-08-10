import Link from 'next/link'
import { ArrowRightIcon, HashtagIcon } from '@heroicons/react/24/outline'
import { datasetHref, type DatasetCard as Card } from '../lib/ckan'
import Badge, { formatTone } from './Badge'
import { programmeIcon, publisherIcon } from './facetIcons'

// A single dataset tile. Visual anchor: an icon tile; clear hierarchy of
// publisher → title → description; a divided footer with formats, resource count,
// and an animated "View" affordance.
export default function DatasetCard({ dataset }: { dataset: Card }) {
  // Prefer the dataset's first programme area for the icon (it says what the data is
  // ABOUT); fall back to the publisher when the dataset has no programme group yet.
  const primaryProgramme = dataset.groups[0]?.name
  const Icon = primaryProgramme ? programmeIcon(primaryProgramme) : publisherIcon(dataset.namespace)
  return (
    <Link
      href={datasetHref(dataset)}
      className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white p-5 transition-all duration-200 hover:-translate-y-1 hover:border-brand/40 hover:shadow-xl hover:shadow-brand/5"
    >
      {/* Top accent bar revealed on hover — flat coral, not an indigo gradient. The
          brand's accents are single hard-edged colours; gradients read as generic. */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-brand-red transition-transform duration-300 group-hover:scale-x-100"
      />

      <div className="flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand transition-colors group-hover:bg-brand group-hover:text-white">
          <Icon className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-gray-400">{dataset.org}</p>
          <h3 className="mt-1 line-clamp-2 text-base font-semibold leading-snug text-gray-900 group-hover:text-brand">
            {dataset.name}
          </h3>
        </div>
      </div>

      {dataset.description && (
        <p className="mt-3 line-clamp-2 text-base text-gray-500 sm:text-sm">{dataset.description}</p>
      )}

      {/* tags */}
      {dataset.tags.length > 0 && (
        <div className="mb-4 mt-2 flex flex-wrap items-center gap-1.5" title={dataset.tags.join(', ')}>
          <HashtagIcon className="h-3.5 w-3.5 text-gray-300" />
          {dataset.tags.slice(0, 3).map((t) => (
            <span key={t} className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-500">
              {t}
            </span>
          ))}
          {dataset.tags.length > 3 && (
            <span className="text-xs text-gray-400">+{dataset.tags.length - 3}</span>
          )}
        </div>
      )}

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-gray-100 pt-3.5 text-sm">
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
        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-brand">
          View
          <ArrowRightIcon className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
        </span>
      </div>
    </Link>
  )
}
