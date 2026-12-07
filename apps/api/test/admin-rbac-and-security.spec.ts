import 'reflect-metadata'
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  ADMIN_ROLE,
  type AdminPermission,
  ALL_ADMIN_PERMISSIONS,
  hasAdminPermission,
  requiresStepUpForPermissions,
} from '@pressedoils/shared'
import { AdminAuthController } from '../src/admin/admin-auth.controller'
import { AdminCatalogController } from '../src/admin/admin-catalog.controller'
import { AdminOpsController } from '../src/admin/admin-ops.controller'
import { AdminUploadsController } from '../src/admin/admin-uploads.controller'
import { ADMIN_PERMISSIONS_KEY, ADMIN_PUBLIC_KEY } from '../src/admin/admin-auth.decorator'
import {
  buildOtpAuthUri,
  computeHotpForStep,
  decryptTotpSecret,
  encryptTotpSecret,
  generateBackupRecoveryCodes,
  generateTotpSecretBase32,
  hashAdminPassword,
  hashBackupCode,
  sanitizeAssetFilename,
  verifyAdminPassword,
  verifyTotpCodeWithReplayGuard,
} from '../src/admin/admin-crypto.util'
import { serializeAdminSessionCookie } from '../src/admin/admin-session.service'
import { detectMimeFromMagicBytes } from '../src/admin/admin-uploads.service'
import { ipMatchesCidrList, isValidIpOrCidr } from '../src/common/ip-cidr.util'
import { AdminAlertsController } from '../src/orders/admin-alerts.controller'
import { AdminOrdersController } from '../src/orders/admin-orders.controller'
import { AdminSettingsController } from '../src/settings/admin-settings.controller'

const ALL_ADMIN_CONTROLLERS = [
  AdminAuthController,
  AdminUploadsController,
  AdminCatalogController,
  AdminOpsController,
  AdminOrdersController,
  AdminAlertsController,
  AdminSettingsController,
]

