import { useEffect, useRef, useState } from 'react'
import type { WorkBook } from 'xlsx'
import ResponsiveGridWrapper from './responsiveGrid'

// Preview an XLSX/XLS resource by parsing it client-side (SheetJS) and handing each
// worksheet to the shared table grid as CSV via a blob URL — so spreadsheets get the
// same search/sort/paginate UI as CSV resources. Multi-sheet workbooks get a tab bar
// to switch sheets; the CSV is regenerated on demand for the selected sheet. The
// workbook is fetched only when this component mounts (i.e. on preview expand).
export default function XlsxPreview({ url }: { url: string }) {
  const wbRef = useRef<WorkBook | null>(null)
  const [sheets, setSheets] = useState<string[]>([])
  const [active, setActive] = useState('')
  const [csvUrl, setCsvUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Fetch + parse the workbook once per url.
  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setError(null)
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`The server responded with ${res.status} ${res.statusText}.`)
        const buf = await res.arrayBuffer()
        const XLSX = await import('xlsx')
        const wb = XLSX.read(new Uint8Array(buf), { type: 'array' })
        if (cancelled) return
        if (!wb.SheetNames.length) throw new Error('The workbook has no sheets.')
        wbRef.current = wb
        setSheets(wb.SheetNames)
        setActive(wb.SheetNames[0])
      } catch (err: unknown) {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : String(err)
        setError(
          msg === 'Failed to fetch'
            ? "Couldn't reach the spreadsheet. It may be unavailable or blocked by the host."
            : msg || 'Something went wrong loading this spreadsheet.'
        )
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [url])

  // Regenerate a CSV blob URL for the active sheet; revoke the previous one.
  useEffect(() => {
    const wb = wbRef.current
    if (!wb || !active) return
    let objectUrl: string | null = null
    const build = async () => {
      const XLSX = await import('xlsx')
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[active])
      objectUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      setCsvUrl(objectUrl)
    }
    build()
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [active])

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p className="font-medium">Preview unavailable</p>
        <p className="mt-1 text-red-600">{error}</p>
      </div>
    )
  }

  if (!csvUrl) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-gray-500">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-brand" />
        Reading spreadsheet…
      </div>
    )
  }

  return (
    <div>
      {sheets.length > 1 && (
        <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Worksheets">
          {sheets.map((name) => (
            <button
              key={name}
              role="tab"
              aria-selected={name === active}
              onClick={() => setActive(name)}
              className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                name === active
                  ? 'bg-brand text-white'
                  : 'border border-gray-300 text-gray-600 hover:border-brand hover:text-brand'
              }`}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {/* Remount the grid per sheet so it re-reads the new blob URL cleanly. */}
      <ResponsiveGridWrapper key={active} dataUrl={csvUrl} />
    </div>
  )
}
