'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { ADMIN_PERMISSIONS, formatPaiseToInr } from '@pressedoils/shared'
import { ArrowLeft } from 'lucide-react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import { adminApi, hasPerm } from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert, validateFields } from '@/lib/form-validation'

interface OrderDetailShape {
  id: string
  orderNumber: string
  orderStatus: string
  paymentMethod: string
  paymentStatus: string
  fulfilmentMethod: 'DELIVERY' | 'STORE_PICKUP'
  needsAttention: boolean
  cancellationRequestedAt: string | null
  trackingUrl: string | null
  recipient: {
    name: string
    phone: string
    line1: string | null
    line2: string | null
    city: string | null
    state: string | null
    pincode: string | null
  }
  money: {
    subtotalPaise: number
    shippingPaise: number
    codFeePaise: number
    discountPaise: number
    taxPaise: number
    totalPaise: number
    refundedPaise: number
  } | null
  items: Array<{
    id: string
    productName: string
    sizeLabel: string
    sku: string
    batchNo: string | null
    qty: number
    unitPricePaise: number | null
  }>
  events: Array<{
    id: string
    status: string
    note: string | null
    actor: string
    createdAt: string
  }>
  refunds: Array<{
    id: string
    amountPaise: number
    status: string
    reason: string
    createdAt: string
  }>
}

