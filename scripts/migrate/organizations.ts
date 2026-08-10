// Migrate every organization from the source CKAN to PortalJS Cloud.
//
// Note: the scoped organization_create assigns its own id (explicit ids are
// rejected), so org UUIDs are NOT preserved — only the name/slug, which is what
// datasets reference via owner_org. Dataset & resource ids ARE preserved (see
// datasets.ts).

import { sourceGet, targetGet, targetPost } from './ckan'

export type OrgResult = { name: string; action: 'created' | 'patched' | 'would-create' | 'skipped'; error?: string }

export async function migrateOrganizations(opts: {
  execute: boolean
  force?: boolean
  // Restrict to these org names (--orgs=a,b). The source carries orgs whose only
  // datasets are functionality tests; without this they'd be created empty on the
  // target. Empty orgs never surface as publisher tiles (publisherCounts derives them
  // from dataset cards), but they do show up in CKAN's own org list.
  only?: string[]
}): Promise<OrgResult[]> {
  const all: string[] = await sourceGet('organization_list')
  const names = opts.only?.length ? all.filter((n) => opts.only!.includes(n)) : all
  console.log(`\n[orgs] ${names.length} source organizations${opts.only?.length ? ` (filtered from ${all.length})` : ''}`)
  const missing = (opts.only || []).filter((n) => !all.includes(n))
  if (missing.length) console.warn(`[orgs] WARNING requested orgs not on source: ${missing.join(', ')}`)
  const results: OrgResult[] = []

  for (const name of names) {
    const src = await sourceGet('organization_show', { id: name, include_extras: 'true' })
    // Field names matter here and both were previously wrong, so nothing landed:
    //   - an organization's blurb is `description`, NOT `notes` (CKAN silently ignores
    //     `notes` on an org), which is why the one org with a description lost it;
    //   - its logo is `image_url`, NOT `url`, so all 10 source logos were dropped.
    // Use image_display_url: source `image_url` is a bare upload filename
    // ("2022-10-26-…Finance.png") that only resolves against the SOURCE, whereas
    // image_display_url is absolute. That means the target hotlinks the city's copy —
    // acceptable while both run, but the logos break if the source is decommissioned.
    // Re-hosting them would need a multipart image_upload, which this client can't do yet.
    const payload: Record<string, unknown> = {
      name: src.name,
      title: src.title || src.name,
      description: src.description || '',
      ...(src.image_display_url || src.image_url ? { image_url: src.image_display_url || src.image_url } : {}),
    }
    const existing = await targetGet('organization_show', { id: name })

    try {
      if (!opts.execute) {
        results.push({ name, action: existing ? 'skipped' : 'would-create' })
        console.log(`[orgs] ${existing ? 'exists ' : 'PLAN   '} ${name}`)
        continue
      }
      // Incremental: leave existing orgs untouched unless --force (orgs seldom
      // change and carry no reliable modified timestamp to compare).
      if (existing && !opts.force) {
        results.push({ name, action: 'skipped' })
        console.log(`[orgs] skip    ${name} (exists; use --force to refresh)`)
        continue
      }
      if (existing) {
        await targetPost('organization_patch', { id: existing.id, ...payload })
        results.push({ name, action: 'patched' })
        console.log(`[orgs] patched ${name}`)
      } else {
        await targetPost('organization_create', payload)
        results.push({ name, action: 'created' })
        console.log(`[orgs] created ${name}`)
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      results.push({ name, action: 'skipped', error: msg })
      console.error(`[orgs] FAILED  ${name}: ${msg}`)
    }
  }
  return results
}
