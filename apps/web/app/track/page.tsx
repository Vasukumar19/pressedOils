import { Suspense } from 'react'
import type { Metadata } from 'next'
import { CartDrawer } from '@/components/oil/cart-drawer'
import { Footer } from '@/components/oil/closing-footer'
import { Navbar } from '@/components/oil/navbar'
import { TrackOrderClient } from '@/components/oil/track-order-client'
import { fetchPublicSettings } from '@/lib/api'
import { CartProvider } from '@/lib/cart'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Track Order',
  description: 'Check live cold-pressed oil order status, timeline, and OTP-verified receipts.',
  robots: { index: false, follow: false },
}

export default async function TrackOrderPage() {
  const settings = await fetchPublicSettings()

  return (
    <CartProvider initialSettings={settings}>
      <Navbar />
      <CartDrawer />
      <main>
        <Suspense
          fallback={
            <div className="mx-auto max-w-3xl px-5 pt-32 pb-20 text-sm">Loading tracker…</div>
          }
        >
          <TrackOrderClient />
        </Suspense>
      </main>
      <Footer settings={settings} />
    </CartProvider>
  )
}
