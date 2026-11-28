import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ADMIN_SESSION_CONSTANTS } from '@pressedoils/shared'
import Redis from 'ioredis'
import sharp from 'sharp'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminAuthService } from '../src/admin/admin-auth.service'
import { computeHotpForStep } from '../src/admin/admin-crypto.util'
import { AdminUploadsService } from '../src/admin/admin-uploads.service'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app-setup'
import { env, validateEnv } from '../src/env'
import { PrismaService } from '../src/prisma/prisma.service'
import { ProductCacheService } from '../src/products/products.cache'
import { type OpsAlertJobPayload, QueueService } from '../src/queue/queue.service'

const apiRoot = resolve(__dirname, '..')
const ADMIN_ORIGIN = 'http://localhost:3001'

function extractAdminCookiePair(setCookieHeader: string[] | string | undefined): {
  pair: string
  rawHeader: string
} {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  const match = list.find((item) => item.startsWith(`${ADMIN_SESSION_CONSTANTS.COOKIE_NAME}=`))
  if (!match) {
    throw new Error(`Missing ${ADMIN_SESSION_CONSTANTS.COOKIE_NAME} Set-Cookie header`)
  }
  return {
    pair: match.split(';')[0]!,
    rawHeader: match,
  }
}

function toPath(urlOrPath: string): string {
  return urlOrPath.startsWith('http://') || urlOrPath.startsWith('https://')
    ? new URL(urlOrPath).pathname
    : urlOrPath
}

async function safeTotpStep(): Promise<number> {
  const mod = Date.now() % 30_000
  if (mod > 27_000) {
    await new Promise((r) => setTimeout(r, 3_300))
  }
  return Math.floor(Date.now() / 30_000)
}

async function createExifJpegBuffer(): Promise<Buffer> {
  return sharp({
    create: {
      width: 1800,
      height: 1800,
      channels: 3,
      background: { r: 212, g: 168, b: 83 },
    },
  })
    .withExif({
      IFD0: {
        Copyright: 'GPS-EXIF-SECRET-2026',
        Artist: 'Phase9 Camera',
      },
    })
    .jpeg({ quality: 90 })
    .toBuffer()
}

