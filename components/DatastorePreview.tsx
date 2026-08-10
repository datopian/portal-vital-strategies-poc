import { useEffect, useState } from 'react'
import { DMS_ROOT } from '../lib/ckan'

// Preview a DataStore-backed resource by paging rows straight from the CKAN
// datastore_search API — NOT by downloading the file. The dump endpoint is gated,
// but the API is open (CORS *), so this unblocks previews for datastore resources.
// Each page is one server-side request (limit/offset); nothing is fetched until the
// component mounts (i.e. the user expands the preview).
const PAGE = 20

export default function DatastorePreview({ resourceId }: { resourceId: string }) {
  const [page, setPage] = useState(0) // 0-indexed
  const [fields, setFields] = useState<string[]>([])
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      setLoading(true)
      setError(null)
      try {
        const url = `${DMS_ROOT}/api/3/action/datastore_search?resource_id=${encodeURIComponent(
          resourceId
        )}&limit=${PAGE}&offset=${page * PAGE}`
        const res = await fetch(url)
        if (!res.ok) throw new Error(`The server responded with ${res.status} ${res.statusText}.`)
        const body = await res.json()
        if (!body.success) throw new Error(body.error?.message || 'The DataStore query failed.')
        const r = body.result
        if (cancelled) return
        // Hide CKAN's internal full-text search column.
        setFields((r.fields || []).map((f: any) => f.id).filter((id: string) => id !== '_full_text'))
        setRows(r.records || [])
        setTotal(Number(r.total) || 0)
      } catch (err: unknown) {
        if (cancelled) return
        const msg = err instanceof Error ? err.message : String(err)
        setError(
          msg === 'Failed to fetch'
            ? "Couldn't reach the data API. It may be unavailable or blocked."
            : msg || 'Something went wrong loading this data.'
        )
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, [resourceId, page])

  if (error) {
    return (
      <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p className="font-medium">Preview unavailable</p>
        <p className="mt-1 text-red-600">{error}</p>
      </div>
    )
  }

  const totalPages = Math.max(1, Math.ceil(total / PAGE))
  const from = total === 0 ? 0 : page * PAGE + 1
  const to = Math.min(total, (page + 1) * PAGE)

  return (
    <div>
      <div className="relative overflow-x-auto rounded-md border border-gray-200">
        {loading && (
          <div className="absolute inset-0 z-10 flex items-center gap-2 bg-white/70 p-4 text-sm text-gray-500">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-gray-300 border-t-brand" />
            Loading rows…
          </div>
        )}
        <table className="min-w-full border-collapse text-sm">
          <thead>
            <tr className="bg-gray-50 text-left">
              {fields.map((f) => (
                <th key={f} className="whitespace-nowrap border-b border-gray-200 px-3 py-2 font-semibold text-gray-600">
                  {f}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="odd:bg-white even:bg-gray-50/50">
                {fields.map((f) => (
                  <td key={f} className="max-w-xs truncate border-b border-gray-100 px-3 py-1.5 text-gray-700" title={String(row[f] ?? '')}>
                    {row[f] === null || row[f] === undefined || row[f] === '' ? (
                      <span className="text-gray-300">—</span>
                    ) : (
                      String(row[f])
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-sm">
        <span className="text-gray-500">
          {from.toLocaleString()}–{to.toLocaleString()} of{' '}
          <span className="font-medium text-gray-700">{total.toLocaleString()}</span> rows
        </span>
        <div className="flex items-center gap-3">
          <span className="text-gray-500">
            Page <span className="font-medium text-gray-700">{page + 1}</span> of {totalPages.toLocaleString()}
          </span>
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0 || loading}
            className="rounded-md border border-gray-300 px-3 py-1.5 font-medium text-gray-600 hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Previous
          </button>
          <button
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1 || loading}
            className="rounded-md border border-gray-300 px-3 py-1.5 font-medium text-gray-600 hover:border-brand hover:text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  )
}
