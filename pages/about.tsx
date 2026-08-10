import Head from 'next/head'
import Link from 'next/link'

const CATEGORIES = [
  {
    title: 'Data by programme area',
    body: 'Datasets grouped by the programme they support — tobacco control, road safety, air quality, overdose prevention, civil registration and more — each with source, licence and coverage metadata.',
  },
  {
    title: 'Search and filter',
    body: 'Full-text search across the catalog with filters for programme area, format and tags — find the dataset you need in seconds.',
  },
  {
    title: 'Open, downloadable formats',
    body: 'Every dataset is previewable in the browser and downloadable in open formats, with a machine-readable API for reuse.',
  },
]

export default function About() {
  return (
    <>
      <Head>
        <title>About — Vital Strategies Data Portal</title>
        <meta name="description" content="About the Vital Strategies Data Portal — open public health data from Vital Strategies programmes." />
      </Head>

      {/* Header band */}
      <div className="border-b border-sand-300 bg-ground-cream text-ink">
        <div className="mx-auto max-w-4xl px-4 py-20">
          <nav className="mb-3 text-sm text-gray-500">
            <Link href="/" className="hover:text-brand">Home</Link>
            <span className="mx-2">/</span>
            <span>About</span>
          </nav>
          <h1 className="max-w-3xl text-4xl leading-[1.05] text-ink sm:text-5xl lg:text-[3.5rem] lg:leading-[1.03]">
            Evidence, in the open
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-gray-600 lg:text-xl">
            The Vital Strategies Data Portal is a single, searchable home for the public health
            data behind our programmes — open, documented, and ready to reuse.
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-4xl px-4 py-14">
        {/* Mission */}
        <section className="prose prose-gray max-w-none">
          <h2 className="font-display text-3xl leading-tight text-ink">Why this portal exists</h2>
          <p className="text-gray-600">
            Vital Strategies works towards a world where everyone, everywhere is protected by
            equitable and effective public health systems. Better data is how that happens:
            governments, researchers, journalists, and civil society need the numbers behind
            tobacco use, road crashes, air pollution, overdose deaths, and vital events — in a
            form they can actually use. This portal publishes those datasets openly, with the
            metadata needed to trust and cite them.
          </p>
        </section>

        {/* What's here */}
        <section className="mt-12">
          <h2 className="font-display text-3xl leading-tight text-ink">What you&rsquo;ll find</h2>
          <div className="mt-6 grid gap-5 sm:grid-cols-3">
            {CATEGORIES.map((c) => (
              <div key={c.title} className="border-t-2 border-brand-red pt-4">
                <h3 className="font-display text-xl leading-tight text-ink">{c.title}</h3>
                <p className="mt-2.5 text-base text-gray-500">{c.body}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section className="mt-16 border-t-2 border-brand-red pt-8">
          <h2 className="font-display text-3xl leading-tight text-ink">How this portal works</h2>
          <p className="mt-3 text-gray-600">
            Datasets are served live from a CKAN catalog. Search and dataset pages read directly
            from that catalog, so what you see here stays in step with what programme teams
            publish. Every dataset links back to its original record and a machine-readable API
            endpoint. The portal also ships an AI assistant that answers questions about the
            catalog in plain language and builds charts from the data on the fly.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/search"
              className="bg-brand px-6 py-3 font-sans text-base font-semibold text-white transition-colors hover:bg-brand-red"
            >
              Browse datasets
            </Link>
            <a
              href="https://www.vitalstrategies.org"
              target="_blank"
              rel="noreferrer"
              className="border border-gray-400 px-6 py-3 font-sans text-base font-semibold text-gray-700 transition-colors hover:border-brand hover:text-brand"
            >
              vitalstrategies.org
            </a>
          </div>
        </section>

        {/* Contact */}
        <section className="mt-12">
          <h2 className="font-display text-3xl leading-tight text-ink">Questions or feedback?</h2>
          <p className="mt-3 text-gray-600">
            Looking for data that isn&rsquo;t here, or have a question about a dataset? Get in
            touch through{' '}
            <a href="https://www.vitalstrategies.org/contact/" target="_blank" rel="noreferrer" className="text-brand underline hover:text-brand-dark">
              vitalstrategies.org
            </a>
            .
          </p>
        </section>
      </div>
    </>
  )
}
