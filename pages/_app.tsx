import '../styles/globals.css'
import 'leaflet/dist/leaflet.css'
import type { AppProps } from 'next/app'
import { Hanken_Grotesk, Newsreader } from 'next/font/google'
import Layout from '../components/Layout'
import QuerylessAssistant from '../components/queryless/QuerylessAssistant'

// Type system mirrors vitalstrategies.org: a Tiempos serif for BODY COPY and headlines,
// with a geometric sans (Larsseit) for chrome — labels, CTAs, table headers. Both are
// licensed, so this uses the closest open substitutes: Newsreader for the serif and
// Hanken Grotesk for the sans. Self-hosted at build time by next/font (no external
// request, no layout shift), exposed as the CSS variables Tailwind's fontFamily reads.
const sans = Hanken_Grotesk({ subsets: ['latin'], variable: '--font-sans', display: 'swap' })
// The serif is the BODY face, not just the headline face: their stylesheet sets
//   body { font-family: "TiemposText", serif }
// and reserves Larsseit sans for chrome (thead, tbody td, labels, CTAs). Getting this
// backwards — sans body, serif headings — is what made the portal read as product UI
// rather than as their editorial voice. Weights go to 600 because the serif now has to
// carry emphasis in running text as well as light display headlines.
const display = Newsreader({
  subsets: ['latin'],
  variable: '--font-display',
  weight: ['300', '400', '500', '600'],
  display: 'swap',
})

export default function App({ Component, pageProps }: AppProps) {
  return (
    // font-display, not font-sans: the serif is the base reading face (see above).
    // Chrome that should stay sans opts in with `font-sans` (Navbar, Footer, form
    // controls, data grids, .eyebrow labels).
    <div id="app-shell" className={`${sans.variable} ${display.variable} font-display`}>
      <Layout>
        <Component {...pageProps} />
      </Layout>
      <QuerylessAssistant />
    </div>
  )
}
