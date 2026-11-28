import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ADMIN_SESSION_CONSTANTS, CUSTOMER_SESSION_CONSTANTS } from '@pressedoils/shared'
import Redis from 'ioredis'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminAuthService } from '../src/admin/admin-auth.service'
import { computeHotpForStep } from '../src/admin/admin-crypto.util'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app-setup'
import { env, validateEnv } from '../src/env'
import { SMS_TRANSPORT } from '../src/notifications/notification.types'
import type { MockSmsTransport } from '../src/notifications/transports/mock-transports'
import { PrismaService } from '../src/prisma/prisma.service'
import { ProductCacheService } from '../src/products/products.cache'
import { type OpsAlertJobPayload, QueueService } from '../src/queue/queue.service'

const apiRoot = resolve(__dirname, '..')
const STOREFRONT_ORIGIN = 'http://localhost:3000'
const ADMIN_ORIGIN = 'http://localhost:3001'

function extractCookiePair(
  setCookieHeader: string[] | string | undefined,
  cookieName: string,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  const match = list.find((item) => item.startsWith(`${cookieName}=`))
  if (!match) throw new Error(`Missing ${cookieName} cookie`)
  return match.split(';')[0]!
}

async function safeTotpStep(): Promise<number> {
  const mod = Date.now() % 30_000
  if (mod > 27_000) {
    await new Promise((r) => setTimeout(r, 3_300))
  }
  return Math.floor(Date.now() / 30_000)
}

