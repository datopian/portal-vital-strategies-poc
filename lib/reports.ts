// Reports — markdown narrative with charts that are computed from the catalog,
// not typed in by the author.
//
// Modelled on the reports in portaljs-research (markdown + inline chart components),
// with one deliberate difference: there, each chart is a hand-written spec function per
// report. Here a chart is a DECLARATIVE block naming a dataset, a resource, the rows to
// keep and the columns to plot, and this module resolves it against the published CSV at
// request time. Consequences:
//
//   - a report cannot drift from the data: there are no numbers in the prose layer to go
//     stale when a dataset is re-ingested;
//   - the row filter is explicit and visible to the reader, which matters for this
//     catalog — the STEPS files carry Estimated / Lower Bound / Upper Bound rows for
//     every breakdown, so a chart that forgets to pin `Type of indicator` silently
//     averages an estimate together with its own confidence bounds;
//   - authoring needs no React. A report is one .md file.
//
// Report format — frontmatter, then prose, with fenced ```chart blocks anywhere in it:
//
//   ```chart
//   dataset: tobacco-use
//   resource: STEPS BD Tobacco Use
//   title: Adults who currently smoke tobacco
//   note: Estimated prevalence, by age group
//   category: Age Group
//   value: Percentage
//   where:
//     Indicator: Percentage who currently smoke tobacco
//     Type of indicator: Estimated
//     Demographic Group: Age Group
//   sort: numeric
//   ```

import { readdirSync, readFileSync, existsSync } from 'fs'
import { join } from 'path'
import Papa from 'papaparse'
import { ckan, fetchResourceText } from './ckan'
import type { ChartSpec } from '../components/BarChart'

const REPORTS_DIR = join(process.cwd(), 'content', 'reports')

export type ReportMeta = {
  slug: string
  title: string
  date: string
  summary: string
  relatedDatasets: string[]
}

// A resolved chart: the spec to render plus what it was drawn from, so the rendered
// figure can state its own provenance.
export type ReportChart = {
  kind: 'chart'
  spec: ChartSpec
  title: string
  note: string
  datasetSlug: string
  datasetTitle: string
  href: string
  // Set when the block could not be resolved. The report still renders; the figure is
  // replaced by a visible notice rather than a blank gap or a crash.
  error?: string
}
export type ReportProse = { kind: 'prose'; markdown: string }
export type ReportBlock = ReportProse | ReportChart

export type Report = { meta: ReportMeta; blocks: ReportBlock[] }

// ── frontmatter ────────────────────────────────────────────────────────────────
// Minimal parser: `key: value` and `- item` lists. Enough for the fields a report
// declares, and avoids a dependency for a format this small.
function parseFrontmatter(raw: string): { data: Record<string, string | string[]>; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { data: {}, body: raw }
  const data: Record<string, string | string[]> = {}
  let listKey: string | null = null
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue
    const item = line.match(/^\s*-\s+(.*)$/)
    if (item && listKey) {
      ;(data[listKey] as string[]).push(unquote(item[1]))
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) continue
    if (kv[2].trim() === '') {
      listKey = kv[1]
      data[listKey] = []
    } else {
      listKey = null
      data[kv[1]] = unquote(kv[2])
    }
  }
  return { data, body: match[2] }
}

const unquote = (s: string): string => {
  const t = s.trim()
  return (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))
    ? t.slice(1, -1)
    : t
}

// ── chart block ────────────────────────────────────────────────────────────────
type ChartBlockSpec = {
  dataset: string
  resource: string
  title: string
  note: string
  category: string
  value: string
  where: Record<string, string>
  sort: 'numeric' | 'value-desc' | 'none'
  color: string
}

// Parse the inside of a ```chart fence. Two levels only: top-level `key: value`, plus
// an indented block under `where:`.
function parseChartBlock(src: string): ChartBlockSpec {
  const top: Record<string, string> = {}
  const where: Record<string, string> = {}
  let inWhere = false
  for (const line of src.split(/\r?\n/)) {
    if (!line.trim()) continue
    if (/^\s{2,}\S/.test(line) && inWhere) {
      const kv = line.trim().match(/^(.+?):\s*(.*)$/)
      if (kv) where[unquote(kv[1])] = unquote(kv[2])
      continue
    }
    const kv = line.match(/^([A-Za-z0-9_ -]+):\s*(.*)$/)
    if (!kv) continue
    if (kv[1].trim() === 'where' && kv[2].trim() === '') {
      inWhere = true
      continue
    }
    inWhere = false
    top[kv[1].trim()] = unquote(kv[2])
  }
  return {
    dataset: top.dataset || '',
    resource: top.resource || '',
    title: top.title || '',
    note: top.note || '',
    category: top.category || '',
    value: top.value || '',
    where,
    sort: (top.sort as ChartBlockSpec['sort']) || 'none',
    color: top.color || '#131e87',
  }
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim())
  return Number.isFinite(n) ? n : null
}

