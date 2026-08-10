// Programme areas — the portal's primary browse axis, materialised as CKAN groups
// on the TARGET.
//
// This is the one piece of the migration that is NOT a copy of the source. The source
// catalog has no programme-area taxonomy: its groups are data-collection buckets
// (`survey-data`, `brazil-mortality`, `rapid-mortality-surveillance`, plus
// `functionality-tests`). The portal's whole framing is "what public health programme
// does this data serve", so that axis has to be authored here.
//
// Rules this file follows, so the taxonomy stays defensible:
//   1. Every programme name below is a REAL Vital Strategies programme area, taken
//      from the programme list on vitalstrategies.org. None are invented.
//   2. Assignments are recorded per dataset, explicitly, in ASSIGNMENTS — no keyword
//      guessing at runtime.
//   3. A dataset may belong to several programmes (the STEPS-sourced ones are both a
//      risk-factor programme and Data for Health), so programme counts can exceed the
//      dataset total.
//   4. The source's own group names are NOT migrated into this namespace — mixing them
//      is exactly what made the earlier "programme area" tiles meaningless. They are
//      preserved as a `Source themes` extra on each dataset instead (see datasets.ts).
//
// Anything not listed in ASSIGNMENTS simply has no programme area and shows up on no
// programme tile; /programmes states that count rather than hiding it.

import { targetGet, targetPost } from './ckan'

export type ProgrammeResult = { name: string; action: 'created' | 'patched' | 'would-create' | 'skipped'; error?: string }

type Programme = { name: string; title: string; description: string }

// The programme areas this catalog needs. Add to this list as more data is ingested.
export const PROGRAMMES: Programme[] = [
  {
    name: 'tobacco-control',
    title: 'Tobacco Control',
    description:
      'Data supporting tobacco control policy — prevalence of tobacco use, exposure, and the impact of control measures.',
  },
  {
    name: 'alcohol-policy',
    title: 'Alcohol Policy',
    description: 'Data on alcohol consumption and the policies that reduce alcohol-related harm.',
  },
  {
    name: 'civil-registration-and-vital-statistics',
    title: 'Civil Registration and Vital Statistics',
    description:
      'Births, deaths and causes of death — the vital statistics that let governments count and act on what kills people.',
  },
  {
    name: 'data-for-health',
    title: 'Data for Health',
    description:
      'Data produced through the Data for Health initiative, including WHO STEPS noncommunicable disease risk-factor surveys.',
  },
]

// dataset slug (source `name`) → programme group names.
export const ASSIGNMENTS: Record<string, string[]> = {
  // STEPS risk-factor surveys: their subject programme, plus Data for Health, which is
  // the initiative the STEPS survey work sits under.
  'tobacco-use': ['tobacco-control', 'data-for-health'],
  alcohol: ['alcohol-policy', 'data-for-health'],
  diabetes: ['data-for-health'],
  hypertension: ['data-for-health'],
  // Mortality and natality statistics — vital statistics.
  'brasil-mortality-gbd': ['civil-registration-and-vital-statistics'],
  'natality-in-mexico': ['civil-registration-and-vital-statistics'],
}

// Programme groups for one dataset, as CKAN wants them on a package payload.
export function programmesFor(datasetName: string): { name: string }[] {
  return (ASSIGNMENTS[datasetName] || []).map((name) => ({ name }))
}


