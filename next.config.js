/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // SSR (getServerSideProps) — the portal reads live from CKAN and hosts
  // Queryless API routes, so no static export. Image optimizer left off; the
  // portal uses plain <img> tags anyway.
  images: { unoptimized: true },
  // The reports section was briefly published at /stories before being renamed, and
  // those URLs were shared. 308 so anything already linked keeps working.
  async redirects() {
    return [
      { source: '/stories', destination: '/reports', permanent: true },
      { source: '/stories/:slug', destination: '/reports/:slug', permanent: true },
    ]
  },
}
module.exports = nextConfig
