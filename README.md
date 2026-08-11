# Vital Strategies Data Portal — PoC

A PortalJS frontend for a Vital Strategies public health data portal. Next.js (pages
router) + Tailwind, reading a CKAN catalog live over the CKAN Action API, with the
**Queryless** AI assistant enabled.

Built from the `portal-santa-monica` frontend, rebranded to Vital Strategies and
reframed from city-civic to global public health programmes.

## Running

```bash
bun install
bun run dev          # http://localhost:3000
```

`.env.local` is gitignored and already present locally. It needs:

| Variable | Purpose |
|---|---|
| `DMS` | CKAN base URL read server-side (`lib/ckan.ts`) |
| `NEXT_PUBLIC_DMS` | Same base URL, exposed to the browser (Queryless + DataStore preview) |
| `NEXT_PUBLIC_QUERYLESS_ENABLED` | `"true"` mounts the assistant drawer |
| `NEXT_PUBLIC_QUERYLESS_API_ROUTE` | `/api/queryless-chat` |
| `QUERYLESS_URL` / `QUERYLESS_TOKEN` / `QUERYLESS_MODEL` | Server-side upstream config (never exposed) |

### Backend

The portal reads the PortalJS Cloud tenant `@vital-strategies-poc`, populated by the
migration below from `vital-healthdata.org`.

## Migration (`scripts/migrate/`)

CKAN → CKAN ETL, ported from `portal-santa-monica`. Copies groups, organizations,
datasets, resource files, and DataStore tables. Dry run by default — `--execute` writes.

```bash
bun run migrate all                                   # dry run, everything
bun run migrate all --execute --only=tobacco-use       # one dataset for real
bun run migrate verify --only=tobacco-use              # read-only 1:1 audit
bun run migrate verify --content                       # also hash-compare rows
```

Order matters and the runner enforces it: **groups → orgs → datasets**. CKAN
`package_create` silently *drops* a `groups` entry whose group doesn't exist on the
target yet, so a datasets-first run loses every theme without erroring.

### Target-specific behaviour

This tenant's scoped API differs from Santa Monica's, and the ETL was adapted for it:

- **Package ids are NOT preserved** — scoped `package_create` rejects an explicit `id`
  ("The input field id was not expected") and assigns its own. Datasets are matched
  across catalogs by `name`/slug, and resources are attached with the id the target
  returned. `verify` therefore does not compare package ids.
- **Resource ids ARE preserved** — `resource_create` accepts an explicit `id`, which is
  what DataStore mirroring and the `/datastore/dump/<id>` URLs are keyed on.
- `package_list`, `dataset_purge` are not exposed on the scoped route; `group_delete` /
  `package_delete` need the UUID, not the name.

### Storage model: CSV files, no DataStore

**This portal serves plain CSV files. There are no DataStore tables and no GeoJSON.**

That is a deliberate reversal. The inherited ETL mirrors DataStore tables and points each
resource at the target's `/datastore/dump/<id>` — so the DataStore *is* the storage and
nothing is uploaded. `bun run migrate files --execute --only=…` converts that: it exports
each CSV resource's rows from the target DataStore, uploads the file (resource `url` becomes
a blob URL), drops the table, and deletes non-CSV resources.

Consequences that are easy to trip over:

- **CSV files may be partial.** Tables over 100k rows are truncated to `--max-rows`
  (default 50,000) — this is a demonstration portal, and a browser cannot preview 2.4M
  rows anyway. Truncation is written onto the resource description
  (*"Demonstration extract: first 50,000 of 2,423,092 rows"*) so a file never silently
  misrepresents its dataset.
- **`verify` needs `--csv-only`** afterwards. Without it, it reports the deleted GeoJSONs
  and dropped tables as four failures, because it assumes a 1:1 mirror.
- The rows are exported from the **target**, not the source: the target's tables were
  already verified row-identical, and every source *file* URL returns HTTP 500, so the
  source can only be read through its DataStore API.
- `lib/heroChart.ts` parses the CSV with papaparse rather than querying DataStore.
  `components/DatastorePreview.tsx` still exists but is now unreachable — no resource is
  `datastore_active`, so the dataset page uses the CSV grid path.

### What was migrated

