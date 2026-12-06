import { NextResponse } from 'next/server'

function resolveApiBaseUrl(): string {
  const configured =
    process.env.API_INTERNAL_URL?.trim() ||
    process.env.NEXT_PUBLIC_API_URL?.trim() ||
    'http://localhost:4000'
  return configured.replace(/\/+$/, '').replace(/\/api$/i, '')
}

async function handleProxy(
  req: Request,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params
  const joined = (path ?? []).join('/').replace(/^\/+/, '')
  if (!joined || joined.includes('..')) {
    return NextResponse.json({ message: 'Invalid admin proxy path' }, { status: 400 })
  }

  const incomingUrl = new URL(req.url)
  const upstreamUrl = `${resolveApiBaseUrl()}/api/admin/${joined}${incomingUrl.search}`
  const method = req.method.toUpperCase()

  const headers = new Headers()
  const forwardKeys = [
    'content-type',
    'accept',
    'cookie',
    'origin',
    'referer',
    'idempotency-key',
    'user-agent',
  ]
  for (const key of forwardKeys) {
    const val = req.headers.get(key)
    if (val) headers.set(key, val)
  }

  const forwardedFor = req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip')
  if (forwardedFor) {
    headers.set('x-forwarded-for', forwardedFor)
  }
  if (!headers.get('origin')) {
    headers.set('origin', incomingUrl.origin)
  }

  const init: RequestInit = {
    method,
    headers,
    cache: 'no-store',
    signal: AbortSignal.timeout(25_000),
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const rawBuf = await req.arrayBuffer()
    if (rawBuf.byteLength > 0) {
      init.body = rawBuf
    }
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, init)
    const responseHeaders = new Headers()
    responseHeaders.set('Cache-Control', 'no-store')
    responseHeaders.set('X-Robots-Tag', 'noindex, nofollow')

    const contentType = upstreamRes.headers.get('content-type')
    if (contentType) responseHeaders.set('Content-Type', contentType)

    const disposition = upstreamRes.headers.get('content-disposition')
    if (disposition) responseHeaders.set('Content-Disposition', disposition)

    const referrerPolicy = upstreamRes.headers.get('referrer-policy')
    if (referrerPolicy) responseHeaders.set('Referrer-Policy', referrerPolicy)

    const getSetCookie = (upstreamRes.headers as unknown as { getSetCookie?: () => string[] })
      .getSetCookie
    if (typeof getSetCookie === 'function') {
      for (const cookieVal of getSetCookie.call(upstreamRes.headers)) {
        responseHeaders.append('Set-Cookie', cookieVal)
      }
    } else {
      const single = upstreamRes.headers.get('set-cookie')
      if (single) responseHeaders.append('Set-Cookie', single)
    }

    const resBody = await upstreamRes.arrayBuffer()
    return new NextResponse(resBody, {
      status: upstreamRes.status,
      headers: responseHeaders,
    })
  } catch {
    return NextResponse.json({ message: 'Admin API is temporarily unavailable.' }, { status: 503 })
  }
}

export async function GET(req: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(req, context)
}
export async function POST(req: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(req, context)
}
export async function PUT(req: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(req, context)
}
export async function PATCH(req: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(req, context)
}
export async function DELETE(req: Request, context: { params: Promise<{ path: string[] }> }) {
  return handleProxy(req, context)
}
