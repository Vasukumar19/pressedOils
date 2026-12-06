'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatPaiseToInr } from '@pressedoils/shared'
import { AdminShell } from '@/components/admin/admin-shell'
import { adminApi } from '@/lib/admin-api'

type OrderRow = Awaited<ReturnType<typeof adminApi.listOrders>>['items'][number]

function OrdersQueueContent() {
  const [items, setItems] = useState<OrderRow[]>([])
  const [total, setTotal] = useState(0)
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [onlyAttention, setOnlyAttention] = useState(false)
  const [onlyCancelReq, setOnlyCancelReq] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let ignore = false
    setLoading(true)
    setError(null)
    const q = new URLSearchParams()
    if (statusFilter) q.set('status', statusFilter)
    if (debouncedSearch) q.set('search', debouncedSearch)
    if (onlyAttention) q.set('needsAttention', 'true')
    if (onlyCancelReq) q.set('cancellationRequested', 'true')

    void adminApi
      .listOrders(q)
      .then((res) => {
        if (ignore) return
        setItems(res.items)
        setTotal(res.total)
      })
      .catch((err) => {
        if (ignore) return
        setError(err instanceof Error ? err.message : 'Unable to load orders')
      })
      .finally(() => {
        if (!ignore) setLoading(false)
      })

    return () => {
      ignore = true
    }
  }, [debouncedSearch, onlyAttention, onlyCancelReq, statusFilter])

  return (
    <div className="space-y-5">
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      <div className="border-forest/15 bg-champagne/35 grid gap-3 border p-4 sm:grid-cols-4">
        <input
          type="search"
          aria-label="Search order number or customer"
          placeholder="Order no. or customer name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <select
          aria-label="Filter order status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        >
          <option value="">All statuses</option>
          <option value="PAID">PAID</option>
          <option value="COD_PENDING">COD_PENDING</option>
          <option value="CONFIRMED">CONFIRMED</option>
          <option value="PACKED">PACKED</option>
          <option value="SHIPPED">SHIPPED</option>
          <option value="READY_FOR_PICKUP">READY_FOR_PICKUP</option>
          <option value="DELIVERED">DELIVERED</option>
          <option value="PICKED_UP">PICKED_UP</option>
          <option value="CANCELLED">CANCELLED</option>
          <option value="REFUNDED">REFUNDED</option>
        </select>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={onlyAttention}
            onChange={(e) => setOnlyAttention(e.target.checked)}
            className="accent-forest size-4"
          />
          Needs attention only
        </label>
        <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={onlyCancelReq}
            onChange={(e) => setOnlyCancelReq(e.target.checked)}
            className="accent-forest size-4"
          />
          Cancel requests only
        </label>
      </div>

      <p className="text-sage text-xs">
        {loading ? 'Loading orders…' : `Showing ${items.length} of ${total} orders`}
      </p>

      <div className="border-forest/15 bg-ivory overflow-x-auto border">
        <table className="w-full text-left text-xs">
          <thead className="border-forest/15 bg-champagne/40 text-sage border-b uppercase">
            <tr>
              <th className="p-3">Order</th>
              <th className="p-3">Customer (Masked)</th>
              <th className="p-3">Fulfilment</th>
              <th className="p-3">Status</th>
              <th className="p-3">Items</th>
              <th className="p-3">Total</th>
              <th className="p-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {items.map((o) => (
              <tr key={o.id} className="border-forest/10 border-b">
                <td className="p-3 font-mono font-semibold">
                  {o.orderNumber}
                  {o.needsAttention ? (
                    <span className="border-error/40 bg-error-bg text-error ml-2 border px-1.5 py-0.5 text-[10px] uppercase">
                      Attention
                    </span>
                  ) : null}
                  {o.cancellationRequested ? (
                    <span className="border-gold/60 bg-champagne text-bronze ml-2 border px-1.5 py-0.5 text-[10px] uppercase">
                      Cancel Req
                    </span>
                  ) : null}
                </td>
                <td className="p-3">
                  <p className="font-medium">{o.customerName}</p>
                  <p className="text-sage font-mono">{o.maskedPhone}</p>
                </td>
                <td className="p-3">
                  {o.fulfilmentMethod} · {o.paymentMethod}
                </td>
                <td className="p-3 font-semibold">{o.orderStatus}</td>
                <td className="p-3 font-mono">{o.itemCount}</td>
                <td className="p-3 font-mono">
                  {o.totalPaise !== null ? formatPaiseToInr(o.totalPaise) : '—'}
                </td>
                <td className="p-3 text-right">
                  <Link
                    href={`/orders/${o.id}`}
                    className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center border px-4 text-xs font-semibold uppercase"
                  >
                    Open
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function AdminOrdersPage() {
  return (
    <AdminShell
      title="Orders"
      subtitle="Pack, ship, verify store pickups, and review cancellation requests"
    >
      {() => <OrdersQueueContent />}
    </AdminShell>
  )
}