| Dataset | Org | Rows | Notes |
|---|---|---|---|
| `brasil-mortality-gbd` | Brasil – Secretaria de Vigilância em Saúde | 100,000 | 2 CSVs, truncated from 2,423,092 + 1,957,648 |
| `natality-in-mexico` | Secretaría de Salud | 41,820 | |
| `tobacco-use` | STEPS Survey | 2,409 | 3 tables |
| `alcohol` | Vital Strategies | 3,106 | |
| `diabetes` | STEPS Survey | 1,134 | 3 tables |
| `hypertension` | STEPS Survey | 720 | added alongside the STEPS trio |

Source datasets left behind are functionality tests (`map-test`, `cambodia-test`,
`test-data*`, `geo-point`, `ph`, `topic-2`, `user-guide`, `senegal`) plus `senegal-rms`,
which has no description.

**`--only` is mandatory** for an `--execute` run of `datasets`/`all` (or an explicit
`--all-datasets`). This is not defensive styling: most of the source catalog is
functionality-test data, and a bare `datasets --execute --resume` migrated all 17 source
datasets, creating 8 unwanted ones plus their DataStore tables on the target. They had to
be deleted by hand. The guard makes "migrate everything" something you have to ask for.

**The two GeoJSON resources are gone** — `Geography Mexico` and `Brazil Geography` were
deleted, both because this portal is CSV-only and because they return **HTTP 500 from the
source**, so there were never any bytes to migrate.

## Pages

| Surface | Route | File |
|---|---|---|
| Home | `/` | `pages/index.tsx` |
| Catalog / search | `/search` | `pages/search.tsx` |
| Programme areas | `/programmes` | `pages/programmes.tsx` |
| Publishers | `/publishers` | `pages/publishers.tsx` |
| Reports | `/reports`, `/reports/[slug]` | `pages/reports/` |
| About | `/about` | `pages/about.tsx` |
| Dataset | `/<owner>/<slug>` | `pages/[owner]/[slug].tsx` |
| Queryless proxy | `/api/queryless-chat` | `pages/api/queryless-chat.ts` |

All catalog pages use `getServerSideProps` and read CKAN at request time, so the portal
never needs a rebuild when the catalog changes.

### The featured report

The homepage features the most recent report and lifts the **first chart out of its body**,
rather than maintaining a separate homepage chart. There is therefore one place a finding is
authored: the report. `lib/heroChart.ts` used to hold that separate chart and has been
removed.

The reports list below the featured band shows **every** report, including the featured one
— the featured band is a promotion, not a listing. "Recently updated" sits directly after
Reports, so the two content-led sections are adjacent and the browse surfaces follow.

### The hero chart (removed)

Historical note — `lib/heroChart.ts` plotted a real finding from a real dataset — tobacco smoking prevalence
by age band from the STEPS Bangladesh survey — parsed from the resource's CSV file at
request time and linked back to the dataset page. It replaced a datasets-per-programme-area
chart, which was a chart about the catalog's own metadata and told a visitor nothing.

Re-pointing it at a different dataset is a config edit: the `SOURCE` block at the top
names the dataset slug, resource, indicator and breakdown. Two things to know if you do:

- The resource is resolved **by name**, not by a hardcoded id, so a re-ingest that
  changes ids doesn't silently break it.
- The CSV stores `Estimated` / `Lower Bound` / `Upper Bound` rows for every
  breakdown, and rows carry one breakdown at a time (national total *or* a sex split
  *or* an age split). `SOURCE.estimateType` and `SOURCE.breakdown` pin both; dropping
  either would triple-count or mix breakdowns into one axis.

`buildHeroChart()` never throws — on any failure it logs and returns `null`, and the
hero renders single-column without the chart panel. Verified by pointing it at a
missing dataset: the page still returns 200 with the rest of the content intact.

## Reports (`content/reports/*.md`)

Markdown narrative with charts, in the spirit of the reports in `portaljs-research` — with
one deliberate difference. There, each chart is a hand-written spec function per report.
Here a chart is a **declarative block** and `lib/reports.ts` resolves it against the
published CSV at request time:

```chart
dataset: tobacco-use
resource: STEPS BD Tobacco Use
title: Adults who currently smoke tobacco
note: Estimated prevalence by age band, % of adults
category: Age Group
value: Percentage
where:
  Indicator: Percentage who currently smoke tobacco
  Type of indicator: Estimated
  Demographic Group: Age Group
sort: numeric
```

Why declarative rather than per-report code:

- **A report cannot drift from the data.** No figures are typed into the prose layer, so a
  re-ingest cannot leave a report quoting numbers the catalog no longer holds.
