import { createHmac, randomBytes } from 'node:crypto'
import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { CUSTOMER_SESSION_CONSTANTS, isProductionRuntime } from '@pressedoils/shared'
import type { Request, Response } from 'express'
import { env } from '../env'
import { PrismaService } from '../prisma/prisma.service'

const DEV_SESSION_HMAC_FALLBACK = 'dev-only-customer-session-hmac-not-for-prod-1234'

export interface ActiveCustomerAuth {
  sessionId: string
  customerId: string
  phone: string
  name: string
  email: string | null
  verifiedEmail: string | null
  emailVerified: boolean
  consentGivenAt: string | null
  createdAt: string
  sessionCreatedAt: Date
}

export function parseCookieValue(
  cookieHeader: string | undefined,
  cookieName: string,
): string | null {
  if (!cookieHeader) return null
  const prefix = `${cookieName}=`
  const parts = cookieHeader.split(';')
  for (const part of parts) {
    const trimmed = part.trim()
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length))
      } catch {
        return trimmed.slice(prefix.length)
      }
    }
  }
  return null
}

/**
 * Formats a hardened `__Host-` session cookie:
 *  - HttpOnly (inaccessible to browser JS)
 *  - Secure (required by RFC 6265bis `__Host-` prefix; trusted on HTTPS & localhost)
 *  - SameSite=Lax
 *  - Path=/ and strictly NO Domain attribute
 */
export function serializeCustomerSessionCookie(
  rawToken: string,
  expiresAt: Date,
  nowMs = Date.now(),
): string {
  const maxAgeSeconds = Math.max(0, Math.floor((expiresAt.getTime() - nowMs) / 1000))
  return `${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; Max-Age=${maxAgeSeconds}; Expires=${expiresAt.toUTCString()}; HttpOnly; Secure; SameSite=Lax`
}

export function serializeClearedCustomerSessionCookie(): string {
  return `${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`
}

@Injectable()
export class CustomerSessionService {
  constructor(private readonly prisma: PrismaService) {}

  private getSessionSecret(): string {
    const isProd = isProductionRuntime({
      APP_ENV: env.APP_ENV,
      IS_PRODUCTION_DB: env.IS_PRODUCTION_DB,
    })
    if (isProd) {
      if (!env.CUSTOMER_SESSION_HMAC_SECRET) {
        throw new ServiceUnavailableException('Customer session service is not configured')
      }
      return env.CUSTOMER_SESSION_HMAC_SECRET
    }
    return env.CUSTOMER_SESSION_HMAC_SECRET ?? env.CART_SESSION_SECRET ?? DEV_SESSION_HMAC_FALLBACK
  }

  hashToken(rawToken: string): string {
    return createHmac('sha256', this.getSessionSecret())
      .update(`cust-sess:${rawToken.trim()}`)
      .digest('hex')
  }

  private hashIp(ip: string | undefined): string | null {
    if (!ip) return null
    return createHmac('sha256', this.getSessionSecret())
      .update(`cust-ip:${ip.trim()}`)
      .digest('hex')
      .slice(0, 32)
  }

  computeSlidingExpiry(now: Date, absoluteExpiresAt: Date): Date {
    const slidingMs = now.getTime() + CUSTOMER_SESSION_CONSTANTS.SLIDING_TTL_DAYS * 86_400_000
    return new Date(Math.min(slidingMs, absoluteExpiresAt.getTime()))
  }

  async createSession(input: {
    customerId: string
    ip?: string
    userAgent?: string
  }): Promise<{ rawToken: string; expiresAt: Date; absoluteExpiresAt: Date }> {
    const now = new Date()
    const rawToken = randomBytes(32).toString('base64url')
    const tokenHash = this.hashToken(rawToken)
    const absoluteExpiresAt = new Date(
      now.getTime() + CUSTOMER_SESSION_CONSTANTS.ABSOLUTE_MAX_DAYS * 86_400_000,
    )
    const expiresAt = this.computeSlidingExpiry(now, absoluteExpiresAt)

    await this.prisma.customerSession.create({
      data: {
        customer_id: input.customerId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        absolute_expires_at: absoluteExpiresAt,
        last_seen_at: now,
        ip_hash: this.hashIp(input.ip),
        user_agent: input.userAgent?.slice(0, 200) ?? null,
      },
    })

    return { rawToken, expiresAt, absoluteExpiresAt }
  }

  setSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
    res.append('Set-Cookie', serializeCustomerSessionCookie(rawToken, expiresAt))
  }

  clearSessionCookie(res: Response): void {
    res.append('Set-Cookie', serializeClearedCustomerSessionCookie())
  }

  async resolveFromRequest(req: Request, res?: Response): Promise<ActiveCustomerAuth | null> {
    const rawToken = parseCookieValue(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
      CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME,
    )
    if (!rawToken || rawToken.length < 16) {
      return null
    }

    const tokenHash = this.hashToken(rawToken)
    const session = await this.prisma.customerSession.findUnique({
      where: { token_hash: tokenHash },
      include: {
        customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            verified_email: true,
            email_verified_at: true,
            consent_given_at: true,
            deleted_at: true,
            created_at: true,
          },
        },
      },
    })

    const now = new Date()
    if (
      !session ||
      session.revoked_at !== null ||
      session.customer.deleted_at !== null ||
      session.expires_at <= now ||
      session.absolute_expires_at <= now
    ) {
      return null
    }

    const thresholdMs = CUSTOMER_SESSION_CONSTANTS.SLIDING_REFRESH_THRESHOLD_HOURS * 3_600_000
    if (now.getTime() - session.last_seen_at.getTime() >= thresholdMs) {
      const nextExpiry = this.computeSlidingExpiry(now, session.absolute_expires_at)
      await this.prisma.customerSession
        .update({
          where: { id: session.id },
          data: {
            last_seen_at: now,
            expires_at: nextExpiry,
          },
        })
        .catch(() => undefined)
      if (res) {
        this.setSessionCookie(res, rawToken, nextExpiry)
      }
    }

    return {
      sessionId: session.id,
      customerId: session.customer.id,
      phone: session.customer.phone,
      name: session.customer.name,
      email: session.customer.email,
      verifiedEmail: session.customer.verified_email,
      emailVerified: Boolean(session.customer.email_verified_at && session.customer.verified_email),
      consentGivenAt: session.customer.consent_given_at
        ? session.customer.consent_given_at.toISOString()
        : null,
      createdAt: session.customer.created_at.toISOString(),
      sessionCreatedAt: session.created_at,
    }
  }

  async revokeFromRequest(req: Request): Promise<void> {
    const rawToken = parseCookieValue(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
      CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME,
    )
    if (!rawToken) return
    const tokenHash = this.hashToken(rawToken)
    await this.prisma.customerSession.updateMany({
      where: { token_hash: tokenHash, revoked_at: null },
      data: { revoked_at: new Date() },
    })
  }

  async revokeAllForCustomer(customerId: string): Promise<void> {
    await this.prisma.customerSession.updateMany({
      where: { customer_id: customerId, revoked_at: null },
      data: { revoked_at: new Date() },
    })
  }
}