function OrderDetailContent({ ctx, orderId }: { ctx: AdminShellContext; orderId: string }) {
  const [order, setOrder] = useState<OrderDetailShape | null>(null)
  const [trackingUrl, setTrackingUrl] = useState('')
  const [pickupCode, setPickupCode] = useState('')
  const [pickupFallbackId, setPickupFallbackId] = useState('')
  const [actionReason, setActionReason] = useState('')
  const [refundRupees, setRefundRupees] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const trackingUrlRef = useRef<HTMLInputElement>(null)
  const pickupCodeRef = useRef<HTMLInputElement>(null)
  const pickupFallbackRef = useRef<HTMLInputElement>(null)
  const actionReasonRef = useRef<HTMLInputElement>(null)
  const refundRupeesRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const data = (await adminApi.getOrder(orderId)) as unknown as OrderDetailShape
      setOrder(data)
      setTrackingUrl(data.trackingUrl ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load order')
    }
  }, [orderId])

  useEffect(() => {
    void load()
  }, [load])

  async function runAction(
    action: string,
    body?: Record<string, unknown>,
    opts?: { stepUp?: boolean; idempotencyKey?: string },
  ) {
    setError(null)
    setStatusMsg(null)
    setFieldErrors({})
    try {
      const exec = () => adminApi.orderAction(orderId, action, body, opts?.idempotencyKey)
      const res = opts?.stepUp ? await ctx.runWithStepUp(exec) : await exec()
      if (res) {
        const msg = `Action "${action}" completed.`
        setStatusMsg(msg)
        pushAdminAlert({ kind: 'success', title: 'Order updated', message: msg })
        await load()
      }
    } catch (err) {
      notifyAdminError(err, `Failed action: ${action}`, setError)
    }
  }

  if (!order) {
    return <p className="text-sage text-sm">{error ?? 'Loading order details…'}</p>
  }

  const canFulfil = hasPerm(ctx.profile, ADMIN_PERMISSIONS.ORDERS_FULFIL)
  const canCancel = hasPerm(ctx.profile, ADMIN_PERMISSIONS.ORDERS_CANCEL)
  const canRefund = hasPerm(ctx.profile, ADMIN_PERMISSIONS.ORDERS_REFUND)
  const canRequestCancel = hasPerm(ctx.profile, ADMIN_PERMISSIONS.ORDERS_REQUEST_CANCEL)

  return (
    <div className="space-y-6">
      <Link
        href="/orders"
        className="text-bronze inline-flex items-center gap-1.5 text-xs uppercase"
      >
        <ArrowLeft className="size-4" aria-hidden /> All orders
      </Link>

      {statusMsg ? (
        <div
          role="status"
          className="border-success/40 bg-success-bg text-success border p-3 text-xs"
        >
          {statusMsg}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <section className="border-forest/15 bg-ivory space-y-2 border p-5 text-xs">
            <h2 className="font-serif text-2xl font-medium">
              {order.orderNumber} · {order.orderStatus}
            </h2>
            <p className="text-sage">
              {order.fulfilmentMethod} · {order.paymentMethod} ({order.paymentStatus})
            </p>
            {order.cancellationRequestedAt ? (
              <p className="text-error font-semibold">
                Cancellation requested at {new Date(order.cancellationRequestedAt).toLocaleString()}
              </p>
            ) : null}
            <div className="border-forest/10 border-t pt-3">
              <p className="font-semibold">{order.recipient.name}</p>
              <p className="font-mono">{order.recipient.phone}</p>
              {order.recipient.line1 ? (
                <p className="text-sage mt-1">
                  {order.recipient.line1},{' '}
                  {order.recipient.line2 ? `${order.recipient.line2}, ` : ''}
                  {order.recipient.city}, {order.recipient.state} – {order.recipient.pincode}
                </p>
              ) : null}
            </div>
          </section>

          <section className="border-forest/15 bg-ivory space-y-2 border p-5 text-xs">
            <h3 className="font-serif text-xl font-medium">Items</h3>
            {order.items.map((item) => (
              <div key={item.id} className="border-forest/10 flex justify-between border-b py-2">
                <div>
                  <p className="font-medium">
                    {item.productName} ({item.sizeLabel}) × {item.qty}
                  </p>
                  <p className="text-sage font-mono">
                    SKU {item.sku} {item.batchNo ? `· Batch ${item.batchNo}` : ''}
                  </p>
                </div>
                <div className="font-mono">
                  {item.unitPricePaise !== null
                    ? formatPaiseToInr(item.unitPricePaise * item.qty)
                    : '—'}
                </div>
              </div>
            ))}
            {order.money ? (
              <div className="space-y-1 pt-2 font-mono">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatPaiseToInr(order.money.subtotalPaise)}</span>
                </div>
                <div className="flex justify-between font-semibold">
                  <span>Total</span>
                  <span>{formatPaiseToInr(order.money.totalPaise)}</span>
                </div>
                {order.money.refundedPaise > 0 ? (
                  <div className="text-error flex justify-between">
                    <span>Refunded</span>
                    <span>{formatPaiseToInr(order.money.refundedPaise)}</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="border-forest/15 bg-ivory space-y-2 border p-5 text-xs">
            <h3 className="font-serif text-xl font-medium">Audit &amp; Status Timeline</h3>
            {order.events.map((ev) => (
              <div key={ev.id} className="border-forest/10 border-b py-2">
                <span className="font-semibold">{ev.status}</span> ·{' '}
                <span className="text-sage">{ev.actor}</span>
                {ev.note ? <p className="text-ink/85 mt-0.5">{ev.note}</p> : null}
              </div>
            ))}
          </section>
        </div>

        {/* Fulfilment & Sensitive Actions */}
        <aside className="space-y-5 lg:col-span-5">
          {canFulfil ? (
            <section className="border-forest/15 bg-champagne/35 space-y-3 border p-5 text-xs">
              <h3 className="font-serif text-2xl font-medium">Fulfilment Steps</h3>
              <div className="flex flex-wrap gap-2">
                {order.orderStatus === 'PAID' || order.orderStatus === 'COD_PENDING' ? (
                  <button
                    type="button"
                    onClick={() => void runAction('confirm')}
                    className="bg-forest text-ivory min-h-11 px-4 text-xs font-semibold uppercase"
                  >
                    Confirm Order
                  </button>
                ) : null}
                {order.orderStatus === 'CONFIRMED' ? (
                  <button
                    type="button"
                    onClick={() => void runAction('pack')}
                    className="bg-forest text-ivory min-h-11 px-4 text-xs font-semibold uppercase"
                  >
                    Mark Packed
                  </button>
                ) : null}
                {order.orderStatus === 'PACKED' && order.fulfilmentMethod === 'STORE_PICKUP' ? (
                  <button
                    type="button"
                    onClick={() => void runAction('ready-for-pickup')}
                    className="bg-forest text-ivory min-h-11 px-4 text-xs font-semibold uppercase"
                  >
                    Ready for Pickup (+ Code)
                  </button>
                ) : null}
                {order.orderStatus === 'SHIPPED' ? (
                  <button
                    type="button"
                    onClick={() => void runAction('deliver')}
                    className="bg-forest text-ivory min-h-11 px-4 text-xs font-semibold uppercase"
                  >
                    Mark Delivered
                  </button>
                ) : null}
              </div>

              {order.orderStatus === 'PACKED' && order.fulfilmentMethod === 'DELIVERY' ? (
                <div className="border-forest/15 space-y-2 border-t pt-3">
                  <label
                    htmlFor="order-tracking-url"
                    className="text-sage block text-[11px] uppercase"
                  >
                    Carrier tracking URL (optional)
                  </label>
                  <input
                    id="order-tracking-url"
                    ref={trackingUrlRef}
                    type="url"
                    placeholder="Carrier tracking URL (https://...)"
                    value={trackingUrl}
                    onChange={(e) => {
                      setTrackingUrl(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, trackingUrl: '' }))
                    }}
                    className={`bg-ivory min-h-11 w-full border px-3 text-xs ${
                      fieldErrors.trackingUrl
                        ? 'border-error ring-error ring-1'
                        : 'border-forest/30'
                    }`}
                  />
                  {fieldErrors.trackingUrl ? (
                    <p className="text-error text-[11px]">{fieldErrors.trackingUrl}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = trackingUrl.trim()
                      if (trimmed) {
                        let validUrl: boolean
                        try {
                          const u = new URL(trimmed)
                          validUrl = u.protocol === 'https:' || u.protocol === 'http:'
                        } catch {
                          validUrl = false
                        }
                        if (!validUrl) {
                          const res = validateFields([
                            {
                              key: 'trackingUrl',
                              label: 'Tracking URL',
                              error: 'Must be a valid http(s) URL',
                              element: trackingUrlRef.current,
                            },
                          ])
                          setFieldErrors(res.fieldErrors)
                          return
                        }
                      }
                      void runAction('ship', trimmed ? { trackingUrl: trimmed } : {})
                    }}
                    className="bg-forest text-ivory min-h-11 w-full px-4 text-xs font-semibold uppercase"
                  >
                    Mark Shipped
                  </button>
                </div>
              ) : null}

              {order.orderStatus === 'READY_FOR_PICKUP' ? (
                <div className="border-forest/15 space-y-2 border-t pt-3">
                  <label
                    htmlFor="order-pickup-code"
                    className="text-sage block text-[11px] uppercase"
                  >
                    Customer 6-digit pickup code <span className="text-error">*</span>
                  </label>
                  <input
                    id="order-pickup-code"
                    ref={pickupCodeRef}
                    type="text"
                    placeholder="Customer 6-digit pickup code"
                    value={pickupCode}
                    onChange={(e) => {
                      setPickupCode(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, pickupCode: '' }))
                    }}
                    className={`bg-ivory min-h-11 w-full border px-3 font-mono text-xs ${
                      fieldErrors.pickupCode ? 'border-error ring-error ring-1' : 'border-forest/30'
                    }`}
                  />
                  {fieldErrors.pickupCode ? (
                    <p className="text-error text-[11px]">{fieldErrors.pickupCode}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      const code = pickupCode.trim()
                      const check = validateFields([
                        {
                          key: 'pickupCode',
                          label: 'Pickup Code',
                          error: /^\d{6}$/.test(code) ? null : 'Enter the 6-digit pickup code',
                          element: pickupCodeRef.current,
                        },
                      ])
                      if (!check.ok) {
                        setFieldErrors(check.fieldErrors)
                        return
                      }
                      void runAction('pickup-complete', { pickupCode: code })
                    }}
                    className="bg-forest text-ivory min-h-11 w-full px-4 text-xs font-semibold uppercase"
                  >
                    Verify Code &amp; Complete Pickup
                  </button>
                  <label
                    htmlFor="order-fallback-id"
                    className="text-sage block pt-1 text-[11px] uppercase"
                  >
                    Counter fallback photo-ID note <span className="text-error">*</span>
                  </label>
                  <input
                    id="order-fallback-id"
                    ref={pickupFallbackRef}
                    type="text"
                    placeholder="Counter fallback photo-ID note"
                    value={pickupFallbackId}
                    onChange={(e) => {
                      setPickupFallbackId(e.target.value)
                      setFieldErrors((prev) => ({ ...prev, pickupFallbackId: '' }))
                    }}
                    className={`bg-ivory min-h-11 w-full border px-3 text-xs ${
                      fieldErrors.pickupFallbackId
                        ? 'border-error ring-error ring-1'
                        : 'border-forest/30'
                    }`}
                  />
                  {fieldErrors.pickupFallbackId ? (
                    <p className="text-error text-[11px]">{fieldErrors.pickupFallbackId}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      const refNote = pickupFallbackId.trim()
                      const check = validateFields([
                        {
                          key: 'pickupFallbackId',
                          label: 'Photo-ID Reference',
                          error:
                            refNote.length >= 3
                              ? null
                              : 'Enter at least 3 characters for customer photo-ID reference',
                          element: pickupFallbackRef.current,
                        },
                      ])
                      if (!check.ok) {
                        setFieldErrors(check.fieldErrors)
                        return
                      }
                      void runAction('pickup-complete', {
                        fallbackVerified: true,
                        fallbackIdReference: refNote,
                      })
                    }}
                    className="border-forest text-forest min-h-11 w-full border px-4 text-xs font-semibold uppercase"
                  >
                    Counter Photo-ID Fallback Pickup
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="border-forest/15 bg-ivory space-y-3 border p-5 text-xs">
            <h3 className="font-serif text-xl font-medium">Cancellation &amp; Refunds</h3>
            <div className="space-y-1">
              <label
                htmlFor="order-action-reason"
                className="text-sage block text-[11px] uppercase"
              >
                Reason (required for cancel / refund) <span className="text-error">*</span>
              </label>
              <input
                id="order-action-reason"
                ref={actionReasonRef}
                type="text"
                placeholder="Mandatory reason (min 3 chars)"
                value={actionReason}
                onChange={(e) => {
                  setActionReason(e.target.value)
                  setFieldErrors((prev) => ({ ...prev, actionReason: '' }))
                }}
                className={`bg-ivory min-h-11 w-full border px-3 text-xs ${
                  fieldErrors.actionReason ? 'border-error ring-error ring-1' : 'border-forest/30'
                }`}
              />
              {fieldErrors.actionReason ? (
                <p className="text-error text-[11px]">{fieldErrors.actionReason}</p>
              ) : null}
            </div>

            {canRequestCancel ? (
              <button
                type="button"
                onClick={() => {
                  const reason = actionReason.trim()
                  const check = validateFields([
                    {
                      key: 'actionReason',
                      label: 'Reason',
                      error: reason.length >= 3 ? null : 'Enter a reason (at least 3 characters)',
                      element: actionReasonRef.current,
                    },
                  ])
                  if (!check.ok) {
                    setFieldErrors(check.fieldErrors)
                    return
                  }
                  void runAction('request-cancel', { reason })
                }}
                className="border-bronze text-bronze hover:bg-bronze hover:text-ivory min-h-11 w-full border px-4 text-xs font-semibold uppercase"
              >
                Staff: Request Cancellation (Alerts Owner)
              </button>
            ) : null}

            {canCancel ? (
              <button
                type="button"
                onClick={() => {
                  const reason = actionReason.trim()
                  const check = validateFields([
                    {
                      key: 'actionReason',
                      label: 'Reason',
                      error: reason.length >= 3 ? null : 'Enter a reason (at least 3 characters)',
                      element: actionReasonRef.current,
                    },
                  ])
                  if (!check.ok) {
                    setFieldErrors(check.fieldErrors)
                    return
                  }
                  void runAction('cancel', { reason }, { stepUp: true })
                }}
                className="border-error text-error hover:bg-error hover:text-ivory min-h-11 w-full border px-4 text-xs font-semibold uppercase"
              >
                Owner (Step-Up): Cancel &amp; Restore Stock
              </button>
            ) : null}

            {canRefund ? (
              <div className="border-forest/15 space-y-2 border-t pt-3">
                <input
                  ref={refundRupeesRef}
                  type="number"
                  min="1"
                  placeholder="Optional partial refund (₹) — blank = full"
                  value={refundRupees}
                  onChange={(e) => {
                    setRefundRupees(e.target.value)
                    setFieldErrors((prev) => ({ ...prev, refundRupees: '' }))
                  }}
                  className={`bg-ivory min-h-11 w-full border px-3 font-mono text-xs ${
                    fieldErrors.refundRupees ? 'border-error ring-error ring-1' : 'border-forest/30'
                  }`}
                />
                {fieldErrors.refundRupees ? (
                  <p className="text-error text-[11px]">{fieldErrors.refundRupees}</p>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    const reason = actionReason.trim()
                    const rupeesVal = refundRupees.trim()
                    const parsedRupees = Number(rupeesVal)
                    const check = validateFields([
                      {
                        key: 'actionReason',
                        label: 'Reason',
                        error: reason.length >= 3 ? null : 'Enter a reason (at least 3 characters)',
                        element: actionReasonRef.current,
                      },
                      {
                        key: 'refundRupees',
                        label: 'Refund Amount',
                        error:
                          !rupeesVal || (Number.isFinite(parsedRupees) && parsedRupees > 0)
                            ? null
                            : 'Refund amount must be greater than ₹0',
                        element: refundRupeesRef.current,
                      },
                    ])
                    if (!check.ok) {
                      setFieldErrors(check.fieldErrors)
                      return
                    }
                    void runAction(
                      'refund',
                      {
                        reason,
                        ...(rupeesVal ? { amountPaise: Math.round(parsedRupees * 100) } : {}),
                      },
                      { stepUp: true, idempotencyKey: `adm-refund-${Date.now()}` },
                    )
                  }}
                  className="bg-error text-ivory min-h-11 w-full px-4 text-xs font-semibold uppercase"
                >
                  Owner (Step-Up): Issue Gateway Refund
                </button>
              </div>
            ) : null}
          </section>
        </aside>
      </div>
    </div>
  )
}

export default function AdminOrderDetailPage() {
  const params = useParams<{ id: string }>()
  return (
    <AdminShell
      title="Order Operations"
      subtitle="Fulfilment actions, verification, and audit timeline"
    >
      {(ctx) => <OrderDetailContent ctx={ctx} orderId={params.id} />}
    </AdminShell>
  )
}
