import { Suspense } from 'react'
import type { Metadata } from 'next'
import { AccountClient } from '@/components/oil/account-client'
import { CartDrawer } from '@/components/oil/cart-drawer'
import { Footer } from '@/components/oil/closing-footer'
import { Navbar } from '@/components/oil/navbar'
import { fetchPublicSettings } from '@/lib/api'
import { CartProvider } from '@/lib/cart'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Your Account',
  description: 'Manage your orders, saved addresses, and DPDP privacy settings.',
  robots: { index: false, follow: false },
}

export default async function AccountPage() {
  const settings = await fetchPublicSettings()

  return (
    <CartProvider initialSettings={settings}>
      <Navbar />
      <CartDrawer />
      <main>
        <Suspense
          fallback={
            <div className="mx-auto max-w-4xl px-5 pt-32 pb-20 text-sm">Loading account…</div>
          }
        >
          <AccountClient />
        </Suspense>
      </main>
      <Footer settings={settings} />
    </CartProvider>
  )
}
