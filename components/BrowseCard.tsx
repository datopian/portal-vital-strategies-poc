import Link from 'next/link'
import type { Facet } from '../lib/ckan'

// Browse tile linking to the catalog pre-filtered to one facet value. `axis` picks the
// search query param, so a tile can never link to a filter of the wrong kind.
//
// Type-led, not icon-led: the previous version was an icon tile in a tinted square with
// the title in body-weight sans — the generic card pattern this frontend arrived with.
// With no photography in the design, type and rule work carry the brand, so this is a
// large light-serif label with the count set as a figure and a coral rule that fills in
// on hover.
export default function BrowseCard({
  facet,
  axis,
  tone = 'light',
}: {
  facet: Facet
  axis: 'programme' | 'publisher'
  tone?: 'light' | 'dark'
}) {
  const dark = tone === 'dark'
  return (
    <Link
      href={`/search?${axis}=${encodeURIComponent(facet.slug)}`}
      className={`group flex items-baseline justify-between gap-4 border-t-2 py-5 transition-colors hover:border-brand-red ${dark ? 'border-white/25' : 'border-gray-200'}`}
    >
      <span className="min-w-0">
        <span className={`font-display block text-2xl leading-tight transition-colors ${dark ? 'text-white group-hover:text-brand-green' : 'text-ink group-hover:text-brand'}`}>
          {facet.title}
        </span>
        <span className={`eyebrow mt-2 block ${dark ? 'text-white/55' : 'text-gray-400'}`}>
          {facet.count} {facet.count === 1 ? 'dataset' : 'datasets'}
        </span>
      </span>
      <span
        aria-hidden="true"
        className={`shrink-0 translate-x-0 text-2xl transition-all duration-200 group-hover:translate-x-1 group-hover:text-brand-red ${dark ? 'text-white/40' : 'text-gray-300'}`}
      >
        &rarr;
      </span>
    </Link>
  )
}
