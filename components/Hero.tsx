import Link from 'next/link'
import type { ComponentType, SVGProps } from 'react'
import SearchBar from './SearchBar'

export type HeroStat = {
  value: string
  label: string
  icon?: ComponentType<SVGProps<SVGSVGElement>>
}

// Full-bleed statement hero, modelled on how vitalstrategies.org actually opens: one
// large light-serif sentence carrying the message, a small coral eyebrow above it, and
// nothing competing alongside.
//
// Three things changed from the version this replaces, all of which made it read as
// generic product UI rather than as their brand:
//   - It was a TWO-COLUMN hero with a chart panel beside the copy. Their heroes are
//     single-column statements; the chart now gets its own featured band below.
//   - The headline was a product name at 48px. Their h1 is a sentence and their type
//     scale runs 55-180px, so the statement leads and the product name drops to the
//     eyebrow.
//   - It carried a dotted grid and a giant chevron watermark. Neither exists anywhere
//     on their site — both were inherited from the Santa Monica template.
export default function Hero({
  eyebrow,
  statement,
  description,
  suggestedQueries,
  stats,
}: {
  eyebrow: string
  statement: string
  description: string
  suggestedQueries: string[]
  stats: HeroStat[]
}) {
  return (
    // Blue topper. Measured from their live DOM: `.hp-topper` sits directly on `.main`
    // (#121e87) OUTSIDE the white `.page-outer` that wraps every module below it, with a
    // white h1 at 52px. So the blue is the HERO ONLY — not the page, and not a band in an
    // alternating rhythm. Both of those were previous wrong readings.
    <section className="bg-ground-blue text-white">
      <div className="mx-auto max-w-6xl px-4 py-16 lg:py-20">
        <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-14">
          <div>
        {/* Gold reads better than coral on the indigo ground; both are their accents. */}
        <p className="eyebrow text-brand-green">{eyebrow}</p>
        {/* Their headline sizes: ~56-82px on desktop. leading-[1.02] matches their
            line-height ≈ font-size headline rule. */}
        <h1 className="mt-5 text-4xl leading-[1.05] text-white sm:text-5xl lg:text-[3.25rem] lg:leading-[1.06]">
          {statement}
        </h1>
        <p className="mt-7 max-w-xl text-lg text-white/80 lg:text-xl">{description}</p>

        <div className="mt-10 max-w-lg">
          <SearchBar placeholder="Search datasets" />
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {suggestedQueries.map((q) => (
            <Link
              key={q}
              href={`/search?q=${encodeURIComponent(q)}`}
              className="border border-white/40 px-3.5 py-1.5 font-sans text-sm text-white transition-colors hover:border-white hover:bg-white hover:text-brand sm:px-3 sm:py-1"
            >
              {q}
            </Link>
          ))}
        </div>
          </div>

          {/* Two square photo panels stepped diagonally, overlapping at the corner. The
              upper-left panel sits under the lower-right one, which carries a blue ring in
              the hero's own ground colour so the overlap reads as a deliberate offset
              rather than two images colliding. Square corners and hard edges throughout —
              no rounding, no shadow.

              Hidden below `lg`: on a phone the panels pushed the search box and the stats
              well down the page, and the diagonal only ever applied from `lg` up.
              Images are self-hosted square crops of the client's own photography (see the
              README) rather than hotlinks, so the hero cannot break if the source moves. */}
          <div className="hidden grid-cols-2 gap-4 lg:grid lg:grid-cols-3 lg:gap-6">
            <figure className="col-start-1 row-start-1 m-0 lg:col-end-3">
              <img
                src="/hero-safe-streets.webp"
                alt="A community health worker talking with parents and schoolchildren on a residential street during safe-streets data collection in León."
                width={900}
                height={900}
                className="aspect-square w-full object-cover"
                loading="eager"
              />
            </figure>
            <figure className="relative z-10 col-start-2 row-start-1 m-0 lg:col-start-2 lg:col-end-4 lg:row-start-2 lg:-mb-20 lg:-translate-x-12 lg:-translate-y-20 lg:outline lg:outline-[6px] lg:outline-ground-blue">
              <img
                src="/hero-reimagine-public-health.webp"
                alt="Public health officials in discussion around a meeting table, beside a Vital Strategies “Reimagine Public Health” banner."
                width={900}
                height={900}
                className="aspect-square w-full object-cover"
                loading="lazy"
              />
            </figure>
          </div>
        </div>

        {/* Stats as large figures on a coral-ruled row — their numbers are display-scale,
            not caption-scale beside an icon tile. */}
        <dl className="mt-14 grid gap-8 border-t border-white/25 pt-8 sm:grid-cols-3">
          {stats.map((s) => (
            <div key={s.label} className="border-l-2 border-brand-red pl-4">
              <dt className="font-display text-4xl leading-none text-white">{s.value}</dt>
              <dd className="eyebrow mt-2 text-white/60">{s.label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}
