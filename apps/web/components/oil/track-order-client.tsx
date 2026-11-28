'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import type { TrackLookupResponseDto } from '@pressedoils/shared'
import { ArrowLeft, PackageSearch, Truck } from 'lucide-react'
import { ApiRequestError, lookupOrderTracking, unlockTrackOrderWithOtp } from '@/lib/api'
import { useCart } from '@/lib/cart'
import { MobileOtpPanel } from './mobile-otp-panel'
import { OrderReceiptView } from './order-receipt-view'

export function TrackOrderClient() {
  const searchParams = useSearchParams()
  const tokenParam = searchParams.get('token') ?? ''
  const orderParam = searchParams.get('order') ?? ''
  const { getSessionToken, setSessionToken } = useCart()

  const [orderNumber, setOrderNumber] = useState(orderParam)
  const [phone, setPhone] = useState('')
  const [turnstileToken, setTurnstileToken] = useState('')
  const [captchaRequired, setCaptchaRequired] = useState(false)
  const [loading, setLoading] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [result, setResult] = useState<TrackLookupResponseDto | null>(null)
  const [verifiedPhone, setVerifiedPhone] = useState<string>('')

  useEffect(() => {
    if (!tokenParam) return
    let active = true
    setLoading(true)
    setErrorMessage(null)
    lookupOrderTracking({ token: tokenParam })
      .then((res) => {
        if (!active) return
        setResult(res)
        setOrderNumber(res.orderNumber)
      })
      .catch((err) => {
        if (!active) return
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'We could not find an active order matching this tracking link.',
        )
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [tokenParam])

  async function handleLookupSubmit(e: FormEvent) {
    e.preventDefault()
    if (loading) return
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await lookupOrderTracking({
        orderNumber: orderNumber.trim().toUpperCase(),
        phone: phone.trim(),
        ...(turnstileToken.trim() ? { turnstileToken: turnstileToken.trim() } : {}),
      })
      setResult(res)
      setCaptchaRequired(false)
    } catch (err) {
      if (err instanceof ApiRequestError && err.captchaRequired) {
        setCaptchaRequired(true)
      }
      setResult(null)
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'We could not find an active order matching those details.',
      )
    } finally {
      setLoading(false)
    }
  }

  async function handleOtpUnlock(otpRes: { phone: string; verificationToken: string | null }) {
    if (!otpRes.verificationToken || !result) return
    setErrorMessage(null)
    try {
      const { data, nextSessionToken } = await unlockTrackOrderWithOtp(
        {
          orderNumber: result.orderNumber,
          phone: otpRes.phone,
          verificationToken: otpRes.verificationToken,
        },
        { sessionToken: getSessionToken() },
      )
      if (nextSessionToken) setSessionToken(nextSessionToken)
      setVerifiedPhone(otpRes.phone)
      setResult(data)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to unlock full order details.')
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-5 pt-28 pb-20 md:px-10">
      <Link
        href="/shop"
        className="text-sage hover:text-forest inline-flex min-h-11 items-center gap-2 text-xs font-semibold tracking-[0.18em] uppercase transition-colors print:hidden"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Continue shopping
      </Link>

      <div className="mt-2 print:hidden">
        <p className="text-bronze text-xs font-semibold tracking-[0.24em] uppercase">
          Order status &amp; tracking
        </p>
        <h1 className="mt-2 font-serif text-4xl font-medium sm:text-5xl">Track your order</h1>
        <p className="text-sage mt-2 text-sm leading-relaxed">
          Check live status and dispatch updates using your order number and mobile number, or{' '}
          <Link href="/account" className="text-bronze underline underline-offset-4">
            sign in with your mobile number
          </Link>{' '}
          for full receipts and order history.
        </p>
      </div>

      <form
        onSubmit={(e) => void handleLookupSubmit(e)}
        className="border-forest/15 bg-ivory mt-8 space-y-4 border p-5 sm:p-7 print:hidden"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="track-order-number"
              className="text-sage block text-[11px] font-semibold tracking-[0.18em] uppercase"
            >
              Order number
            </label>
            <input
              id="track-order-number"
              type="text"
              required
              value={orderNumber}
              onChange={(e) => setOrderNumber(e.target.value.toUpperCase())}
              placeholder="ORD-261125-ABCDE"
              className="border-forest/30 bg-ivory text-forest placeholder:text-sage/70 min-h-11 w-full border px-3.5 font-mono text-sm"
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="track-phone"
              className="text-sage block text-[11px] font-semibold tracking-[0.18em] uppercase"
            >
              Mobile number
            </label>
            <input
              id="track-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile"
              className="border-forest/30 bg-ivory text-forest placeholder:text-sage/70 min-h-11 w-full border px-3.5 font-mono text-sm"
            />
          </div>
        </div>

        {captchaRequired ? (
          <div className="space-y-1">
            <label htmlFor="track-turnstile" className="text-sage block text-xs">
              Security verification token
            </label>
            <input
              id="track-turnstile"
              type="text"
              value={turnstileToken}
              onChange={(e) => setTurnstileToken(e.target.value)}
              placeholder="Paste Turnstile token"
              className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 font-mono text-xs"
            />
          </div>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className="bg-forest text-ivory hover:bg-ink inline-flex min-h-12 items-center justify-center gap-2 px-6 text-xs font-semibold tracking-[0.2em] uppercase transition-colors disabled:opacity-45"
        >
          <PackageSearch className="size-4" aria-hidden />
          {loading ? 'Checking…' : 'Check order status'}
        </button>
      </form>

      {errorMessage ? (
        <p role="alert" className="border-error/40 bg-error-bg text-error mt-6 border p-4 text-sm">
          {errorMessage}
        </p>
      ) : null}

      {result && result.verified ? (
        <div className="mt-8">
          <OrderReceiptView
            order={result}
            mode="track-guest"
            verifiedPhone={verifiedPhone || phone}
          />
        </div>
      ) : null}

      {result && !result.verified ? (
        <div className="mt-8 space-y-6">
          {/* Strictly redacted status card: timeline, carrier link, item names & quantities only */}
          <section className="border-forest/15 bg-ivory space-y-5 border p-5 sm:p-7">
            <div className="border-forest/15 flex flex-wrap items-start justify-between gap-4 border-b pb-4">
              <div>
                <p className="text-sage text-[11px] font-semibold tracking-[0.18em] uppercase">
                  Order status
                </p>
                <h2 className="mt-1 font-mono text-xl font-semibold">{result.orderNumber}</h2>
                <p className="text-sage mt-1 text-xs">
                  Placed {new Date(result.createdAt).toLocaleString('en-IN')} ·{' '}
                  {result.fulfilmentMethod === 'STORE_PICKUP' ? 'Store pickup' : 'Home delivery'}
                </p>
              </div>
              <span className="border-forest/25 bg-champagne text-forest border px-3 py-1.5 text-[11px] font-semibold tracking-[0.14em] uppercase">
                {result.orderStatus.replace(/_/g, ' ')}
              </span>
            </div>

            {result.trackingUrl ? (
              <a
                href={result.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-bronze inline-flex min-h-11 items-center gap-2 text-xs font-semibold underline underline-offset-4"
              >
                <Truck className="size-4" aria-hidden />
                Track shipment with carrier
              </a>
            ) : null}

            <div>
              <h3 className="text-bronze text-xs font-semibold tracking-[0.18em] uppercase">
                Items in this order
              </h3>
              <ul className="divide-forest/15 mt-2 divide-y text-sm">
                {result.items.map((item, idx) => (
                  <li key={`${item.productName}-${idx}`} className="py-2">
                    {item.productName} — {item.sizeLabel} × {item.qty}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="text-bronze text-xs font-semibold tracking-[0.18em] uppercase">
                Timeline
              </h3>
              <ol className="mt-3 space-y-3">
                {result.timeline.map((ev, idx) => (
                  <li
                    key={`${ev.createdAt}-${idx}`}
                    className="border-gold/50 border-l-2 pl-4 text-xs"
                  >
                    <p className="text-forest font-semibold">{ev.status.replace(/_/g, ' ')}</p>
                    {ev.note ? <p className="text-ink/85 mt-0.5">{ev.note}</p> : null}
                    <p className="text-sage mt-0.5">
                      {new Date(ev.createdAt).toLocaleString('en-IN')}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          <MobileOtpPanel
            purpose="ORDER_TRACKING"
            phone={phone}
            onPhoneChange={setPhone}
            title="Verify mobile OTP for full receipt & actions"
            description="Totals, delivery address, pickup code reissue, and cancellation requests stay hidden until you verify ownership via SMS OTP."
            onVerified={(otpRes) => void handleOtpUnlock(otpRes)}
          />
        </div>
      ) : null}
    </div>
  )
}
