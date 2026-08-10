import Link from 'next/link'
import type { ReactNode } from 'react'

// Consistent section header: a coral accent rule, title, optional subtitle, and an
// optional right-aligned link. Used across the home and listing pages.
//
// The rule is square and coral because that is how the brand reads — their accents are
// hard-edged and #ff5054 is a co-primary, not a garnish.
export default function SectionHeading({
  title,
  subtitle,
  linkHref,
  linkLabel,
  children,
  // 'dark' = sitting on the blue homepage ground; 'light' = on white/cream.
  tone = 'light',
}: {
  title: string
  subtitle?: string
  linkHref?: string
  linkLabel?: string
  children?: ReactNode
  tone?: 'light' | 'dark'
}) {
  const dark = tone === 'dark'
  return (
    <div className="mb-9 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="h-9 w-1.5 shrink-0 bg-brand-red" />
          <h2 className={`font-display text-3xl leading-tight sm:text-4xl ${dark ? 'text-white' : 'text-ink'}`}>{title}</h2>
        </div>
        {subtitle && <p className={`mt-2.5 max-w-2xl pl-4 text-base ${dark ? 'text-white/70' : 'text-gray-500'}`}>{subtitle}</p>}
      </div>
      {linkHref && linkLabel && (
        <Link href={linkHref} className={`shrink-0 font-sans text-base font-semibold ${dark ? 'text-white hover:text-brand-green' : 'brand-underline text-brand'}`}>
          {linkLabel} &rarr;
        </Link>
      )}
      {children}
    </div>
  )
}