describe('Phase 9 Admin 2FA, RBAC, Quarantined Uploads, Inventory & Audit Logs (integration)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let adminAuthService: AdminAuthService
  let adminUploadsService: AdminUploadsService
  let queueService: QueueService
  let cacheService: ProductCacheService
  let enqueuedAlerts: OpsAlertJobPayload[] = []

  const runTag = Date.now().toString(36)
  const ownerEmail = `owner-p9-${runTag}@pressedoils.test`
  const staffEmail = `staff-p9-${runTag}@pressedoils.test`

  async function cleanOrdersAndTempState() {
    await prisma.checkoutIdempotencyKey.deleteMany()
    await prisma.webhookEvent.deleteMany()
    await prisma.notificationLog.deleteMany()
    await prisma.emailSuppression.deleteMany()
    await prisma.phoneSuppression.deleteMany()
    await prisma.otpChallenge.deleteMany()
    await prisma.phoneVerificationToken.deleteMany()
    await prisma.customerSession.deleteMany()
    await prisma.refund.deleteMany()
    await prisma.orderEvent.deleteMany()
    await prisma.reservation.deleteMany()
    await prisma.stockMovement.deleteMany({ where: { order_id: { not: null } } })
    await prisma.payment.deleteMany()
    await prisma.orderItem.deleteMany()
    await prisma.order.deleteMany()
    await prisma.address.deleteMany()
    await prisma.customer.deleteMany()
    await prisma.uploadAsset.deleteMany({
      where: { product_images: { none: {} }, batches: { none: {} } },
    })

    // Flush Redis throttle/lock keys so rate limits stay clean across tests
    const redis = new Redis(process.env.REDIS_URL || 'redis://localhost:6379')
    try {
      await redis.flushdb()
    } finally {
      redis.disconnect()
    }
    enqueuedAlerts = []
  }

  beforeAll(async () => {
    const validatedEnv = validateEnv()
    execFileSync('pnpm', ['exec', 'tsx', 'prisma/seed.dev.ts'], {
      cwd: apiRoot,
      env: { ...process.env, NODE_ENV: 'development', APP_ENV: 'development' },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    })

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleRef.createNestApplication()
    configureApp(app, validatedEnv)
    await app.init()

    prisma = moduleRef.get(PrismaService)
    adminAuthService = moduleRef.get(AdminAuthService)
    adminUploadsService = moduleRef.get(AdminUploadsService)
    queueService = moduleRef.get(QueueService)
    cacheService = moduleRef.get(ProductCacheService)

    vi.spyOn(queueService, 'enqueueOpsAlert').mockImplementation(async (payload) => {
      enqueuedAlerts.push(payload)
    })
    vi.spyOn(queueService, 'enqueueCustomerNotification').mockResolvedValue(undefined)

    await cacheService.invalidateProductCache()

    await cleanOrdersAndTempState()
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    env.ADMIN_IP_ALLOWLIST = []
    if (prisma) {
      await cleanOrdersAndTempState()
      // Remove test products created during Phase 9 test without leaving stale slugs
      await prisma.productImage.deleteMany({
        where: { product: { slug: { startsWith: `p9-cold-oil-${runTag}` } } },
      })
      await prisma.batch.deleteMany({
        where: { product: { slug: { startsWith: `p9-cold-oil-${runTag}` } } },
      })
      await prisma.stockMovement.deleteMany({
        where: { variant: { product: { slug: { startsWith: `p9-cold-oil-${runTag}` } } } },
      })
      await prisma.variant.deleteMany({
        where: { product: { slug: { startsWith: `p9-cold-oil-${runTag}` } } },
      })
      await prisma.product.deleteMany({
        where: { slug: { startsWith: `p9-cold-oil-${runTag}` } },
      })
      await prisma.adminSession.deleteMany({
        where: { admin: { email: { endsWith: '@pressedoils.test' } } },
      })
      await prisma.adminInvite.deleteMany({
        where: { admin: { email: { endsWith: '@pressedoils.test' } } },
      })
      await prisma.adminBackupCode.deleteMany({
        where: { admin: { email: { endsWith: '@pressedoils.test' } } },
      })
    }
    await rm(resolve(apiRoot, '.local-uploads'), { recursive: true, force: true })
    if (app) {
      await app.close()
    }
  })

  beforeEach(() => {
    enqueuedAlerts = []
    env.ADMIN_IP_ALLOWLIST = []
  })

  async function createAndOnboardAdmin(email: string, role: 'OWNER' | 'STAFF') {
    const admin = await prisma.admin.create({
      data: {
        email,
        role,
        must_set_password: true,
        is_active: true,
      },
    })
    const invite = await adminAuthService.createInviteTokenForAdmin({
      adminId: admin.id,
      role,
    })

    // 1. Setup verify returns identical 404 for unknown/short/bad tokens + Referrer-Policy: no-referrer
    const badVerify = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/verify')
      .send({ token: 'invalid-nonexistent-token-123456' })
      .expect(404)
    expect(badVerify.headers['referrer-policy']).toBe('no-referrer')

    const goodVerify = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/verify')
      .send({ token: invite.rawToken })
      .expect(200)
    expect(goodVerify.headers['referrer-policy']).toBe('no-referrer')
    expect(goodVerify.body.email).toBe(email)

    // 2. Weak password rejected
    const password = `StoneMill#${runTag}99!`
    await request(app.getHttpServer())
      .post('/api/admin/auth/setup/begin')
      .send({ token: invite.rawToken, password: 'password1234' })
      .expect(400)

    const beginRes = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/begin')
      .send({ token: invite.rawToken, password })
      .expect(200)
    const secretBase32 = beginRes.body.secretBase32 as string
    expect(beginRes.body.otpauthUri).toContain('otpauth://totp/')

    // Cannot log in before TOTP setup completion
    const step = await safeTotpStep()
    await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({
        email,
        password,
        totpOrBackupCode: computeHotpForStep(secretBase32, step),
      })
      .expect(401)

    // 3. Complete TOTP setup using step - 1 so current step & step + 1 remain fresh
    const completeRes = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/complete')
      .send({
        token: invite.rawToken,
        password,
        totpCode: computeHotpForStep(secretBase32, step - 1),
      })
      .expect(200)
    expect(completeRes.body.setupComplete).toBe(true)
    const backupCodes = completeRes.body.recoveryCodes as string[]
    expect(backupCodes).toHaveLength(10)

    // Used setup token must now return the same plain 404
    await request(app.getHttpServer())
      .post('/api/admin/auth/setup/verify')
      .send({ token: invite.rawToken })
      .expect(404)

    return { adminId: admin.id, email, password, secretBase32, backupCodes, initialStep: step }
  }

  it('enforces onboarding security, TOTP replay guard, lockout alert, SameSite=Strict cookie, CSRF, IP allowlist, step-up & RBAC', async () => {
    const owner = await createAndOnboardAdmin(ownerEmail, 'OWNER')

    // Uniform 401 across bad password, unknown email, and bad TOTP
    const wrongPass = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({
        email: owner.email,
        password: 'wrong-password-123456',
        totpOrBackupCode: '000000',
      })
      .expect(401)
    const unknownEmail = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .send({
        email: 'nobody-here@pressedoils.test',
        password: owner.password,
        totpOrBackupCode: '000000',
      })
      .expect(401)
    expect(wrongPass.body.message).toBe(unknownEmail.body.message)

    // Valid TOTP login (using initialStep)
    const totpForLogin = computeHotpForStep(owner.secretBase32, owner.initialStep)
    const loginRes = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Owner-Browser/1.0')
      .send({
        email: owner.email,
        password: owner.password,
        totpOrBackupCode: totpForLogin,
      })
      .expect(200)

    expect(loginRes.body.role).toBe('OWNER')
    expect(loginRes.headers['x-robots-tag']).toContain('noindex')
    const { pair: ownerCookie, rawHeader } = extractAdminCookiePair(loginRes.headers['set-cookie'])
    expect(rawHeader).toContain('HttpOnly')
    expect(rawHeader).toContain('SameSite=Strict')
    expect(rawHeader).toContain('Path=/')
    expect(rawHeader).not.toContain('Domain=')

    // Replaying exact same TOTP code on another login attempt fails (replay guard!)
    await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Owner-Browser/1.0')
      .send({
        email: owner.email,
        password: owner.password,
        totpOrBackupCode: totpForLogin,
      })
      .expect(401)

    // Login from new User-Agent with single-use backup code succeeds & fires admin-new-device alert
    const newDeviceLogin = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Second-Laptop/2.0')
      .send({
        email: owner.email,
        password: owner.password,
        totpOrBackupCode: owner.backupCodes[0]!,
      })
      .expect(200)
    expect(newDeviceLogin.body.email).toBe(owner.email)
    expect(enqueuedAlerts.some((a) => a.alertKey.startsWith('admin-new-device'))).toBe(true)

    // Backup code cannot be reused
    await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Owner-Browser/1.0')
      .send({
        email: owner.email,
        password: owner.password,
        totpOrBackupCode: owner.backupCodes[0]!,
      })
      .expect(401)

    // CSRF protection blocks cookie mutations from foreign Origin
    await request(app.getHttpServer())
      .post('/api/admin/admins/invite')
      .set('Cookie', ownerCookie)
      .set('Origin', 'https://evil-attacker.example')
      .send({ email: staffEmail })
      .expect(403)

    // IP allowlist blocks non-matching client IP across all admin routes
    env.ADMIN_IP_ALLOWLIST = ['10.254.0.0/16']
    await request(app.getHttpServer())
      .get('/api/admin/auth/me')
      .set('Cookie', ownerCookie)
      .expect(403)
    env.ADMIN_IP_ALLOWLIST = []

    // Expire step-up window to verify sensitive OWNER route enforces fresh 2FA step-up
    await prisma.adminSession.updateMany({
      where: { admin_id: owner.adminId },
      data: { step_up_verified_at: new Date(Date.now() - 20 * 60_000) },
    })

    // Sensitive OWNER route (admins/invite) requires fresh step-up verification first
    const stepUpMissing = await request(app.getHttpServer())
      .post('/api/admin/admins/invite')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ email: staffEmail })
      .expect(403)
    expect(stepUpMissing.body.code).toBe('STEP_UP_REQUIRED')

    // Perform step-up using initialStep + 1
    await request(app.getHttpServer())
      .post('/api/admin/auth/step-up')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        totpOrBackupCode: computeHotpForStep(owner.secretBase32, owner.initialStep + 1),
      })
      .expect(200)

    // Now OWNER can invite STAFF via Admin API
    const inviteRes = await request(app.getHttpServer())
      .post('/api/admin/admins/invite')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ email: staffEmail })
      .expect(201)
    const staffToken = inviteRes.body.setupToken as string
    expect(staffToken.length).toBeGreaterThan(20)

    // Complete STAFF onboarding via HTTP endpoints
    const staffPass = `WorkerPress#${runTag}77!`
    const staffBegin = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/begin')
      .send({ token: staffToken, password: staffPass })
      .expect(200)
    const staffStep = await safeTotpStep()
    const staffComplete = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/complete')
      .send({
        token: staffToken,
        password: staffPass,
        totpCode: computeHotpForStep(staffBegin.body.secretBase32 as string, staffStep - 1),
      })
      .expect(200)
    const staffBackupCodes = staffComplete.body.recoveryCodes as string[]

    // Test 5-attempt lockout + alert on STAFF
    enqueuedAlerts = []
    for (let i = 0; i < 5; i += 1) {
      await request(app.getHttpServer())
        .post('/api/admin/auth/login')
        .send({ email: staffEmail, password: 'bad-password', totpOrBackupCode: '123456' })
        .expect(401)
    }
    expect(enqueuedAlerts.some((a) => a.alertKey.startsWith('admin-login-lockout'))).toBe(true)

    // Clear lockout cleanly in DB so STAFF can proceed with RBAC checks
    await prisma.admin.update({
      where: { email: staffEmail },
      data: { failed_login_attempts: 0, locked_until: null },
    })

    const staffLoginRes = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Staff-Browser/1.0')
      .send({
        email: staffEmail,
        password: staffPass,
        totpOrBackupCode: staffBackupCodes[0]!,
      })
      .expect(200)
    const { pair: staffCookie } = extractAdminCookiePair(staffLoginRes.headers['set-cookie'])

    // Verify STAFF RBAC denials
    await request(app.getHttpServer())
      .get('/api/admin/coupons')
      .set('Cookie', staffCookie)
      .expect(403)
    await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Cookie', staffCookie)
      .expect(403)
    await request(app.getHttpServer())
      .get('/api/admin/customers/export')
      .set('Cookie', staffCookie)
      .expect(403)
    await request(app.getHttpServer())
      .post('/api/admin/admins/invite')
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ email: `denied-${runTag}@pressedoils.test` })
      .expect(403)

    // STAFF overview hides revenue metrics
    const staffOverview = await request(app.getHttpServer())
      .get('/api/admin/overview')
      .set('Cookie', staffCookie)
      .expect(200)
    expect(staffOverview.body.revenueSummary).toBeNull()

    // Create a COD order to test STAFF order masking, confirm, request-cancel & OWNER step-up cancel
    const seededVariant = await prisma.variant.findFirstOrThrow({
      where: { is_active: true },
      include: { product: { include: { batches: true } } },
    })
    const seededBatch = seededVariant.product.batches[0]!
    const customer = await prisma.customer.create({
      data: { name: 'Riya Sharma', phone: '+919876543210', email: 'riya@example.com' },
    })
    const createdOrder = await prisma.order.create({
      data: {
        order_number: `ORD-P9-${runTag.toUpperCase()}`,
        customer_id: customer.id,
        address_snapshot: {
          name: 'Riya Sharma',
          phone: '+919876543210',
          line1: '22 Anna Salai',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600001',
        },
        subtotal_paise: seededVariant.price_paise,
        shipping_paise: 0,
        total_paise: seededVariant.price_paise,
        payment_method: 'COD',
        payment_status: 'PENDING',
        order_status: 'COD_PENDING',
        fulfilment_method: 'DELIVERY',
        items: {
          create: {
            variant_id: seededVariant.id,
            batch_id: seededBatch.id,
            product_name_snapshot: seededVariant.product.name,
            size_snapshot: seededVariant.size_label,
            qty: 1,
            unit_price_paise: seededVariant.price_paise,
          },
        },
      },
    })
    await prisma.variant.update({
      where: { id: seededVariant.id },
      data: { stock: { decrement: 1 } },
    })

    // STAFF sees masked phone and hidden totalPaise on order list & detail
    const staffOrders = await request(app.getHttpServer())
      .get('/api/admin/orders')
      .set('Cookie', staffCookie)
      .expect(200)
    const listedOrder = (staffOrders.body.items as Array<Record<string, unknown>>).find(
      (o) => o.id === createdOrder.id,
    )
    expect(listedOrder).toBeDefined()
    expect(String(listedOrder!.maskedPhone)).toContain('*')
    expect(listedOrder!.totalPaise).toBeNull()

    // STAFF cannot cancel directly (403), must confirm or request-cancel
    await request(app.getHttpServer())
      .post(`/api/admin/orders/${createdOrder.id}/cancel`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ reason: 'Customer asked on call' })
      .expect(403)

    enqueuedAlerts = []
    await request(app.getHttpServer())
      .post(`/api/admin/orders/${createdOrder.id}/request-cancel`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ reason: 'Customer requested cancellation via support call' })
      .expect(200)
    expect(enqueuedAlerts.some((a) => a.alertKey.startsWith('staff-cancel-request'))).toBe(true)

    // OWNER cancels order cleanly using step-up session (restores stock)
    await request(app.getHttpServer())
      .post(`/api/admin/orders/${createdOrder.id}/cancel`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ reason: 'Owner approved cancellation request' })
      .expect(200)

    // OWNER resets staff 2FA and lists/revokes sessions (already within step-up window)
    await request(app.getHttpServer())
      .post(`/api/admin/admins/${staffLoginRes.body.id}/reset-2fa`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(200)

    // Staff session was revoked by reset-2fa
    await request(app.getHttpServer())
      .get('/api/admin/auth/me')
      .set('Cookie', staffCookie)
      .expect(401)

    // OWNER sees full order totals & audit logs
    const ownerOrders = await request(app.getHttpServer())
      .get('/api/admin/orders')
      .set('Cookie', ownerCookie)
      .expect(200)
    const ownerOrder = (ownerOrders.body.items as Array<Record<string, unknown>>).find(
      (o) => o.id === createdOrder.id,
    )
    expect(typeof ownerOrder!.totalPaise).toBe('number')

    const auditRes = await request(app.getHttpServer())
      .get('/api/admin/audit-logs')
      .set('Cookie', ownerCookie)
      .expect(200)
    expect((auditRes.body.items as unknown[]).length).toBeGreaterThan(0)
  })

  it('quarantines malicious uploads, strips EXIF/GPS & resizes WebP images, serves sandboxed PDFs, replaces placeholder workflow, enforces FOR UPDATE stock & cleans orphans', async () => {
    const ownerEmail2 = `owner2-p9-${runTag}@pressedoils.test`
    const staffEmail2 = `staff2-p9-${runTag}@pressedoils.test`
    const owner = await createAndOnboardAdmin(ownerEmail2, 'OWNER')
    const staff = await createAndOnboardAdmin(staffEmail2, 'STAFF')

    const ownerLogin = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Media-Owner/1.0')
      .send({
        email: owner.email,
        password: owner.password,
        totpOrBackupCode: computeHotpForStep(owner.secretBase32, owner.initialStep),
      })
      .expect(200)
    const { pair: ownerCookie } = extractAdminCookiePair(ownerLogin.headers['set-cookie'])

    const staffLogin = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('User-Agent', 'Phase9-Media-Staff/1.0')
      .send({
        email: staff.email,
        password: staff.password,
        totpOrBackupCode: computeHotpForStep(staff.secretBase32, staff.initialStep),
      })
      .expect(200)
    const { pair: staffCookie } = extractAdminCookiePair(staffLogin.headers['set-cookie'])

    // 1. Disguised HTML payload purporting to be JPEG must be REJECTED at finalise
    const fakePresign = await request(app.getHttpServer())
      .post('/api/admin/uploads/presign')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        kind: 'IMAGE',
        filename: 'xss-fake.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 64,
        altText: 'Fake disguised file',
      })
      .expect(200)

    await request(app.getHttpServer())
      .put(toPath(fakePresign.body.uploadUrl as string))
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('<html><script>alert(1)</script></html>', 'utf8'))
      .expect(200)

    await request(app.getHttpServer())
      .post(`/api/admin/uploads/${fakePresign.body.assetId}/finalise`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(400)

    const rejectedAsset = await prisma.uploadAsset.findUnique({
      where: { id: fakePresign.body.assetId as string },
    })
    expect(rejectedAsset?.status).toBe('FAILED')

    // 2. Valid EXIF JPEG -> quarantine -> finalise strips EXIF & creates WebP variants
    const exifJpeg = await createExifJpegBuffer()
    const rawMeta = await sharp(exifJpeg).metadata()
    expect(rawMeta.exif).toBeDefined()

    const imgPresign = await request(app.getHttpServer())
      .post('/api/admin/uploads/presign')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        kind: 'IMAGE',
        filename: 'cold-pressed-bottle.jpg',
        contentType: 'image/jpeg',
        sizeBytes: exifJpeg.byteLength,
        altText: 'Cold-pressed oil bottle in terracotta ceramic vessel',
      })
      .expect(200)

    await request(app.getHttpServer())
      .put(toPath(imgPresign.body.uploadUrl as string))
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .set('Content-Type', 'application/octet-stream')
      .send(exifJpeg)
      .expect(200)

    const imgFinal = await request(app.getHttpServer())
      .post(`/api/admin/uploads/${imgPresign.body.assetId}/finalise`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(200)

    expect(imgFinal.body.status).toBe('PROMOTED')
    expect(imgFinal.body.responsiveUrls.w800).toContain('.webp')
    expect(imgFinal.body.responsiveUrls.w1600).toContain('.webp')

    // Fetch promoted public WebP from dev asset controller & prove EXIF is stripped
    const publicImgPath = toPath(imgFinal.body.publicUrl as string)
    const fetchedWebp = await request(app.getHttpServer()).get(publicImgPath).expect(200)
    const promotedMeta = await sharp(Buffer.from(fetchedWebp.body)).metadata()
    expect(promotedMeta.format).toBe('webp')
    expect(promotedMeta.exif).toBeUndefined()

    // 3. Valid PDF -> quarantine -> finalise -> served with nosniff + sandbox CSP
    const pdfBuf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')
    const pdfPresign = await request(app.getHttpServer())
      .post('/api/admin/uploads/presign')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        kind: 'LAB_PDF',
        filename: 'Sesame Lab Report <script>.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdfBuf.byteLength,
      })
      .expect(200)

    await request(app.getHttpServer())
      .put(toPath(pdfPresign.body.uploadUrl as string))
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .set('Content-Type', 'application/octet-stream')
      .send(pdfBuf)
      .expect(200)

    const pdfFinal = await request(app.getHttpServer())
      .post(`/api/admin/uploads/${pdfPresign.body.assetId}/finalise`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(200)
    const pdfPath = toPath(pdfFinal.body.publicUrl as string)
    const fetchedPdf = await request(app.getHttpServer()).get(pdfPath).expect(200)
    expect(fetchedPdf.headers['x-content-type-options']).toBe('nosniff')
    expect(fetchedPdf.headers['content-security-policy']).toBe('sandbox')

    // 4. Unreferenced orphan upload cleanup leaves linked assets alone & removes unreferenced ones
    const orphanPresign = await request(app.getHttpServer())
      .post('/api/admin/uploads/presign')
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        kind: 'LAB_PDF',
        filename: 'unused-orphan.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdfBuf.byteLength,
      })
      .expect(200)

    // 5. Complete Draft -> Image -> Variant -> Batch -> Publish workflow + RBAC guards
    const draftProductRes = await request(app.getHttpServer())
      .post('/api/admin/products')
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        slug: `p9-cold-oil-${runTag}`,
        name: 'Wood Pressed Groundnut Oil',
        description: 'Single-origin Saurashtra peanuts slow-pressed in a vaagai wooden chekku.',
        bestFor: 'Deep frying & tempering',
        originRegion: 'Junagadh, Gujarat',
        hsnCode: '15089091',
        brand: 'PressedOils',
        sortOrder: 99,
      })
      .expect(201)
    const productId = draftProductRes.body.id as string

    // STAFF cannot create variants or publish products
    await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/variants`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        sku: `PO-P9-${runTag.toUpperCase()}-500`,
        sizeLabel: '500 ml',
        pricePaise: 32000,
        mrpPaise: 35000,
        initialStock: 10,
        lowStockThreshold: 3,
      })
      .expect(403)

    await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/publish`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ isActive: true })
      .expect(403)

    // Attach promoted WebP image & create variant as OWNER
    await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/images`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        assetId: imgFinal.body.id,
        url: imgFinal.body.publicUrl,
        alt: 'Cold-pressed oil bottle in terracotta ceramic vessel',
        sortOrder: 0,
      })
      .expect(201)

    const withVariant = await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/variants`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        sku: `PO-P9-${runTag.toUpperCase()}-500`,
        sizeLabel: '500 ml',
        pricePaise: 32000,
        mrpPaise: 35000,
        initialStock: 10,
        lowStockThreshold: 3,
      })
      .expect(201)
    const variantId = withVariant.body.variants[0].id as string

    // Cannot publish product before a current batch + lab report exist (400)
    await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/publish`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ isActive: true })
      .expect(400)

    // Create batch draft (as STAFF), verify STAFF cannot publish batch (403), then OWNER publishes
    const batchDraft = await request(app.getHttpServer())
      .post('/api/admin/batches')
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({
        productId,
        batchNo: `P9-${runTag}-01`,
        pressedOn: '2026-11-20',
        bestBefore: '2027-08-20',
        labTestedOn: '2026-11-22',
        labReportAssetId: pdfFinal.body.id,
        labReportUrl: pdfFinal.body.publicUrl,
        draftNote: 'Draft submitted by mill operator',
      })
      .expect(201)
    const batchId = batchDraft.body.batches[0].id as string

    await request(app.getHttpServer())
      .post(`/api/admin/batches/${batchId}/publish`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ setCurrent: true })
      .expect(403)

    await request(app.getHttpServer())
      .post(`/api/admin/batches/${batchId}/publish`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ setCurrent: true })
      .expect(200)

    // Now product meets all readiness criteria -> OWNER publishes cleanly -> isPlaceholder = false
    const published = await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/publish`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ isActive: true })
      .expect(200)
    expect(published.body.isActive).toBe(true)
    expect(published.body.activationCheck.allowed).toBe(true)

    // 6. FOR UPDATE stock movement guards: cannot reduce below reserved, write-offs flag review
    await prisma.variant.update({ where: { id: variantId }, data: { reserved: 6 } })
    await request(app.getHttpServer())
      .post(`/api/admin/variants/${variantId}/stock`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ delta: -5, reason: 'WRITEOFF', note: 'Would drop stock (5) below reserved (6)' })
      .expect(409)

    enqueuedAlerts = []
    const writeoff = await request(app.getHttpServer())
      .post(`/api/admin/variants/${variantId}/stock`)
      .set('Cookie', staffCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ delta: -2, reason: 'WRITEOFF', note: '2 leaking bottles cracked during packing' })
      .expect(200)
    expect(writeoff.body.needsReview).toBe(true)
    expect(enqueuedAlerts.some((a) => a.alertKey.startsWith('stock-adjust-review'))).toBe(true)

    const reviewList = await request(app.getHttpServer())
      .get('/api/admin/inventory/reviews')
      .set('Cookie', ownerCookie)
      .expect(200)
    const flagged = (reviewList.body as Array<{ id: string }>).find(
      (m) => m.id === writeoff.body.movementId,
    )
    expect(flagged).toBeDefined()

    await request(app.getHttpServer())
      .post(`/api/admin/inventory/reviews/${writeoff.body.movementId}/acknowledge`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .expect(200)

    // 7. Orphan upload cleanup removes unreferenced orphan/rejected assets & keeps linked ones
    const orphanRes = await adminUploadsService.cleanupOrphanedUploads(0)
    expect(orphanRes.deletedCount).toBeGreaterThanOrEqual(2)
    expect(
      await prisma.uploadAsset.findUnique({ where: { id: orphanPresign.body.assetId as string } }),
    ).toBeNull()
    expect(
      await prisma.uploadAsset.findUnique({ where: { id: imgFinal.body.id as string } }),
    ).not.toBeNull()
    expect(
      await prisma.uploadAsset.findUnique({ where: { id: pdfFinal.body.id as string } }),
    ).not.toBeNull()

    // Deactivate test product before afterAll cleanup
    await request(app.getHttpServer())
      .post(`/api/admin/products/${productId}/publish`)
      .set('Cookie', ownerCookie)
      .set('Origin', ADMIN_ORIGIN)
      .send({ isActive: false })
      .expect(200)
  })
})
