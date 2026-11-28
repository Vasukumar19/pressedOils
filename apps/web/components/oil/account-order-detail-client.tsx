'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import type { OrderDetailResponseDto } from '@pressedoils/shared'
import { ArrowLeft } from 'lucide-react'
import { fetchAccountOrderDetail } from '@/lib/api'
import { OrderReceiptView } from './order-receipt-view'

export function AccountOrderDetailClient({ orderNumber }: { orderNumber: string }) {
  const [order, setOrder] = useState<OrderDetailResponseDto | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const loadOrder = useCallback(async () => {
    setLoading(true)
    setErrorMessage(null)
    try {
      const data = await fetchAccountOrderDetail(orderNumber)
      setOrder(data)
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Please sign in with the mobile number used for this order.',
      )
    } finally {
      setLoading(false)
    }
  }, [orderNumber])

  useEffect(() => {
    void loadOrder()
  }, [loadOrder])

  return (
    <div className="mx-auto max-w-3xl px-5 pt-28 pb-20 md:px-10">
      <Link
        href="/account"
        className="text-sage hover:text-forest inline-flex min-h-11 items-center gap-2 text-xs font-semibold tracking-[0.18em] uppercase transition-colors print:hidden"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Back to account
      </Link>

      {loading ? <p className="mt-6 text-sm">Loading order summary…</p> : null}
      {errorMessage ? (
        <div className="border-error/40 bg-error-bg text-error mt-6 space-y-3 border p-5 text-sm">
          <p>{errorMessage}</p>
          <Link
            href={`/account?next=${encodeURIComponent(`/account/orders/${orderNumber}`)}`}
            className="bg-forest text-ivory inline-flex min-h-11 items-center px-5 text-xs font-semibold tracking-[0.16em] uppercase"
          >
            Sign in with mobile OTP
          </Link>
        </div>
      ) : null}

      {order ? (
        <div className="mt-4">
          <OrderReceiptView order={order} mode="account" onOrderUpdated={() => void loadOrder()} />
        </div>
      ) : null}
    </div>
  )
}
