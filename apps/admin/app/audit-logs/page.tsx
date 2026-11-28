'use client'

import { useCallback, useEffect, useState } from 'react'
import { AdminShell } from '@/components/admin/admin-shell'
import { adminApi } from '@/lib/admin-api'

type AuditRow = Awaited<ReturnType<typeof adminApi.listAuditLogs>>['items'][number]

function AuditLogsContent() {
  const [items, setItems] = useState<AuditRow[]>([])
  const [entityFilter, setEntityFilter] = useState('')
  const [actionFilter, setActionFilter] = useState('')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams()
      if (entityFilter.trim()) q.set('entity', entityFilter.trim())
      if (actionFilter.trim()) q.set('action', actionFilter.trim())
      const res = await adminApi.listAuditLogs(q)
      setItems(res.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit logs')
    }
  }, [actionFilter, entityFilter])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="space-y-5">
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      <div className="border-forest/15 bg-champagne/35 grid gap-3 border p-4 sm:grid-cols-2">
        <input
          type="text"
          placeholder="Filter by entity (Product, Order, Variant, Admin...)"
          value={entityFilter}
          onChange={(e) => setEntityFilter(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="text"
          placeholder="Filter by action (PUBLISH_PRODUCT, ADJUST_STOCK...)"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
      </div>

      <div className="border-forest/15 bg-ivory overflow-x-auto border">
        <table className="w-full text-left text-xs">
          <thead className="border-forest/15 bg-champagne/40 text-sage border-b uppercase">
            <tr>
              <th className="p-3">Time</th>
              <th className="p-3">Actor</th>
              <th className="p-3">Action</th>
              <th className="p-3">Entity</th>
              <th className="p-3">Details</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id} className="border-forest/10 border-b align-top">
                <td className="p-3 font-mono text-[11px] whitespace-nowrap">
                  {new Date(r.createdAt).toLocaleString()}
                </td>
                <td className="p-3">{r.adminEmail ?? 'System'}</td>
                <td className="p-3 font-mono font-semibold">{r.action}</td>
                <td className="p-3 font-mono text-[11px]">
                  {r.entity} ({r.entityId.slice(0, 8)}…)
                </td>
                <td className="max-w-md p-3 font-mono text-[11px] break-all">
                  {JSON.stringify(r.after ?? r.before ?? {})}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function AdminAuditLogsPage() {
  return (
    <AdminShell title="Audit Logs" subtitle="Append-only immutable operational ledger">
      {() => <AuditLogsContent />}
    </AdminShell>
  )
}
