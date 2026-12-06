/** @type {import('next').NextConfig} */
const isProd = process.env.APP_ENV === 'production' || process.env.VERCEL_ENV === 'production'

const nextConfig = {
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    unoptimized: true,
  },
  async headers() {
    if (!isProd) return []
    return [
      {
        source: '/images/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, stale-while-revalidate=86400',
          },
        ],
      },
      {
        source: '/placeholders/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=3600, stale-while-revalidate=86400',
          },
        ],
      },
    ]
  },
  async rewrites() {
    if (!isProd) return { beforeFiles: [], afterFiles: [], fallback: [] }
    return {
      beforeFiles: [
        {
          source: '/placeholders/:path*',
          destination: '/_not-found',
        },
      ],
      afterFiles: [],
      fallback: [],
    }
  },
}

export default nextConfig
