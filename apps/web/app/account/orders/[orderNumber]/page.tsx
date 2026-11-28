import type { Metadata } from 'next'
import { AccountOrderDetailClient } from '@/components/oil/account-order-detail-client'
import { CartDrawer } from '@/components/oil/cart-drawer'
import { Footer } from '@/components/oil/closing-footer'
import { Navbar } from '@/components/oil/navbar'
import { fetchPublicSettings } from '@/lib/api'
import { CartProvider } from '@/lib/cart'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Order Summary',
  robots: { index: false, follow: false },
}

export default async function AccountOrderDetailPage({
  params,
}: {
  params: Promise<{ orderNumber: string }>
}) {
  const { orderNumber } = await params
  const settings = await fetchPublicSettings()

  return (
    <CartProvider initialSettings={settings}>
      <Navbar />
      <CartDrawer />
      <main>
        <AccountOrderDetailClient orderNumber={orderNumber} />
      </main>
      <Footer settings={settings} />
    </CartProvider>
  )
}
