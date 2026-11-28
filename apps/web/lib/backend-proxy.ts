import { NextResponse } from 'next/server'
import { getServerApiBaseUrl } from './env'

function buildForwardHeaders(req: Request): Headers {
  const headers = new Headers()
  const forwardKeys = [
    'content-type',
    'accept',
    'cookie',
    'origin',
    'referer',
    'x-cart-session',
    'idempotency-key',
    'user-agent',
  ]

  for (const key of forwardKeys) {
    const val = req.headers.get(key)
    if (val) {
      headers.set(key, val)
    }
  }

  const forwardedFor = req.headers.get('x-forwarded-for') ?? req.headers.get('x-real-ip')
  if (forwardedFor) {
    headers.set('x-forwarded-for', forwardedFor)
  }

  // Ensure Origin is present for CSRF validation when same-origin client omits Origin
  if (!headers.get('origin')) {
    try {
      headers.set('origin', new URL(req.url).origin)
    } catch {
      // Ignore invalid request URL
    }
  }

  return headers
}

export async function proxyToBackend(
  req: Request,
  upstreamRelativePath: string,
): Promise<NextResponse> {
  const cleanPath = upstreamRelativePath.replace(/^\/+/, '')
  const incomingUrl = new URL(req.url)
  const upstreamUrl = `${getServerApiBaseUrl()}/${cleanPath}${incomingUrl.search}`
  const method = req.method.toUpperCase()

  const init: RequestInit = {
    method,
    headers: buildForwardHeaders(req),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  }

  if (method !== 'GET' && method !== 'HEAD') {
    const rawBody = await req.text()
    if (rawBody.length > 0) {
      init.body = rawBody
    }
  }

  try {
    const upstreamRes = await fetch(upstreamUrl, init)
    const bodyText = await upstreamRes.text()

    const outHeaders = new Headers()
    outHeaders.set('Cache-Control', 'no-store')
    const contentType = upstreamRes.headers.get('content-type')
    if (contentType) outHeaders.set('Content-Type', contentType)
    const cartSess = upstreamRes.headers.get('x-cart-session')
    if (cartSess) outHeaders.set('X-Cart-Session', cartSess)
    const disposition = upstreamRes.headers.get('content-disposition')
    if (disposition) outHeaders.set('Content-Disposition', disposition)

    const setCookies =
      typeof upstreamRes.headers.getSetCookie === 'function'
        ? upstreamRes.headers.getSetCookie()
        : []
    for (const cookieVal of setCookies) {
      outHeaders.append('Set-Cookie', cookieVal)
    }

    return new NextResponse(bodyText, {
      status: upstreamRes.status,
      headers: outHeaders,
    })
  } catch {
    return NextResponse.json(
      {
        statusCode: 502,
        error: 'Bad Gateway',
        message: 'Unable to reach storefront API service',
      },
      { status: 502 },
    )
  }
}
