import { useEffect, useRef, useState } from 'react'

// Preview a GeoJSON resource on an interactive Leaflet map with an OpenStreetMap
// base layer. Leaflet touches `window`, so it is imported dynamically inside the
// effect (client-only). The file is fetched only when this component mounts — i.e.
// when the user expands the preview. The view fits to the data bounds.
export default function GeoPreview({ url }: { url: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let map: import('leaflet').Map | undefined
    let disposed = false

    const render = async () => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`The server responded with ${res.status} ${res.statusText}.`)
        const geojson = await res.json()
        const hasFeatures =
          (geojson?.type === 'FeatureCollection' && Array.isArray(geojson.features) && geojson.features.length) ||
          geojson?.type === 'Feature' ||
          geojson?.type === 'GeometryCollection' ||
          typeof geojson?.type === 'string'
        if (!hasFeatures) throw new Error('No map features found in this GeoJSON.')

        if (disposed || !containerRef.current) return
        const L = (await import('leaflet')).default

        map = L.map(containerRef.current, { scrollWheelZoom: false })
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors',
        }).addTo(map)

        const layer = L.geoJSON(geojson, {
          style: { color: '#005eb8', weight: 2, fillColor: '#005eb8', fillOpacity: 0.25 },
          pointToLayer: (_f, latlng) =>
            L.circleMarker(latlng, { radius: 5, color: '#005eb8', fillColor: '#005eb8', fillOpacity: 0.6, weight: 1 }),
        }).addTo(map)

        const bounds = layer.getBounds()
        if (bounds.isValid()) map.fitBounds(bounds, { padding: [20, 20] })
        else map.setView([0, 0], 2)

        if (!disposed) setLoading(false)
      } catch (err: unknown) {
        if (disposed) return
        const msg = err instanceof Error ? err.message : String(err)
        setError(
          msg === 'Failed to fetch'
            ? "Couldn't reach the map file. It may be unavailable or blocked by the host."
            : msg || 'Something went wrong rendering this map.'
        )
        setLoading(false)
      }
    }

    render()
    return () => {
      disposed = true
      map?.remove()
    }
  }, [url])

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p className="font-medium">Preview unavailable</p>
        <p className="mt-1 text-red-600">{error}</p>
      </div>
    )
  }

  return (
    <div className="relative">
      {loading && (
        <div className="absolute inset-0 z-[500] flex items-center gap-2 bg-white/70 p-4 text-sm text-gray-500">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-brand" />
          Rendering map…
        </div>
      )}
      <div ref={containerRef} className="h-[480px] w-full rounded-md border border-gray-200" />
    </div>
  )
}