// Leading number of a label, so "25-34" < "65 +" and bands read youngest to oldest.
const leadingNum = (s: string): number => {
  const m = s.match(/\d+/)
  return m ? Number(m[0]) : Number.POSITIVE_INFINITY
}

// Resolve one chart block against the published CSV. Never throws: a failure becomes an
// error on the returned block so one bad chart cannot take a report page down.
async function resolveChart(block: ChartBlockSpec): Promise<ReportChart> {
  const base: ReportChart = {
    kind: 'chart',
    spec: { categories: [], series: [] },
    title: block.title,
    note: block.note,
    datasetSlug: block.dataset,
    datasetTitle: block.dataset,
    href: `/@dataset/${block.dataset}`,
  }
  try {
    const pkg = await ckan.getDatasetDetails(block.dataset)
    const org = pkg.organization?.name || 'dataset'
    base.datasetTitle = pkg.title || block.dataset
    base.href = `/@${org}/${block.dataset}`

    const resource = (pkg.resources || []).find((r) => r.name === block.resource)
    if (!resource?.url) return { ...base, error: `Resource "${block.resource}" not found` }

    const csv = await fetchResourceText(resource.url)
    if (!csv) return { ...base, error: 'Could not read the data file' }

    const parsed = Papa.parse<Record<string, unknown>>(csv, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: true,
    })

    const keep = parsed.data.filter((row) =>
      Object.keys(block.where).every(
        (k) => String(row[k] ?? '').trim() === block.where[k]
      )
    )

    let points = keep
      .map((row) => ({
        label: String(row[block.category] ?? '').trim(),
        value: num(row[block.value]),
      }))
      .filter((p): p is { label: string; value: number } => Boolean(p.label) && p.value !== null)

    if (block.sort === 'numeric') points.sort((a, b) => leadingNum(a.label) - leadingNum(b.label))
    else if (block.sort === 'value-desc') points.sort((a, b) => b.value - a.value)

    if (!points.length) return { ...base, error: 'No rows matched the filter' }

    return {
      ...base,
      spec: {
        categories: points.map((p) => p.label),
        series: [{ label: block.title, color: block.color, values: points.map((p) => p.value) }],
        unitSuffix: '%',
        showLegend: false,
      },
    }
  } catch (e) {
    return { ...base, error: e instanceof Error ? e.message : 'Chart could not be built' }
  }
}

// ── public API ─────────────────────────────────────────────────────────────────
function readReportFile(slug: string): { meta: ReportMeta; body: string } | null {
  const path = join(REPORTS_DIR, `${slug}.md`)
  if (!existsSync(path)) return null
  const { data, body } = parseFrontmatter(readFileSync(path, 'utf8'))
  return {
    meta: {
      slug,
      title: String(data.title || slug),
      date: String(data.date || ''),
      summary: String(data.summary || ''),
      relatedDatasets: Array.isArray(data.relatedDatasets) ? data.relatedDatasets : [],
    },
    body,
  }
}

export function listReports(): ReportMeta[] {
  if (!existsSync(REPORTS_DIR)) return []
  return readdirSync(REPORTS_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => readReportFile(f.replace(/\.md$/, ''))?.meta)
    .filter((m): m is ReportMeta => Boolean(m))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
}

export async function getReport(slug: string): Promise<Report | null> {
  const file = readReportFile(slug)
  if (!file) return null

  // Split the body on ```chart fences into alternating prose and chart blocks.
  const parts = file.body.split(/```chart\r?\n([\s\S]*?)```/g)
  const blocks: ReportBlock[] = []
  for (let i = 0; i < parts.length; i++) {
    const chunk = parts[i]
    if (i % 2 === 0) {
      if (chunk.trim()) blocks.push({ kind: 'prose', markdown: chunk })
    } else {
      blocks.push(await resolveChart(parseChartBlock(chunk)))
    }
  }
  return { meta: file.meta, blocks }
}
