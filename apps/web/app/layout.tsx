import { Analytics } from '@vercel/analytics/next'
import type { Metadata, Viewport } from 'next'
import { Cormorant_Garamond, Inter } from 'next/font/google'
import { SampleDataBanner } from '@/components/oil/sample-data-banner'
import { getAllowedReportDomains, getStorefrontShowSampleBanner } from '@/lib/env'
import './globals.css'

const serif = Cormorant_Garamond({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600'],
  style: ['normal', 'italic'],
  variable: '--font-cormorant',
  display: 'swap',
})

const sans = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
})

export const metadata: Metadata = {
  title: 'Cold-pressed oils. Whole seeds, slow press, nothing else.',
  description:
    'Whole seeds, pressed slowly, never bleached or deodorised. Small batches of groundnut, sesame and coconut oil, with the pressing date on every bottle.',
  generator: 'v0.app',
}

export const viewport: Viewport = {
  themeColor: '#FCF9F3',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const showSampleBanner = getStorefrontShowSampleBanner()
  const cdnHosts = getAllowedReportDomains().slice(0, 2)

  return (
    <html lang="en" className={`${serif.variable} ${sans.variable}`}>
      <head>
        {cdnHosts.map((host) => (
          <link key={`pre-${host}`} rel="preconnect" href={`https://${host}`} crossOrigin="" />
        ))}
      </head>
      <body className="antialiased">
        <SampleDataBanner show={showSampleBanner} />
        {children}
        {process.env.NODE_ENV === 'production' && <Analytics />}
      </body>
    </html>
  )
}