describe('Phase 9 Admin Security, Crypto, Uploads, CIDR & Endpoint RBAC Completeness', () => {
  it('hashes and verifies strong passwords with Argon2id', async () => {
    const hash = await hashAdminPassword('ColdPress#Mill94')
    expect(hash).toContain('$argon2id$')
    expect(await verifyAdminPassword(hash, 'ColdPress#Mill94')).toBe(true)
    expect(await verifyAdminPassword(hash, 'WrongPassword#99')).toBe(false)
  })

  it('encrypts TOTP secrets at rest and prevents TOTP code replay within the same step', () => {
    const secret = generateTotpSecretBase32()
    const enc = encryptTotpSecret(secret)
    expect(enc).not.toContain(secret)
    expect(decryptTotpSecret(enc)).toBe(secret)

    const uri = buildOtpAuthUri({ email: 'owner@pressedoils.test', secretBase32: secret })
    expect(uri).toContain('otpauth://totp/')
    expect(uri).toContain(secret)

    const nowMs = Date.UTC(2026, 10, 28, 12, 0, 10)
    const step = Math.floor(nowMs / 30_000)
    const code = computeHotpForStep(secret, step)

    const first = verifyTotpCodeWithReplayGuard({
      secretBase32: secret,
      code,
      lastUsedStep: null,
      nowMs,
    })
    expect(first).toEqual({ valid: true, matchedStep: step })

    // Replaying exact same code/step must be rejected
    const replay = verifyTotpCodeWithReplayGuard({
      secretBase32: secret,
      code,
      lastUsedStep: step,
      nowMs,
    })
    expect(replay).toEqual({ valid: false, matchedStep: null })
  })

  it('generates unique 10 single-use backup recovery codes and formats SameSite=Strict __Host- cookie', () => {
    const codes = generateBackupRecoveryCodes(10)
    expect(codes).toHaveLength(10)
    expect(new Set(codes).size).toBe(10)
    expect(hashBackupCode(codes[0]!)).toBe(hashBackupCode(codes[0]!.toLowerCase().replace('-', '')))

    const cookie = serializeAdminSessionCookie('tok_abc', new Date(Date.now() + 3600_000))
    expect(cookie).toContain('__Host-pressedoils_admin_session=')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('Secure')
    expect(cookie).toContain('Path=/')
    expect(cookie).not.toMatch(/;\s*Domain=/i)
  })

  it('validates IPv4/IPv6 CIDR allowlists accurately and rejects invalid CIDRs', () => {
    expect(isValidIpOrCidr('203.0.113.0/24')).toBe(true)
    expect(isValidIpOrCidr('2001:db8::/32')).toBe(true)
    expect(isValidIpOrCidr('10.0.0.1/99')).toBe(false)
    expect(isValidIpOrCidr('bad-ip')).toBe(false)

    expect(ipMatchesCidrList('203.0.113.42', ['203.0.113.0/24'])).toBe(true)
    expect(ipMatchesCidrList('::ffff:203.0.113.42', ['203.0.113.0/24'])).toBe(true)
    expect(ipMatchesCidrList('198.51.100.7', ['203.0.113.0/24'])).toBe(false)
  })

  it('verifies real file magic bytes, rejects disguised HTML/SVG, strips EXIF via sharp, and sanitizes filenames', async () => {
    expect(detectMimeFromMagicBytes(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]))).toBe(
      'application/pdf',
    )
    expect(detectMimeFromMagicBytes(Buffer.from('<svg><script>alert(1)</script></svg>'))).toBeNull()
    expect(detectMimeFromMagicBytes(Buffer.from('<!doctype html><script></script>'))).toBeNull()

    expect(sanitizeAssetFilename('../../evil\x00Report (Final)!!.PDF')).toBe(
      'evilreport-final-.pdf',
    )

    // Build real JPEG with EXIF metadata -> verify sharp strips metadata cleanly on re-encode
    const jpegWithExif = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 195, g: 162, b: 101 } },
    })
      .withMetadata({ exif: { IFD0: { ImageDescription: 'GPS-SECRET-LOCATION' } } })
      .jpeg()
      .toBuffer()

    expect(detectMimeFromMagicBytes(jpegWithExif)).toBe('image/jpeg')

    const strippedWebp = await sharp(jpegWithExif).rotate().webp({ quality: 84 }).toBuffer()
    expect(detectMimeFromMagicBytes(strippedWebp)).toBe('image/webp')
    const metaAfter = await sharp(strippedWebp).metadata()
    expect(metaAfter.exif).toBeUndefined()
  })

  it('CI completeness guard: every admin HTTP route declares explicit RBAC permissions (or @PublicAdminRoute) and honors OWNER vs STAFF boundaries', () => {
    const httpMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
    const discoveredRoutes: Array<{
      controller: string
      handler: string
      perms: AdminPermission[] | null
    }> = []

    for (const Ctrl of ALL_ADMIN_CONTROLLERS) {
      const proto = Ctrl.prototype as unknown as Record<string, unknown>
      for (const propName of Object.getOwnPropertyNames(proto)) {
        if (propName === 'constructor') continue
        const handlerFn = proto[propName]
        if (typeof handlerFn !== 'function') continue

        // NestJS stores HTTP method metadata ('method') on controller route handlers
        const reqMethod = Reflect.getMetadata('method', handlerFn) as number | undefined
        if (reqMethod === undefined) continue

        const isPublic = Reflect.getMetadata(ADMIN_PUBLIC_KEY, handlerFn) === true
        const perms = Reflect.getMetadata(ADMIN_PERMISSIONS_KEY, handlerFn) as
          AdminPermission[] | undefined

        if (!isPublic) {
          expect(
            perms && perms.length > 0,
            `Admin endpoint ${Ctrl.name}.${propName} is missing @RequireAdminPermissions(...)`,
          ).toBe(true)
          for (const p of perms!) {
            expect(ALL_ADMIN_PERMISSIONS).toContain(p)
          }
          discoveredRoutes.push({ controller: Ctrl.name, handler: propName, perms: perms! })
        } else {
          discoveredRoutes.push({ controller: Ctrl.name, handler: propName, perms: null })
        }
      }
    }

    expect(httpMethods.size).toBeGreaterThan(0)
    expect(discoveredRoutes.length).toBeGreaterThanOrEqual(35)

    // Verify OWNER-only endpoints reject STAFF under RBAC matrix
    const ownerOnlyPaths = [
      'publishProduct',
      'createVariant',
      'updateVariant',
      'publishBatch',
      'acknowledgeMovement',
      'cancelOrder',
      'refundOrder',
      'createCoupon',
      'updateCoupon',
      'upsertPincode',
      'updateSettings',
      'listAuditLogs',
      'exportCustomers',
      'inviteStaff',
      'resetStaff2fa',
      'removeStaffAdmin',
      'revokeSession',
    ]

    for (const name of ownerOnlyPaths) {
      const route = discoveredRoutes.find((r) => r.handler === name)
      expect(route, `Expected route handler ${name}`).toBeDefined()
      expect(route!.perms).not.toBeNull()
      expect(route!.perms!.every((p) => hasAdminPermission(ADMIN_ROLE.OWNER, p))).toBe(true)
      expect(route!.perms!.every((p) => hasAdminPermission(ADMIN_ROLE.STAFF, p))).toBe(false)
    }

    // Verify step-up triggers ONLY on sensitive OWNER endpoints, never ordinary fulfilment
    const packRoute = discoveredRoutes.find((r) => r.handler === 'packOrder')
    const refundRoute = discoveredRoutes.find((r) => r.handler === 'refundOrder')
    expect(requiresStepUpForPermissions(packRoute!.perms!)).toBe(false)
    expect(requiresStepUpForPermissions(refundRoute!.perms!)).toBe(true)
  })
})