- **The row filter is visible to the reader**, which matters in this catalog. The STEPS
  files store Estimated / Lower Bound / Upper Bound rows for *every* breakdown, so a chart
  that forgets `Type of indicator: Estimated` silently averages an estimate with its own
  confidence bounds. That is not hypothetical — it is exactly what the AI assistant did
  when asked for the same chart.
- **Authoring needs no React.** A report is one `.md` file; adding one requires no code
  change and no rebuild (content is read per request).

A block that cannot be resolved renders an in-place notice naming the problem, and the rest
of the report still renders — verified by pointing a block at a nonexistent dataset.

Two reports ship with the portal, both grounded in figures verified against source:
`who-smokes-in-bangladesh` and `same-illness-different-care`.

**Note on the natality data:** its `Rate` column is a share within a dimension that the
obvious filters do not pin — some years carry two rows for the same apparent selection, and
`Births` reads `100` in some years and an 88.9/11.1 split in others. A year-by-year chart
off that column would be wrong. It needs the extra dimension identified before it can carry
a report.

## Queryless

`components/queryless/QuerylessAssistant.tsx` mounts a right-hand drawer (mounted
globally in `pages/_app.tsx`). It posts to `/api/queryless-chat`, which forwards to the
Queryless upstream with a system preamble naming the portal, the current page, and the
portal's route shapes. Chart specs the assistant returns are rendered by
`components/queryless/VegaSpecRenderer.tsx`.

On `lg+` the drawer pushes page content aside rather than covering it — see the
`body.queryless-drawer-open` rule in `styles/globals.css`.

## Branding

Taken from the live `vitalstrategies.org` theme stylesheet, not invented:

| Token | Hex | Role |
|---|---|---|
| `brand` | `#131e87` | Indigo — primary: nav, headings, CTAs |
| `brand-dark` | `#0b1667` | Deeper indigo — hovers |
| `brand-red` | `#ff5054` | Coral — highlights, rules, eyebrows |
| `brand-green` | `#ffcb37` | Gold — secondary accent |

**Section grounds are their named `.theme--*` colours, copied verbatim.** Their site does
not have "a cream background" — it has a theme system and sets the ground per band,
defaulting to explicit white. An earlier version of this portal invented a two-tone
cream/white scale (including a `sand-50 #fdf8f5` found nowhere in their CSS, and a cream
off by a hair at `#faf4f0` vs `#fbf4ef`), which is why the backgrounds read wrong.

| `ground-*` | Hex | their theme | | `ground-*` | Hex | their theme |
|---|---|---|---|---|---|---|
| `white` | `#ffffff` | theme--white | | `vitalblue` | `#131e87` | theme--vitalblue |
| `cream` | `#fbf4ef` | theme--cream | | `darkerblue` | `#0b1963` | theme--darkerblue |
| `sage` | `#e0e5e4` | theme--sage | | `darkblue` | `#131e3c` | theme--dark_blue |
| `pink` | `#ffc8c9` | theme--pink | | `black` | `#0a1021` | theme--black |
| `blue` | `#b2d6f0` | theme--light_blue | | `eggplant` | `#260d2b` | theme--eggplant |
| `yellow` | `#ffcb37` | theme--yellow | | `gray` | `#1f0924` | theme--gray |

**Ground model, measured from their live DOM** (not inferred from their CSS — see the
note below):

```
hero / topper      blue        #121e87   white h1 at 52px
everything below   white       #ffffff
one module         dark navy   #131e3c   (theirs: the video-feed module)
action box         cream       #fbf4ef   INSET panel, not full-bleed
footer             dark navy   #131e3c
```

The key structural fact: `.hp-topper` (their mission `h1`) sits directly on `.main`
(`#121e87`) **outside** the `div.page-outer { background:#fff }` that wraps every module
below it. So the blue is the HERO ONLY. Measured pixel split on their homepage: white
4598px, dark navy 819px, blue ~723px.

Four earlier attempts got this wrong, each worse than the last: cream hero → alternating
white/cream/sage/light-blue bands → indigo hero over alternating light bands → the entire
page blue. The alternating rhythm and the all-blue page were both inventions.

**Lesson, worth keeping:** all four wrong readings came from grepping their stylesheet for
colours and guessing which selectors mattered. The correct model took one pass of loading
their homepage in a browser and reading `getComputedStyle` up the ancestor chain of real
elements. Measure the rendered page; do not infer a design system from CSS text.

The pastel tokens (pink, sage, light blue, yellow) are real `.theme--*` grounds and stay
available, but they are not part of the homepage.