describe('Phase 10 Live Batch Lookup & Verified-Buyer Reviews (integration)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let adminAuthService: AdminAuthService
  let queueService: QueueService
  let cacheService: ProductCacheService
  let mockSms: MockSmsTransport
  let enqueuedAlerts: OpsAlertJobPayload[] = []

  let productId: string
  let productSlug: string
  let variantId: string
  let currentBatchId: string
  let currentBatchNo: string
  let supersededBatchNo: string

  async function cleanState() {
    await prisma.review.deleteMany()
    await prisma.productRatingAggregate.deleteMany()
    await prisma.orderEvent.deleteMany()
    await prisma.orderItem.deleteMany()
    await prisma.payment.deleteMany()
    await prisma.refund.deleteMany()
    await prisma.order.deleteMany()
    await prisma.phoneVerificationToken.deleteMany()
    await prisma.otpChallenge.deleteMany()
    await prisma.customerSession.deleteMany()
    await prisma.address.deleteMany()
    await prisma.phoneSuppression.deleteMany()
    await prisma.emailSuppression.deleteMany()
    await prisma.customer.deleteMany()
    await prisma.adminSession.deleteMany()
    await prisma.adminInvite.deleteMany()
    await prisma.admin.deleteMany({ where: { audit_logs: { none: {} } } })
  }

  async function createAdminWithSession(
    email: string,
    role: 'OWNER' | 'STAFF',
    withStepUp = false,
  ) {
    const uniqueEmail = email.replace(
      '@',
      `-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@`,
    )
    const admin = await prisma.admin.create({
      data: { email: uniqueEmail, role, is_active: true },
    })
    const invite = await adminAuthService.createInviteTokenForAdmin({
      adminId: admin.id,
      role,
    })
    const password = 'ColdPress#Mill94'
    const beginRes = await request(app.getHttpServer())
      .post('/api/admin/auth/setup/begin')
      .set('Origin', ADMIN_ORIGIN)
      .send({ token: invite.rawToken, password })
      .expect(200)
    const secretBase32 = beginRes.body.secretBase32 as string

    const step = await safeTotpStep()
    await request(app.getHttpServer())
      .post('/api/admin/auth/setup/complete')
      .set('Origin', ADMIN_ORIGIN)
      .send({
        token: invite.rawToken,
        password,
        totpCode: computeHotpForStep(secretBase32, step - 1),
      })
      .expect(200)

    const loginRes = await request(app.getHttpServer())
      .post('/api/admin/auth/login')
      .set('Origin', ADMIN_ORIGIN)
      .send({
        email: uniqueEmail,
        password,
        totpOrBackupCode: computeHotpForStep(secretBase32, step),
      })
      .expect(200)
    const cookie = extractCookiePair(
      loginRes.headers['set-cookie'],
      ADMIN_SESSION_CONSTANTS.COOKIE_NAME,
    )

    if (withStepUp) {
      await request(app.getHttpServer())
        .post('/api/admin/auth/step-up')
        .set('Origin', ADMIN_ORIGIN)
        .set('Cookie', cookie)
        .send({ totpOrBackupCode: computeHotpForStep(secretBase32, step + 1) })
        .expect(200)
    }
    return cookie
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

    prisma = app.get(PrismaService)
    adminAuthService = app.get(AdminAuthService)
    queueService = app.get(QueueService)
    cacheService = app.get(ProductCacheService)
    mockSms = app.get<MockSmsTransport>(SMS_TRANSPORT)

    vi.spyOn(queueService, 'enqueueOpsAlert').mockImplementation(async (payload) => {
      enqueuedAlerts.push(payload)
    })

    const product = await prisma.product.findFirstOrThrow({
      where: { is_active: true },
      include: {
        variants: { where: { is_active: true }, take: 1 },
        batches: { where: { is_active: true, is_current: true }, take: 1 },
      },
    })
    productId = product.id
    productSlug = product.slug
    variantId = product.variants[0]!.id
    currentBatchId = product.batches[0]!.id
    currentBatchNo = product.batches[0]!.batch_no

    // Create a historical superseded batch for the same product
    supersededBatchNo = `${currentBatchNo}-PREV`
    await prisma.batch.upsert({
      where: { product_id_batch_no: { product_id: productId, batch_no: supersededBatchNo } },
      update: { is_active: true, is_current: false, status: 'SUPERSEDED' },
      create: {
        product_id: productId,
        variant_id: variantId,
        batch_no: supersededBatchNo,
        pressed_on: new Date('2025-01-10T00:00:00Z'),
        best_before: new Date('2025-07-10T00:00:00Z'),
        status: 'SUPERSEDED',
        is_current: false,
        is_active: true,
      },
    })
  }, 60_000)

  beforeEach(async () => {
    enqueuedAlerts = []
    await cleanState()
    const redis = new Redis(env.REDIS_URL ?? 'redis://localhost:6379')
    await redis.flushdb()
    await redis.quit()
    await cacheService.invalidateProductCache(productSlug)
    // Reset batch status to ACTIVE
    await prisma.batch.update({
      where: { id: currentBatchId },
      data: { status: 'ACTIVE', is_current: true, recall_reason: null, recalled_at: null },
    })
  })

  afterAll(async () => {
    if (prisma) {
      await cleanState()
      if (supersededBatchNo) {
        await prisma.batch.deleteMany({ where: { batch_no: supersededBatchNo } })
      }
    }
    if (app) {
      await app.close()
    }
  })

  it('supports public batch lookup for active, superseded, unknown, and recalled batches', async () => {
    const activeRes = await request(app.getHttpServer())
      .get('/api/batches/lookup')
      .query({ batchNo: currentBatchNo })
      .expect(200)
    expect(activeRes.body.status).toBe('ACTIVE')
    expect(activeRes.body.isCurrent).toBe(true)
    expect(activeRes.body.product.slug).toBe(productSlug)
    expect(activeRes.body).not.toHaveProperty('totalBottles')

    const prevRes = await request(app.getHttpServer())
      .get('/api/batches/lookup')
      .query({ batchNo: supersededBatchNo })
      .expect(200)
    expect(prevRes.body.status).toBe('SUPERSEDED')
    expect(prevRes.body.isCurrent).toBe(false)
    expect(prevRes.body.currentBatchNo).toBe(currentBatchNo)
    expect(prevRes.body.pastBestBefore).toBe(true)

    const missingRes = await request(app.getHttpServer())
      .get('/api/batches/lookup')
      .query({ batchNo: 'UNKNOWN-BATCH-999' })
      .expect(404)
    expect(missingRes.body.message).toBe("We couldn't find that batch")

    // Recall batch via OWNER
    const ownerCookie = await createAdminWithSession('owner-recall@pressedoils.test', 'OWNER', true)
    await request(app.getHttpServer())
      .post(`/api/admin/batches/${currentBatchId}/recall`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ownerCookie)
      .send({ reason: 'Precautionary seal inspection recall' })
      .expect(200)

    const recalledRes = await request(app.getHttpServer())
      .get('/api/batches/lookup')
      .query({ batchNo: currentBatchNo })
      .expect(200)
    expect(recalledRes.body.status).toBe('RECALLED')
    expect(recalledRes.body.recallNotice).toContain('Precautionary seal inspection recall')
    expect(enqueuedAlerts.some((a) => a.alertKey.startsWith('batch-recalled-'))).toBe(true)
  })

  it('enforces verified-buyer eligibility, auto-hold, edit window, moderation, and DPDP choices', async () => {
    // Create customer + session directly via CustomerSessionService
    const customerSessionService = (await import('../src/customer/customer-session.service'))
      .CustomerSessionService
    const sessSvc = app.get(customerSessionService)

    const buyer = await prisma.customer.create({
      data: { name: 'Aarav Sharma', phone: '+919876501001' },
    })
    const nonBuyer = await prisma.customer.create({
      data: { name: 'Other User', phone: '+919876501002' },
    })

    const buyerSess = await sessSvc.createSession({ customerId: buyer.id, ip: '127.0.0.1' })
    const nonBuyerSess = await sessSvc.createSession({ customerId: nonBuyer.id, ip: '127.0.0.1' })
    const buyerCookie = `${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=${buyerSess.rawToken}`
    const nonBuyerCookie = `${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=${nonBuyerSess.rawToken}`

    const pendingOrder = await prisma.order.create({
      data: {
        order_number: 'PO-REV-PEND-1',
        customer_id: buyer.id,
        payment_method: 'COD',
        payment_status: 'PENDING',
        order_status: 'CONFIRMED',
        fulfilment_method: 'DELIVERY',
        subtotal_paise: 50000,
        shipping_paise: 0,
        total_paise: 50000,
        address_snapshot: { line1: '10 Residency Rd', city: 'Bengaluru' },
        items: {
          create: {
            variant_id: variantId,
            product_name_snapshot: 'Groundnut Oil',
            size_snapshot: '1L',
            unit_price_paise: 50000,
            qty: 1,
          },
        },
      },
    })

    const deliveredOrder = await prisma.order.create({
      data: {
        order_number: 'PO-REV-DELIV-1',
        customer_id: buyer.id,
        payment_method: 'COD',
        payment_status: 'CAPTURED',
        order_status: 'DELIVERED',
        fulfilment_method: 'DELIVERY',
        subtotal_paise: 50000,
        shipping_paise: 0,
        total_paise: 50000,
        address_snapshot: { line1: '10 Residency Rd', city: 'Bengaluru' },
        items: {
          create: {
            variant_id: variantId,
            product_name_snapshot: 'Groundnut Oil',
            size_snapshot: '1L',
            unit_price_paise: 50000,
            qty: 1,
          },
        },
      },
    })

    // Non-buyer rejected
    await request(app.getHttpServer())
      .post('/api/account/reviews')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', nonBuyerCookie)
      .send({
        orderNumber: deliveredOrder.order_number,
        productId,
        rating: 5,
        body: 'Trying to review someone else order',
      })
      .expect(403)

    // Pre-delivery order rejected
    await request(app.getHttpServer())
      .post('/api/account/reviews')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', buyerCookie)
      .send({
        orderNumber: pendingOrder.order_number,
        productId,
        rating: 5,
        body: 'Order not delivered yet',
      })
      .expect(403)

    // Delivered order publishes immediately
    const createRes = await request(app.getHttpServer())
      .post('/api/account/reviews')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', buyerCookie)
      .send({
        orderNumber: deliveredOrder.order_number,
        productId,
        rating: 5,
        body: 'Wonderful nutty aroma and clean finish for daily cooking.',
        showCity: true,
      })
      .expect(201)
    expect(createRes.body.status).toBe('PUBLISHED')
    expect(createRes.body.authorDisplay).toBe('Aarav S.')
    expect(createRes.body.verifiedCity).toBe('Bengaluru')

    // Duplicate blocked
    await request(app.getHttpServer())
      .post('/api/account/reviews')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', buyerCookie)
      .send({
        orderNumber: deliveredOrder.order_number,
        productId,
        rating: 4,
        body: 'Trying to post a second review for same product.',
      })
      .expect(409)

    // Public reviews & product summary reflect published review
    const pubReviews = await request(app.getHttpServer())
      .get(`/api/products/${productSlug}/reviews`)
      .expect(200)
    expect(pubReviews.body.summary.reviewCount).toBe(1)
    expect(pubReviews.body.summary.averageRating).toBe(5)

    // Edit with link triggers auto-hold
    const editHeld = await request(app.getHttpServer())
      .patch(`/api/account/reviews/${createRes.body.id}`)
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', buyerCookie)
      .send({ body: 'Updated with link https://example.com inside review.' })
      .expect(200)
    expect(editHeld.body.status).toBe('HELD')
    expect(editHeld.body.holdReasons).toContain('LINK_DETECTED')

    // Staff can flag, cannot approve/hide/reply
    const staffCookie = await createAdminWithSession('staff-rev@pressedoils.test', 'STAFF', false)
    await request(app.getHttpServer())
      .post(`/api/admin/reviews/${createRes.body.id}/flag`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', staffCookie)
      .send({ reason: 'Contains external URL' })
      .expect(200)

    await request(app.getHttpServer())
      .post(`/api/admin/reviews/${createRes.body.id}/approve`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', staffCookie)
      .expect(403)

    // Owner approves, replies, then hides
    const ownerCookie = await createAdminWithSession('owner-rev@pressedoils.test', 'OWNER', true)
    await request(app.getHttpServer())
      .post(`/api/admin/reviews/${createRes.body.id}/approve`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ownerCookie)
      .expect(200)

    await request(app.getHttpServer())
      .post(`/api/admin/reviews/${createRes.body.id}/reply`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ownerCookie)
      .send({ reply: 'Thank you for cooking with our cold-pressed oil!' })
      .expect(200)

    const afterReply = await request(app.getHttpServer())
      .get(`/api/products/${productSlug}/reviews`)
      .expect(200)
    expect(afterReply.body.items[0].ownerReply).toContain('Thank you')

    // Hide with reasonCode
    await request(app.getHttpServer())
      .post(`/api/admin/reviews/${createRes.body.id}/hide`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ownerCookie)
      .send({ reasonCode: 'SPAM', note: 'Promotional link confirmed' })
      .expect(200)

    // Hidden review cannot be edited by customer
    await request(app.getHttpServer())
      .patch(`/api/account/reviews/${createRes.body.id}`)
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', buyerCookie)
      .send({ body: 'Trying to edit after hidden' })
      .expect(403)

    // Re-approve and test DPDP ANONYMISE
    await request(app.getHttpServer())
      .post(`/api/admin/reviews/${createRes.body.id}/approve`)
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', ownerCookie)
      .expect(200)

    // DPDP delete with ANONYMISE via real OTP flow
    await prisma.order.update({
      where: { id: pendingOrder.id },
      data: { order_status: 'DELIVERED' },
    })

    mockSms.outbox.length = 0
    const otpSend = await request(app.getHttpServer())
      .post('/api/auth/otp/send')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('X-Cart-Session', 'test-cart-sess')
      .send({ phone: buyer.phone, purpose: 'DPDP_DELETE' })
      .expect(200)
    const cartSess = otpSend.headers['x-cart-session'] as string
    const smsMsg = mockSms.outbox[mockSms.outbox.length - 1]!.textBody
    const otpCode = smsMsg.match(/\b(\d{6})\b/)![1]!

    const otpVerify = await request(app.getHttpServer())
      .post('/api/otp/verify')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('X-Cart-Session', cartSess)
      .send({
        challengeId: otpSend.body.challengeId,
        phone: buyer.phone,
        purpose: 'DPDP_DELETE',
        code: otpCode,
      })
      .expect(200)

    await request(app.getHttpServer())
      .post('/api/account/dpdp/delete')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('Cookie', buyerCookie)
      .set('X-Cart-Session', cartSess)
      .send({ verificationToken: otpVerify.body.verificationToken, reviewAction: 'ANONYMISE' })
      .expect(200)

    const anonReview = await prisma.review.findUniqueOrThrow({
      where: { id: createRes.body.id },
    })
    expect(anonReview.customer_id).toBeNull()
    expect(anonReview.author_display).toBe('Verified Customer')
    expect(anonReview.verified_city).toBeNull()
  })
})