// Attach programme groups to datasets that are ALREADY on the target, without touching
// resources or DataStore tables. Separate from the `datasets` mode for two reasons:
//
//   - editing ASSIGNMENTS above should not require a full dataset re-sync (which
//     re-probes every DataStore table);
//   - it holds no writer lock, so it can run while a long ingest is in flight.
//
// CAVEAT, and why --skip matters: CKAN's package_patch reads the package, merges the
// given fields and writes it back — including the resource list as it was at read time.
// So patching a dataset whose resources are being written CONCURRENTLY by an ingest can
// clobber that ingest's resource bookkeeping (`source_last_id`). Skip any dataset that
// is currently ingesting and assign it afterwards.
export async function assignProgrammes(opts: {
  execute: boolean
  only?: string[]
  skip?: string[]
}): Promise<{ name: string; action: 'assigned' | 'would-assign' | 'unchanged' | 'missing' | 'failed'; error?: string }[]> {
  const names = Object.keys(ASSIGNMENTS)
    .filter((n) => !opts.only?.length || opts.only.includes(n))
    .filter((n) => !opts.skip?.includes(n))
  const skipped = Object.keys(ASSIGNMENTS).filter((n) => opts.skip?.includes(n))
  if (skipped.length) console.log(`[assign] skipping (asked to): ${skipped.join(', ')}`)
  console.log(`\n[assign] ${names.length} dataset(s) to place into programme areas`)

  const results: { name: string; action: 'assigned' | 'would-assign' | 'unchanged' | 'missing' | 'failed'; error?: string }[] = []
  for (const name of names) {
    const want = ASSIGNMENTS[name]
    const pkg = await targetGet('package_show', { id: name })
    if (!pkg) {
      results.push({ name, action: 'missing' })
      console.warn(`[assign] MISSING ${name} — not on the target yet`)
      continue
    }
    const have = ((pkg.groups || []) as { name?: string }[]).map((g) => g.name).filter(Boolean) as string[]
    const same = have.length === want.length && want.every((w) => have.includes(w))
    if (same) {
      results.push({ name, action: 'unchanged' })
      console.log(`[assign] ok      ${name} → ${have.join(', ')}`)
      continue
    }
    if (!opts.execute) {
      results.push({ name, action: 'would-assign' })
      console.log(`[assign] PLAN    ${name} → ${want.join(', ')}${have.length ? ` (was ${have.join(', ')})` : ''}`)
      continue
    }
    try {
      await targetPost('package_patch', { id: pkg.id, groups: want.map((n) => ({ name: n })) })
      results.push({ name, action: 'assigned' })
      console.log(`[assign] set     ${name} → ${want.join(', ')}`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      results.push({ name, action: 'failed', error: msg })
      console.error(`[assign] FAILED  ${name}: ${msg}`)
    }
  }
  return results
}

// Create (or refresh) the programme groups on the target. Must run BEFORE datasets:
// CKAN drops a `groups` entry whose group does not exist yet, without erroring.
export async function migrateProgrammes(opts: { execute: boolean; force?: boolean }): Promise<ProgrammeResult[]> {
  console.log(`\n[programmes] ${PROGRAMMES.length} programme areas (authored, not copied from source)`)
  const results: ProgrammeResult[] = []

  for (const p of PROGRAMMES) {
    const existing = await targetGet('group_show', { id: p.name })
    try {
      if (!opts.execute) {
        results.push({ name: p.name, action: existing ? 'skipped' : 'would-create' })
        console.log(`[programmes] ${existing ? 'exists ' : 'PLAN   '} ${p.name}`)
        continue
      }
      if (existing && !opts.force) {
        results.push({ name: p.name, action: 'skipped' })
        console.log(`[programmes] skip    ${p.name} (exists; use --force to refresh)`)
        continue
      }
      if (existing) {
        await targetPost('group_patch', { id: existing.id, ...p })
        results.push({ name: p.name, action: 'patched' })
        console.log(`[programmes] patched ${p.name}`)
      } else {
        await targetPost('group_create', p)
        results.push({ name: p.name, action: 'created' })
        console.log(`[programmes] created ${p.name}`)
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      results.push({ name: p.name, action: 'skipped', error: msg })
      console.error(`[programmes] FAILED  ${p.name}: ${msg}`)
    }
  }

  // Loud about datasets we migrate but never place — silence here would read as
  // "everything is categorised".
  const unassigned = Object.keys(ASSIGNMENTS).length
  console.log(`[programmes] ${unassigned} dataset(s) have programme assignments in ASSIGNMENTS`)
  return results
}
