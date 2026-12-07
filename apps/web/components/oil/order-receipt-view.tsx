'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import {
  formatPaiseToInr,
  FULFILMENT_METHOD,
  type OrderDetailResponseDto,
} from '@pressedoils/shared'
import { KeyRound, MapPin, Printer, RotateCcw, Store, Truck, XCircle } from 'lucide-react'
import {
  reissueStorePickupCode,
  requestAccountOrderCancellation,
  requestGuestTrackCancellation,
} from '@/lib/api'
import { useCart } from '@/lib/cart'
import { MobileOtpPanel } from './mobile-otp-panel'

interface OrderReceiptViewProps {
  order: OrderDetailResponseDto
  mode: 'account' | 'track-guest'
  verifiedPhone?: string
  onOrderUpdated?: () => void
}

export function OrderReceiptView({
  order,
  mode,
  verifiedPhone,
  onOrderUpdated,
}: OrderReceiptViewProps) {
  const router = useRouter()
  const { add, setOpen, getSessionToken, setSessionToken } = useCart()

  const [reorderMessage, setReorderMessage] = useState<string | null>(null)
  const [showCancelForm, setShowCancelForm] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelBusy, setCancelBusy] = useState(false)
  const [cancelFeedback, setCancelFeedback] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<string | null>(null)

  const [showPickupOtp, setShowPickupOtp] = useState(false)
  const [pickupPhoneInput, setPickupPhoneInput] = useState(verifiedPhone ?? '')
  const [pickupFeedback, setPickupFeedback] = useState<string | null>(null)
  const [pickupError, setPickupError] = useState<string | null>(null)
  const cancelFormRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (showCancelForm) {
      cancelFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [showCancelForm])

  function handleReorder() {
    const added: string[] = []
    const skipped: string[] = []
    for (const item of order.items) {
      if (item.isAvailableNow) {
        add(item.variantId, item.qty)
        added.push(`${item.productName} (${item.sizeLabel}) × ${item.qty}`)
      } else {
        skipped.push(`${item.productName} (${item.sizeLabel})`)
      }
    }

    if (added.length === 0) {
      setReorderMessage(
        'None of the bottles from this order are currently in stock. Explore the shop for fresh batches.',
      )
      return
    }

    const skipNotice =
      skipped.length > 0 ? ` Skipped currently unavailable: ${skipped.join(', ')}.` : ''
    setReorderMessage(
      `Added ${added.length} item(s) at today's prices without old coupons.${skipNotice}`,
    )
    setOpen(true)
  }

  async function submitCancellation(guestToken?: string, guestPhone?: string) {
    if (cancelBusy || cancelReason.trim().length < 5) return
    setCancelBusy(true)
    setCancelError(null)
    try {
      if (mode === 'account') {
        const res = await requestAccountOrderCancellation(order.orderNumber, {
          reason: cancelReason.trim(),
        })
        setCancelFeedback(res.message)
        setShowCancelForm(false)
        onOrderUpdated?.()
      } else if (guestToken && guestPhone) {
        const { data, nextSessionToken } = await requestGuestTrackCancellation(
          {
            orderNumber: order.orderNumber,
            phone: guestPhone,
            verificationToken: guestToken,
            reason: cancelReason.trim(),
          },
          { sessionToken: getSessionToken() },
        )
        if (nextSessionToken) setSessionToken(nextSessionToken)
        setCancelFeedback(data.message)
        setShowCancelForm(false)
        onOrderUpdated?.()
      }
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : 'Unable to submit cancellation request.')
    } finally {
      setCancelBusy(false)
    }
  }

  function handleSubmitCancelRequest(e: FormEvent) {
    e.preventDefault()
    void submitCancellation()
  }

  async function handlePickupReissueVerified(result: {
    phone: string
    verificationToken: string | null
  }) {
    if (!result.verificationToken) return
    setPickupError(null)
    try {
      const { data, nextSessionToken } = await reissueStorePickupCode(
        {
          orderNumber: order.orderNumber,
          phone: result.phone,
          verificationToken: result.verificationToken,
        },
        { sessionToken: getSessionToken() },
      )
      if (nextSessionToken) setSessionToken(nextSessionToken)
      setPickupFeedback(
        `New pickup code sent to ${data.maskedPhone}${data.maskedEmail ? ` and ${data.maskedEmail}` : ''}. Collect by ${data.lastCollectionDate}.`,
      )
      setShowPickupOtp(false)
      onOrderUpdated?.()
    } catch (err) {
      setPickupError(err instanceof Error ? err.message : 'Unable to send a new pickup code.')
    }
  }

  return (
    <div className="border-forest/15 bg-ivory space-y-6 border p-5 sm:p-8 print:border-0 print:p-0">
      <div className="border-gold/50 bg-champagne/60 flex flex-wrap items-center justify-between gap-3 border px-4 py-2.5 text-xs">
        <span className="text-bronze font-semibold tracking-[0.16em] uppercase">
          {order.receiptDisclaimer}
        </span>
        <button
          type="button"
          onClick={() => window.print()}
          className="text-forest hover:text-bronze inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold tracking-[0.14em] uppercase print:hidden"
        >
          <Printer className="size-4" aria-hidden />
          Print summary
        </button>
      </div>

      <div className="border-forest/15 flex flex-wrap items-start justify-between gap-4 border-b pb-5">
        <div>
          <p className="text-sage text-[11px] font-semibold tracking-[0.18em] uppercase">
            Order summary
          </p>
          <h2 className="mt-1 font-mono text-xl font-semibold sm:text-2xl">{order.orderNumber}</h2>
          <p className="text-sage mt-1 text-xs">
            Placed on {new Date(order.createdAt).toLocaleString('en-IN')} ·{' '}
            {order.paymentMethod === 'COD' ? 'Cash / Pay at Store' : 'Online Payment'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className="border-forest/25 bg-champagne/70 text-forest border px-3 py-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase">
            {order.orderStatus.replace(/_/g, ' ')}
          </span>
          <span className="border-gold/40 bg-ivory text-bronze border px-3 py-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase">
            Payment: {order.paymentStatus}
          </span>
        </div>
      </div>

      {/* Fulfilment details */}
      {order.fulfilmentMethod === FULFILMENT_METHOD.STORE_PICKUP && order.pickup ? (
        <div className="border-forest/15 bg-champagne/35 space-y-2 border p-4 text-xs">
          <p className="text-forest flex items-center gap-2 font-semibold">
            <Store className="size-4" aria-hidden />
            Store pickup — {order.pickup.locationName}
          </p>
          <p className="text-ink/85">{order.pickup.address}</p>
          <p className="text-sage">Hours: {order.pickup.hours}</p>
          {order.pickup.lastCollectionDate ? (
            <p className="text-success font-medium">
              Collect by: {order.pickup.lastCollectionDate}
            </p>
          ) : null}
          {order.orderStatus === 'READY_FOR_PICKUP' ? (
            <div className="pt-2 print:hidden">
              <button
                type="button"
                onClick={() => setShowPickupOtp((v) => !v)}
                className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center gap-2 border px-4 text-xs font-semibold tracking-[0.14em] uppercase transition-colors"
              >
                <KeyRound className="size-4" aria-hidden />
                Send new pickup code
              </button>
            </div>
          ) : null}
          {showPickupOtp ? (
            <div className="pt-2 print:hidden">
              <MobileOtpPanel
                purpose="PICKUP_CODE_REISSUE"
                phone={pickupPhoneInput}
                onPhoneChange={setPickupPhoneInput}
                lockedPhone={Boolean(verifiedPhone)}
                title="Verify mobile to rotate pickup code"
                description="Generates a fresh 6-digit pickup code via SMS and email and invalidates earlier codes."
                onVerified={(res) => void handlePickupReissueVerified(res)}
              />
            </div>
          ) : null}
          {pickupFeedback ? <p className="text-success font-medium">{pickupFeedback}</p> : null}
          {pickupError ? <p className="text-error font-medium">{pickupError}</p> : null}
        </div>
      ) : order.deliveryAddress ? (
        <div className="border-forest/15 bg-champagne/35 space-y-1 border p-4 text-xs">
          <p className="text-forest flex items-center gap-2 font-semibold">
            <MapPin className="size-4" aria-hidden />
            Delivery address
          </p>
          <p className="text-ink font-medium">
            {order.deliveryAddress.name} ({order.deliveryAddress.maskedPhone})
          </p>
          <p className="text-ink/85">
            {order.deliveryAddress.line1}
            {order.deliveryAddress.line2 ? `, ${order.deliveryAddress.line2}` : ''}
          </p>
          <p className="text-ink/85">
            {order.deliveryAddress.city}, {order.deliveryAddress.state} –{' '}
            {order.deliveryAddress.pincode}
          </p>
          {order.trackingUrl ? (
            <p className="pt-1 print:hidden">
              <a
                href={order.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-bronze inline-flex min-h-11 items-center gap-1.5 font-semibold underline underline-offset-4"
              >
                <Truck className="size-4" aria-hidden />
                Open carrier shipment tracking
              </a>
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Line items */}
      <ul className="divide-forest/15 divide-y text-sm">
        {order.items.map((item) => (
          <li
            key={`${item.variantId}-${item.sizeLabel}`}
            className="flex justify-between gap-4 py-3"
          >
            <div>
              <p className="font-medium">
                {item.productName} — {item.sizeLabel} × {item.qty}
              </p>
              <p className="text-sage text-xs">
                {formatPaiseToInr(item.unitPricePaise)} each
                {item.hsnCode ? ` · HSN ${item.hsnCode}` : ''}
                {!item.isAvailableNow ? ' · Currently unavailable' : ''}
              </p>
            </div>
            <p className="font-medium tabular-nums">{formatPaiseToInr(item.lineTotalPaise)}</p>
          </li>
        ))}
      </ul>

      {/* Totals */}
      <dl className="border-forest/15 space-y-2 border-t pt-4 text-xs">
        <div className="flex justify-between">
          <dt className="text-sage">Items subtotal</dt>
          <dd className="tabular-nums">{formatPaiseToInr(order.subtotalPaise)}</dd>
        </div>
        {order.discountPaise > 0 ? (
          <div className="text-success flex justify-between">
            <dt>Coupon{order.couponCode ? ` (${order.couponCode})` : ''}</dt>
            <dd className="tabular-nums">−{formatPaiseToInr(order.discountPaise)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between">
          <dt className="text-sage">Shipping</dt>
          <dd className="tabular-nums">
            {order.shippingPaise === 0 ? 'Free' : formatPaiseToInr(order.shippingPaise)}
          </dd>
        </div>
        {order.codFeePaise > 0 ? (
          <div className="flex justify-between">
            <dt className="text-sage">COD fee</dt>
            <dd className="tabular-nums">{formatPaiseToInr(order.codFeePaise)}</dd>
          </div>
        ) : null}
        {order.showTaxBreakdown && order.tax.showTaxBreakdown ? (
          <div className="text-sage flex justify-between">
            <dt>
              {order.gstIncludedInPrice
                ? `Includes GST (${(order.gstRateBps / 100).toFixed(0)}%)`
                : `GST (${(order.gstRateBps / 100).toFixed(0)}%)`}
            </dt>
            <dd className="tabular-nums">{formatPaiseToInr(order.tax.taxPaise)}</dd>
          </div>
        ) : null}
        <div className="border-forest/15 flex items-baseline justify-between border-t pt-3">
          <dt className="text-xs font-semibold tracking-[0.18em] uppercase">Total</dt>
          <dd className="font-serif text-2xl font-medium tabular-nums">
            {formatPaiseToInr(order.totalPaise)}
          </dd>
        </div>
        {order.refundedPaise > 0 ? (
          <div className="text-success flex justify-between pt-1 font-medium">
            <dt>Refunded</dt>
            <dd className="tabular-nums">{formatPaiseToInr(order.refundedPaise)}</dd>
          </div>
        ) : null}
      </dl>

      {/* Status Timeline */}
      <div className="border-forest/15 border-t pt-5">
        <h3 className="text-bronze text-xs font-semibold tracking-[0.2em] uppercase">
          Order timeline
        </h3>
        <ol className="mt-3 space-y-3">
          {order.timeline.map((ev, idx) => (
            <li key={`${ev.createdAt}-${idx}`} className="border-gold/50 border-l-2 pl-4 text-xs">
              <p className="text-forest font-semibold">{ev.status.replace(/_/g, ' ')}</p>
              {ev.note ? <p className="text-ink/85 mt-0.5">{ev.note}</p> : null}
              <p className="text-sage mt-0.5">{new Date(ev.createdAt).toLocaleString('en-IN')}</p>
            </li>
          ))}
        </ol>
      </div>

      {/* Actions */}
      <div className="border-forest/15 flex flex-wrap gap-3 border-t pt-5 print:hidden">
        <button
          type="button"
          onClick={handleReorder}
          className="bg-forest text-ivory hover:bg-ink inline-flex min-h-11 items-center gap-2 px-5 text-xs font-semibold tracking-[0.16em] uppercase transition-colors"
        >
          <RotateCcw className="size-4" aria-hidden />
          Reorder items
        </button>

        {order.canRequestCancellation && !cancelFeedback ? (
          <button
            type="button"
            onClick={() => setShowCancelForm((v) => !v)}
            className="border-error/40 text-error hover:bg-error-bg inline-flex min-h-11 items-center gap-2 border px-5 text-xs font-semibold tracking-[0.16em] uppercase transition-colors"
          >
            <XCircle className="size-4" aria-hidden />
            Request cancellation
          </button>
        ) : null}

        {mode === 'account' ? (
          <button
            type="button"
            onClick={() => router.push('/account')}
            className="border-forest/30 text-forest hover:border-forest inline-flex min-h-11 items-center px-5 text-xs font-semibold tracking-[0.16em] uppercase"
          >
            All orders
          </button>
        ) : null}
      </div>

      {reorderMessage ? (
        <p role="status" className="border-gold/40 bg-champagne/60 text-forest border p-3 text-xs">
          {reorderMessage}
        </p>
      ) : null}

      {order.cancellationRequested || cancelFeedback ? (
        <p role="status" className="border-gold/40 bg-champagne/60 text-bronze border p-3 text-xs">
          {cancelFeedback ??
            'Cancellation request has been logged for our team. You will receive an SMS/email once processed.'}
        </p>
      ) : null}

      <div ref={cancelFormRef}>
        {showCancelForm && mode === 'account' ? (
          <form
            onSubmit={(e) => void handleSubmitCancelRequest(e)}
            className="border-forest/20 bg-champagne/40 space-y-3 border p-4 print:hidden"
          >
            <label
              htmlFor="cancel-reason-input"
              className="text-forest block text-xs font-semibold"
            >
              Reason for requesting cancellation
            </label>
            <textarea
              id="cancel-reason-input"
              required
              minLength={5}
              maxLength={300}
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Share a brief reason so our team can review and process your refund"
              className="border-forest/30 bg-ivory text-forest w-full border p-3 text-sm"
            />
            {cancelError ? <p className="text-error text-xs">{cancelError}</p> : null}
            <div className="flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={cancelBusy || cancelReason.trim().length < 5}
                className="bg-error text-ivory min-h-11 px-5 text-xs font-semibold tracking-[0.16em] uppercase disabled:opacity-45"
              >
                {cancelBusy ? 'Submitting…' : 'Submit cancellation request'}
              </button>
              <button
                type="button"
                onClick={() => setShowCancelForm(false)}
                className="border-forest/30 text-sage min-h-11 border px-4 text-xs font-semibold tracking-[0.14em] uppercase"
              >
                Keep order
              </button>
            </div>
          </form>
        ) : null}

        {showCancelForm && mode === 'track-guest' ? (
          <div className="border-forest/20 bg-champagne/40 space-y-3 border p-4 print:hidden">
            <label
              htmlFor="guest-cancel-reason"
              className="text-forest block text-xs font-semibold"
            >
              1. Reason for cancellation request
            </label>
            <textarea
              id="guest-cancel-reason"
              required
              minLength={5}
              maxLength={300}
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Share a brief reason before confirming via OTP"
              className="border-forest/30 bg-ivory text-forest w-full border p-3 text-sm"
            />
            {cancelReason.trim().length >= 5 ? (
              <MobileOtpPanel
                purpose="ORDER_TRACKING"
                phone={verifiedPhone ?? ''}
                lockedPhone={Boolean(verifiedPhone)}
                title="2. Verify mobile OTP to submit cancellation request"
                onVerified={(res) => {
                  if (res.verificationToken) {
                    void submitCancellation(res.verificationToken, res.phone)
                  }
                }}
              />
            ) : null}
            {cancelError ? <p className="text-error text-xs">{cancelError}</p> : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
