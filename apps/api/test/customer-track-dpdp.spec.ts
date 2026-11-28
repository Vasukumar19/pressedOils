import type { Prisma } from '@prisma/client'
import { CUSTOMER_SESSION_CONSTANTS } from '@pressedoils/shared'
import { describe, expect, it } from 'vitest'
import { isAllowedCsrfOrigin } from '../src/customer/csrf-origin.guard'
import {
  parseSnapshotAddress,
  scrubAddressSnapshotForRetention,
} from '../src/customer/customer-account.service'
import {
  parseCookieValue,
  serializeClearedCustomerSessionCookie,
  serializeCustomerSessionCookie,
} from '../src/customer/customer-session.service'
import {
  computeTrackingPhoneTag,
  signTrackingLinkToken,
  verifyTrackingLinkToken,
} from '../src/customer/tracking-token.util'

describe('Phase 8 Customer Session, CSRF, Tracking Token & DPDP Retention Unit Tests', () => {
  it('formats hardened __Host- session cookie with HttpOnly, Secure, SameSite=Lax, Path=/, and NO Domain attribute', () => {
    const nowMs = Date.UTC(2026, 10, 28, 12, 0, 0)
    const expiresAt = new Date(nowMs + 7 * 86_400_000)
    const header = serializeCustomerSessionCookie('tok+abc/123=', expiresAt, nowMs)

    expect(header).toContain(`${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=`)
    expect(header).toContain('Path=/')
    expect(header).toContain('HttpOnly')
    expect(header).toContain('Secure')
    expect(header).toContain('SameSite=Lax')
    expect(header).toContain(`Max-Age=${7 * 86_400}`)
    expect(header).not.toMatch(/;\s*Domain=/i)

    const cleared = serializeClearedCustomerSessionCookie()
    expect(cleared).toContain(`${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=;`)
    expect(cleared).toContain('Max-Age=0')
    expect(cleared).toContain('HttpOnly')
    expect(cleared).toContain('Secure')
    expect(cleared).not.toMatch(/;\s*Domain=/i)

    const parsed = parseCookieValue(
      `foo=bar; ${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=${encodeURIComponent('tok+abc/123=')}; other=1`,
      CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME,
    )
    expect(parsed).toBe('tok+abc/123=')
  })

  it('enforces CSRF Origin/Referer checks whenever __Host- session cookie is attached', () => {
    const allowedOrigins = ['http://localhost:3000', 'https://pressedoils.example.com']

    // Valid storefront origin with cookie -> allowed
    expect(
      isAllowedCsrfOrigin({
        originHeader: 'https://pressedoils.example.com',
        refererHeader: undefined,
        hasSessionCookie: true,
        allowedOrigins,
      }),
    ).toBe(true)

    // Cross-site forged origin with cookie -> blocked
    expect(
      isAllowedCsrfOrigin({
        originHeader: 'https://evil.example.net',
        refererHeader: undefined,
        hasSessionCookie: true,
        allowedOrigins,
      }),
    ).toBe(false)

    // Missing Origin/Referer when cookie is attached -> blocked
    expect(
      isAllowedCsrfOrigin({
        originHeader: undefined,
        refererHeader: undefined,
        hasSessionCookie: true,
        allowedOrigins,
      }),
    ).toBe(false)

    // Headerless non-cookie server-to-server request -> allowed
    expect(
      isAllowedCsrfOrigin({
        originHeader: undefined,
        refererHeader: undefined,
        hasSessionCookie: false,
        allowedOrigins,
      }),
    ).toBe(true)
  })

  it('signs and verifies expiring tracking link tokens bound to phone hash prefix and rejects tampering or expiry', () => {
    const nowMs = Date.UTC(2026, 10, 28, 12, 0, 0)
    const token = signTrackingLinkToken({
      orderNumber: 'ORD-2026-000401',
      phone: '+919876543210',
      ttlSeconds: 3600,
      nowMs,
    })

    const verified = verifyTrackingLinkToken(token, nowMs + 1000)
    expect(verified).toEqual({
      orderNumber: 'ORD-2026-000401',
      phoneTag: computeTrackingPhoneTag('+919876543210'),
    })

    // Expired token fails
    expect(verifyTrackingLinkToken(token, nowMs + 3601 * 1000)).toBeNull()

    // Tampered payload/signature fails
    const [payload, sig] = token.split('.')
    expect(verifyTrackingLinkToken(`${payload}x.${sig}`, nowMs + 1000)).toBeNull()
    expect(verifyTrackingLinkToken(`${payload}.tampered`, nowMs + 1000)).toBeNull()
  })

  it('scrubs DPDP order address snapshots on retention expiry and hides scrubbed snapshots', () => {
    const originalSnapshot = {
      name: 'Meenakshi Sundaram',
      phone: '+919876543210',
      line1: '18 West Masi Street',
      line2: 'Near Town Hall',
      city: 'Madurai',
      state: 'Tamil Nadu',
      pincode: '625001',
    }

    const parsedBefore = parseSnapshotAddress(originalSnapshot)
    expect(parsedBefore?.name).toBe('Meenakshi Sundaram')
    expect(parsedBefore?.maskedPhone).toBe('+91******3210')

    const scrubbed = scrubAddressSnapshotForRetention(originalSnapshot) as Record<string, unknown>
    expect(scrubbed).toMatchObject({
      dpdpScrubbed: true,
      name: '[REDACTED]',
      phone: '[REDACTED]',
      line1: '[REDACTED]',
      line2: null,
      city: '[REDACTED]',
      state: 'Tamil Nadu',
      pincode: '[REDACTED]',
    })
    expect(typeof scrubbed.scrubbedAt).toBe('string')
    expect(parseSnapshotAddress(scrubbed as Prisma.JsonValue)).toBeNull()
  })
})
