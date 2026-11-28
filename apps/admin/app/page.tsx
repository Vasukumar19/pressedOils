'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ADMIN_PERMISSIONS, formatPaiseToInr } from '@pressedoils/shared'
import { AlertTriangle, CheckCircle, Download } from 'lucide-react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import { adminApi, type AdminOverviewDto, hasPerm } from '@/lib/admin-api'

function OverviewContent({ ctx }: { ctx: AdminShellContext }) {
  const [overview, setOverview] = useState<AdminOverviewDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setOverview(await adminApi.getOverview())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard overview')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function handleAcknowledge(id: string) {
    setBusyId(id)
    try {
      await adminApi.acknowledgeReview(id)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to acknowledge review')
    } finally {
      setBusyId(null)
    }
  }

  async function handleExportCustomers() {
    const csv = await ctx.runWithStepUp(() => adminApi.exportCustomersCsv())
    if (!csv) return
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'pressedoils-customers.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  if (!overview) {
    return <p className="text-sage text-sm">{error ?? 'Loading operational metrics…'}</p>
  }

  const canReviewStock = hasPerm(ctx.profile, ADMIN_PERMISSIONS.INVENTORY_REVIEW)
  const canExportCustomers = hasPerm(ctx.profile, ADMIN_PERMISSIONS.CUSTOMERS_EXPORT)

  return (
    <div className="space-y-8">
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      {overview.placeholderProductsCount > 0 ? (
        <div className="border-gold/50 bg-champagne flex flex-wrap items-center justify-between gap-3 border p-4">
          <div className="flex items-start gap-2.5 text-sm">
            <AlertTriangle className="text-bronze mt-0.5 size-5 shrink-0" aria-hidden />
            <div>
              <p className="text-forest font-semibold">
                {overview.placeholderProductsCount} active products still reference /placeholders/
              </p>
              <p className="text-sage text-xs">
                Replace product stories, images, variants, and batch lab PDFs under Products &amp;
                Stock before launch.
              </p>
            </div>
          </div>
          <Link
            href="/products"
            className="bg-forest text-ivory hover:bg-ink inline-flex min-h-11 items-center px-5 text-xs font-semibold tracking-[0.16em] uppercase"
          >
            Replace catalog
          </Link>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/orders"
          className="border-forest/15 bg-champagne/35 hover:border-forest border p-5"
        >
          <p className="text-sage text-[11px] font-semibold tracking-[0.16em] uppercase">
            Open Fulfilment
          </p>
          <p className="text-forest mt-2 font-serif text-4xl font-medium">
            {overview.openFulfilmentCount}
          </p>
        </Link>
        <Link
          href="/orders?needsAttention=true"
          className="border-forest/15 bg-champagne/35 hover:border-forest border p-5"
        >
          <p className="text-sage text-[11px] font-semibold tracking-[0.16em] uppercase">
            Needs Attention
          </p>
          <p className="text-error mt-2 font-serif text-4xl font-medium">
            {overview.pendingAttentionCount}
          </p>
        </Link>
        <Link
          href="/orders?cancellationRequested=true"
          className="border-forest/15 bg-champagne/35 hover:border-forest border p-5"
        >
          <p className="text-sage text-[11px] font-semibold tracking-[0.16em] uppercase">
            Cancel Requests
          </p>
          <p className="text-bronze mt-2 font-serif text-4xl font-medium">
            {overview.cancellationRequestsCount}
          </p>
        </Link>
        <div className="border-forest/15 bg-champagne/35 border p-5">
          <p className="text-sage text-[11px] font-semibold tracking-[0.16em] uppercase">
            Low Stock SKUs
          </p>
          <p className="text-forest mt-2 font-serif text-4xl font-medium">
            {overview.lowStockCount}
          </p>
        </div>
      </div>

      {overview.revenueSummary ? (
        <section className="border-forest/15 bg-ivory space-y-3 border p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-serif text-2xl font-medium">Revenue Summary (Owner)</h2>
            {canExportCustomers ? (
              <button
                type="button"
                onClick={() => void handleExportCustomers()}
                className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center gap-2 border px-4 text-xs font-semibold tracking-[0.14em] uppercase"
              >
                <Download className="size-4" aria-hidden />
                Export Customers CSV
              </button>
            ) : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <p className="text-sage text-xs">Captured Orders</p>
              <p className="font-mono text-xl font-semibold">
                {overview.revenueSummary.capturedOrdersCount}
              </p>
            </div>
            <div>
              <p className="text-sage text-xs">Gross Captured</p>
              <p className="font-mono text-xl font-semibold">
                {formatPaiseToInr(overview.revenueSummary.grossCapturedPaise)}
              </p>
            </div>
            <div>
              <p className="text-sage text-xs">Refunded</p>
              <p className="font-mono text-xl font-semibold">
                {formatPaiseToInr(overview.revenueSummary.refundedPaise)}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {canReviewStock && overview.flaggedMovementsPreview.length > 0 ? (
        <section className="border-forest/15 bg-ivory space-y-3 border p-5">
          <h2 className="font-serif text-2xl font-medium">
            Flagged Stock Write-Offs / Large Adjustments ({overview.flaggedMovementsCount})
          </h2>
          <div className="space-y-2">
            {overview.flaggedMovementsPreview.map((item) => (
              <div
                key={item.id}
                className="border-forest/10 flex flex-wrap items-center justify-between gap-3 border p-3 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold">{item.sku}</span> · delta{' '}
                  <span className="font-mono">
                    {item.delta > 0 ? `+${item.delta}` : item.delta}
                  </span>{' '}
                  — {item.reason}
                </div>
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => void handleAcknowledge(item.id)}
                  className="bg-forest text-ivory hover:bg-ink inline-flex min-h-11 items-center gap-1.5 px-4 text-xs font-semibold tracking-[0.14em] uppercase disabled:opacity-50"
                >
                  <CheckCircle className="size-3.5" aria-hidden />
                  Acknowledge
                </button>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="border-forest/15 bg-ivory space-y-3 border p-5">
        <h2 className="font-serif text-2xl font-medium">Low-Stock Variants</h2>
        {overview.lowStock.length === 0 ? (
          <p className="text-sage text-sm">All active variants are healthy above threshold.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-forest/15 text-sage border-b uppercase">
                <tr>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Size</th>
                  <th className="py-2 pr-3">Available</th>
                  <th className="py-2 pr-3">Reserved</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {overview.lowStock.map((v) => (
                  <tr key={v.variantId} className="border-forest/10 border-b">
                    <td className="py-2.5 pr-3 font-medium">{v.productName}</td>
                    <td className="py-2.5 pr-3 font-mono">{v.sku}</td>
                    <td className="py-2.5 pr-3">{v.sizeLabel}</td>
                    <td className="text-error py-2.5 pr-3 font-mono font-semibold">
                      {v.available} / {v.threshold}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{v.reserved}</td>
                    <td className="py-2.5">
                      <Link
                        href={`/products/${v.productId}`}
                        className="text-bronze underline underline-offset-4"
                      >
                        Adjust stock
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}

export default function AdminHomePage() {
  return (
    <AdminShell
      title="Operations Overview"
      subtitle="Live fulfilment queue, stock alerts, and readiness"
    >
      {(ctx) => <OverviewContent ctx={ctx} />}
    </AdminShell>
  )
}
