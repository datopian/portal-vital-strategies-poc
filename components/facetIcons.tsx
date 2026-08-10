import {
  NoSymbolIcon,
  TruckIcon,
  CloudIcon,
  BeakerIcon,
  ShoppingCartIcon,
  IdentificationIcon,
  ChartBarIcon,
  ShieldCheckIcon,
  UsersIcon,
  BuildingOffice2Icon,
  HeartIcon,
  GlobeAltIcon,
  ClipboardDocumentListIcon,
  BuildingLibraryIcon,
  AcademicCapIcon,
  FolderIcon,
} from '@heroicons/react/24/outline'
import type { ComponentType, SVGProps } from 'react'

type Icon = ComponentType<SVGProps<SVGSVGElement>>

// Icons for the two browse axes, kept in SEPARATE maps on purpose. The previous
// single map mixed org slugs, group slugs and speculative programme slugs in one
// namespace, so a lookup could silently hit the wrong kind of key.

// Programme areas = CKAN groups. Keys are the group slugs created by
// scripts/migrate/programmes.ts, plus the rest of the Vital Strategies programme
// list so ingesting more data doesn't fall back to folders.
const PROGRAMME_ICONS: Record<string, Icon> = {
  'tobacco-control': NoSymbolIcon,
  'alcohol-policy': BeakerIcon,
  'civil-registration-and-vital-statistics': IdentificationIcon,
  'data-for-health': ChartBarIcon,
  'road-safety': TruckIcon,
  'air-pollution-and-health': CloudIcon,
  'overdose-prevention': BeakerIcon,
  'food-policy': ShoppingCartIcon,
  'cancer-registry': ChartBarIcon,
  'childhood-lead-poisoning-prevention': ShieldCheckIcon,
  'gender-equity': UsersIcon,
  'partnership-for-healthy-cities': BuildingOffice2Icon,
}

// Publishers = CKAN orgs. Keys are the org slugs in the migrated catalog; the
// generic entries cover the shapes most health catalogs use.
const PUBLISHER_ICONS: Record<string, Icon> = {
  'steps-survey': ClipboardDocumentListIcon,
  'secretaria-de-salud': HeartIcon,
  'brasil-secretaria-de-vigilancia-em-saude': ChartBarIcon,
  'vital-strategies': GlobeAltIcon,
  'ministry-of-health': HeartIcon,
  'ministry-of-environment': GlobeAltIcon,
  university: AcademicCapIcon,
  government: BuildingLibraryIcon,
}

export function programmeIcon(slug: string): Icon {
  return PROGRAMME_ICONS[slug] || FolderIcon
}

export function publisherIcon(slug: string): Icon {
  return PUBLISHER_ICONS[slug] || BuildingLibraryIcon
}