- `public/logo.svg` — the Vital Strategies wordmark, taken from the brand's own nav SVG.
  The fill is baked in as indigo because an `<img>`-embedded SVG cannot resolve
  `currentColor`.
- `public/logo-white.svg` — the same mark in white, for dark grounds (the footer sits on
  `#131e3c`). Their own footer SVG is `fill="currentColor"` and inherits white; since an
  `<img>` cannot resolve that, there are two files. **Keep them in sync** if the mark
  changes. The footer previously used the indigo mark inside a white chip, which put a
  white box on the dark footer.
- `public/logo-emblem.svg` — the chevron mark. Also the source for the raster icons.
- `components/graphics.tsx` exports `BrandWatermark`, which draws that mark as a faint
  section watermark.
- Fonts: `vitalstrategies.org` pairs Larsseit (sans) with Tiempos (serif headlines).
  Both are licensed, so `pages/_app.tsx` substitutes **Hanken Grotesk** and
  **Newsreader** via `next/font/google`.

### Design conventions (why this doesn't look like the Santa Monica frontend)

Palette alone wasn't enough — the inherited styling contradicted the brand in three
ways. All three were read off their stylesheet, not guessed:

1. **Square corners.** Their CSS is overwhelmingly `border-radius: 0`, with circles
   reserved for social icons and avatars. The whole named Tailwind radius scale is
   therefore collapsed to `0` in `tailwind.config.js`, so `rounded-xl` and friends are
   flat and new components inherit the convention. `rounded-full` still works and is
   used only for genuine circles (footer social, icon buttons, spinners, the assistant
   launcher). Text chips, badges, inputs and buttons are square.
2. **Coral `#ff5054` is a co-primary, not a garnish** — 69 `color:` and 34
   `background-color:` rules on their site, versus one slider in the version this
   replaced. It now carries the hero eyebrow, section-heading rules, and dataset-card
   hover accents. Their signature hover is a 2px coral underline at ~6px offset with
   the text going indigo — available as `.brand-underline` in `styles/globals.css`.
3. **The display serif is light, not bold.** Their headline rules run weight 200–400
   with line-height ≈ font-size. `font-bold` is gone from every display heading and
   `h1` is pinned to weight 400.

Note the heading split, which is easy to get wrong: **only `h1` is styled by tag.**
`h2` is used for small UI labels too (a chart card title, "3 Resources"), and their
sub-headings are sans 600 — so display `h2`s opt into the serif with `font-display`
rather than every `h2` being dragged onto it.

### Composition: type-led editorial, deliberately

Matching the palette was not enough — the layout still read as generic product UI,
because their site is an **editorial, image-led, very-large-type** site and this was a
two-column dashboard. What changed:

| | before | now |
|---|---|---|
| Hero | 2-col: product name (48px) + search + chart panel | full-bleed **statement** at 68px, product name demoted to a coral eyebrow |
| Section titles | 28px | 36px (closing CTA 44px) |
| Vertical rhythm | 56px | 112px hero, 80px sections |
| Bands | uniform white/grey | cream → white → sand → white → full-bleed indigo |
| Browse tiles | heroicon in a tinted square + sans title | ruled rows, 24px serif label, count as an uppercase figure |
| Closing CTA | inset card | full-bleed indigo band with a coral button |

**There is no photography, and that is a decision, not an omission.** Their homepage runs
21 `<picture>`/`<source>` elements — report clusters, a video feed. Rather than hotlink
their CDN media or drop in stock, this portal commits to a type-led reading of the brand:
large light serif, coral rules and eyebrows, indigo and cream bands. If programme
photography is approved later, the natural slots are the programme rows, the featured-
finding band, and the hero.

`components/graphics.tsx` was **deleted**. It provided a dotted grid and a giant chevron
watermark, on four surfaces — neither appears anywhere on vitalstrategies.org. Both came
from the Santa Monica template and were a large part of why the portal felt off-brand.

Regenerate `favicon.ico` / `apple-touch-icon.png` / `icon-512.png` after changing the
mark:

```bash
node scripts/gen-branding.mjs      # needs the sharp devDependency
```

## Other scripts

```bash
bun run generate:dcat   # writes public/catalog.jsonld (DCAT-3 JSON-LD)
bun run check-export    # export-hygiene guard: no dataset bytes in the build
```

`datasets.json` + `lib/providers/` are the legacy static-provider path, used only by
those two scripts. The live pages read CKAN through `lib/ckan.ts` and ignore it.
