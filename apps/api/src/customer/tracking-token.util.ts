import { createHmac, timingSafeEqual } from 'node:crypto'
import { isProductionRuntime, TRACK_RATE_LIMITS } from '@pressedoils/shared'
import { env } from '../env'

const DEV_TRACKING_SECRET = 'dev-only-tracking-token-secret-not-for-prod-1234'

function resolveTrackingSecret(): string {
  const isProd = isProductionRuntime({
    APP_ENV: env.APP_ENV,
    IS_PRODUCTION_DB: env.IS_PRODUCTION_DB,
  })
  if (isProd) {
    if (!env.TRACKING_TOKEN_HMAC_SECRET) {
      throw new Error('TRACKING_TOKEN_HMAC_SECRET is required in production')
    }
    return env.TRACKING_TOKEN_HMAC_SECRET
  }
  return (
    env.TRACKING_TOKEN_HMAC_SECRET ??
    env.OTP_HMAC_SECRET ??
    env.PICKUP_CODE_HMAC_SECRET ??
    DEV_TRACKING_SECRET
  )
}

export function computeTrackingPhoneTag(phone: string, secret = resolveTrackingSecret()): string {
  return createHmac('sha256', secret).update(`trk-ph:${phone.trim()}`).digest('hex').slice(0, 16)
}

/**
 * Generates an expiring signed tracking token bound to (orderNumber, phoneHashPrefix)
 * containing zero raw PII.
 */
export function signTrackingLinkToken(input: {
  orderNumber: string
  phone: string
  ttlSeconds?: number
  nowMs?: number
}): string {
  const secret = resolveTrackingSecret()
  const nowSec = Math.floor((input.nowMs ?? Date.now()) / 1000)
  const exp = nowSec + (input.ttlSeconds ?? TRACK_RATE_LIMITS.TRACKING_TOKEN_TTL_DAYS * 86_400)
  const ph = computeTrackingPhoneTag(input.phone, secret)
  const payloadB64 = Buffer.from(
    JSON.stringify({ o: input.orderNumber, ph, exp }),
    'utf8',
  ).toString('base64url')
  const sig = createHmac('sha256', secret).update(payloadB64).digest('base64url')
  return `${payloadB64}.${sig}`
}

export function verifyTrackingLinkToken(
  token: string,
  nowMs = Date.now(),
): { orderNumber: string; phoneTag: string } | null {
  const parts = token.trim().split('.')
  if (parts.length !== 2) return null
  const [payloadB64, sig] = parts
  if (!payloadB64 || !sig) return null

  const secret = resolveTrackingSecret()
  const expectedSig = createHmac('sha256', secret).update(payloadB64).digest('base64url')
  const a = Buffer.from(expectedSig, 'utf8')
  const b = Buffer.from(sig, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      o?: unknown
      ph?: unknown
      exp?: unknown
    }
    if (
      typeof parsed.o !== 'string' ||
      typeof parsed.ph !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null
    }
    if (parsed.exp <= Math.floor(nowMs / 1000)) {
      return null
    }
    return { orderNumber: parsed.o, phoneTag: parsed.ph }
  } catch {
    return null
  }
}

export function buildSignedTrackingUrl(orderNumber: string, phone: string): string {
  const baseUrl = (env.STOREFRONT_URL ?? 'http://localhost:3000').replace(/\/+$/, '')
  const token = signTrackingLinkToken({ orderNumber, phone })
  return `${baseUrl}/track?token=${encodeURIComponent(token)}`
}
