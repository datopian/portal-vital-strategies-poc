import type { ReactNode } from 'react'

// Small pill used for dataset metadata. `tone` maps to the Vital Strategies palette.
type Tone = 'navy' | 'green' | 'red' | 'gray'

// Tints stay light; text uses a darkened variant so each pill clears WCAG AA.
// The raw brand teal (#2ad2c9) and orange (#fe5000) are too light to read as
// text, so darker shades are used for the label only.
const TONES: Record<Tone, string> = {
  navy: 'bg-brand/10 text-brand-dark',
  green: 'bg-brand-green/15 text-[#0b6b66]',
  red: 'bg-brand-red/10 text-[#b83c00]',
  gray: 'bg-gray-100 text-gray-700',
}

export default function Badge({
  children,
  tone = 'gray',
  className = '',
}: {
  children: ReactNode
  tone?: Tone
  className?: string
}) {
  return (
    <span
      className={`inline-flex items-center rounded-none px-3 py-1 font-sans text-sm font-medium sm:px-2.5 sm:py-0.5 sm:text-xs ${TONES[tone]} ${className}`}
    >
      {children}
    </span>
  )
}

// Pick a stable tone for a file format so badges are color-consistent across pages.
export function formatTone(format: string): Tone {
  const f = format.toUpperCase()
  if (f === 'CSV' || f === 'TSV' || f === 'XLSX' || f === 'XLS') return 'green'
  if (f === 'PDF') return 'red'
  return 'navy'
}
