import { Html, Head, Main, NextScript } from 'next/document'

export default function Document() {
  return (
    <Html lang="en">
      <Head>
        {/* Vital Strategies branding — the brand chevron mark from vitalstrategies.org. */}
        <link rel="icon" type="image/svg+xml" href="/logo-emblem.svg" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta
          name="description"
          content="The Vital Strategies data portal — open public health data on tobacco, road safety, air quality, overdose prevention and civil registration."
        />
        <meta name="theme-color" content="#131e87" />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  )
}
