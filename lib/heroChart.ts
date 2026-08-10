// The homepage hero chart: real numbers out of a real dataset in the catalog.
//
// It used to plot datasets-per-programme-area — a chart about the catalog's own
// metadata, which tells a visitor nothing about public health. This reads the STEPS
// Bangladesh tobacco survey instead, so the hero shows an actual finding and links
// to the dataset it came from.
//
// The rows come from the resource's CSV FILE, parsed server-side. An earlier version
// queried the CKAN DataStore, but this portal deliberately serves plain CSV files and
// has no DataStore tables (see scripts/migrate/files.ts), so a datastore_search here
// 404s. Parsing the file is also the only option that keeps working if the catalog is
// ever served from static storage alone.
//
// Resilience matters here: the home page must not 500 because a file moved.
// buildHeroChart never throws — on any failure it returns null and the hero renders
// without the chart panel. The failure is logged server-side, not swallowed silently.

import Papa from 'papaparse'
import { ckan, fetchResourceText } from './ckan'
import type { ChartSpec } from '../components/BarChart'

export type HeroChart = {
  spec: ChartSpec
  // Section framing (left column): an editorial headline plus context.
  title: string
  subtitle: string
  // Chart framing (inside the panel). Deliberately NOT editorial — chartTitle is the
  // dataset's own indicator label and chartNote states scope, so the chart carries its
  // own provenance and can be read without the surrounding copy.
  chartTitle: string
  chartNote: string
  sourceHref: string
  sourceName: string
}

// What to plot. Kept as one declarative block so re-pointing the hero at a different
// dataset is a config edit, not a rewrite.
const SOURCE = {
  dataset: 'tobacco-use',
  // Resolved by NAME rather than hardcoding a resource id: ids survive re-migration
  // today (the ETL preserves them), but a name is readable and fails loudly.
  resourceName: 'STEPS BD Tobacco Use',
  indicator: 'Percentage who currently smoke tobacco',
  // The table carries Estimated / Lower Bound / Upper Bound for every row; plotting
  // without pinning this would triple-count each age band.
  estimateType: 'Estimated',
  // Rows are one-breakdown-at-a-time: a row is either the national total, or a Sex
  // split, or an Age Group split. This picks the age-band rows.
  breakdown: 'Age Group',
} as const

// Age bands sort numerically by their leading number ("65 +" included), so the x-axis
// reads youngest → oldest regardless of the order CKAN returns rows in.
const bandStart = (label: string): number => {
  const m = label.match(/\d+/)
  return m ? Number(m[0]) : Number.POSITIVE_INFINITY
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim())
  return Number.isFinite(n) ? n : null
}

export async function buildHeroChart(): Promise<HeroChart | null> {
  try {
    const pkg = await ckan.getDatasetDetails(SOURCE.dataset)
    const resource = (pkg.resources || []).find((r) => r.name === SOURCE.resourceName)
    if (!resource?.id) {
      console.warn(`[hero] resource "${SOURCE.resourceName}" not found on ${SOURCE.dataset}`)
      return null
    }

    if (!resource.url) {
      console.warn(`[hero] resource "${SOURCE.resourceName}" has no file url`)
      return null
    }
    const csv = await fetchResourceText(resource.url)
    if (!csv) {
      console.warn(`[hero] could not fetch ${resource.url}`)
      return null
    }
    const parsed = Papa.parse<Record<string, unknown>>(csv, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
    })

    // The filtering the DataStore used to do server-side now happens here.
    const rows = parsed.data.filter(
      (r) =>
        String(r.Indicator ?? '').trim() === SOURCE.indicator &&
        String(r['Type of indicator'] ?? '').trim() === SOURCE.estimateType
    )

    const bands = rows
      .filter((r) => String(r['Demographic Group'] ?? '') === SOURCE.breakdown)
      .map((r) => ({ label: String(r['Age Group'] ?? '').trim(), value: num(r.Percentage) }))
      .filter((b): b is { label: string; value: number } => Boolean(b.label) && b.value !== null)
      .sort((a, b) => bandStart(a.label) - bandStart(b.label))

    if (bands.length < 2) {
      console.warn(`[hero] only ${bands.length} age band(s) for "${SOURCE.indicator}" — skipping chart`)
      return null
    }

    // The national figure, for context in the subtitle. Absent is fine.
    const national = rows.find((r) => String(r['Demographic Group'] ?? '') === 'Total')
    const nationalPct = national ? num(national.Percentage) : null
    const year = num(rows[0]?.Year)

    return {
      spec: {
        categories: bands.map((b) => b.label),
        series: [{ label: SOURCE.indicator, color: '#131e87', values: bands.map((b) => b.value) }],
        unitSuffix: '%',
        // One series — the chart panel's own title says what the bars are, so a legend
        // repeating it is noise.
        showLegend: false,
      },
      title: 'Tobacco use rises with age',
      subtitle: [
        'Bangladesh',
        year ? String(year) : null,
        nationalPct !== null ? `${nationalPct}% of adults overall` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      // From the data, lightly trimmed: the indicator reads "Percentage who currently
      // smoke tobacco", but the values carry a % suffix and the note states the unit, so
      // leading with "Percentage" is redundant in a chart title.
      chartTitle: SOURCE.indicator.replace(/^Percentage who\s+/i, 'Adults who '),
      chartNote:
        `${SOURCE.estimateType} prevalence by ${SOURCE.breakdown.toLowerCase()}, ` +
        `% of adults · STEPS survey, Bangladesh${year ? ` ${year}` : ''}`,
      sourceHref: `/@${pkg.organization?.name ?? 'steps-survey'}/${SOURCE.dataset}`,
      sourceName: pkg.title || SOURCE.dataset,
    }
  } catch (e) {
    // Never take the home page down over the hero visual.
    console.error('[hero] chart build failed:', e instanceof Error ? e.message : e)
    return null
  }
}
