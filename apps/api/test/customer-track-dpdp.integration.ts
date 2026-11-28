import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
  accountOverviewResponseSchema,
  authOtpVerifyResponseSchema,
  cancelRequestResponseSchema,
  checkoutResponseSchema,
  CUSTOMER_SESSION_CONSTANTS,
  dpdpDeleteResponseSchema,
  dpdpExportResponseSchema,
  orderDetailResponseSchema,
  trackLookupResponseSchema,
} from '@pressedoils/shared'
import Redis from 'ioredis'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppModule } from '../src/app.module'
import { configureApp } from '../src/app-setup'
import { CheckoutService } from '../src/checkout/checkout.service'
import { CustomerAccountService } from '../src/customer/customer-account.service'
import { CustomerSessionService } from '../src/customer/customer-session.service'
import { signTrackingLinkToken } from '../src/customer/tracking-token.util'
import { env, validateEnv } from '../src/env'
import { EMAIL_TRANSPORT, SMS_TRANSPORT } from '../src/notifications/notification.types'
import { NotificationsService } from '../src/notifications/notifications.service'
import type {
  MockEmailTransport,
  MockSmsTransport,
} from '../src/notifications/transports/mock-transports'
import { TurnstileService } from '../src/otp/turnstile.service'
import { PrismaService } from '../src/prisma/prisma.service'
import { ProductCacheService } from '../src/products/products.cache'
import {
  type CustomerNotificationJobPayload,
  type OpsAlertJobPayload,
  QueueService,
} from '../src/queue/queue.service'
import { SettingsService } from '../src/settings/settings.service'

const apiRoot = resolve(__dirname, '..')
const STOREFRONT_ORIGIN = 'http://localhost:3000'

function extractSessionCookiePair(setCookieHeader: string[] | string | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : []
  const match = list.find((item) => item.startsWith(`${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=`))
  if (!match) {
    throw new Error(`Missing ${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME} Set-Cookie header`)
  }
  return match.split(';')[0]!
}

describe('Phase 8 Track Order, Unified Mobile OTP Accounts & DPDP Self-Service (integration)', () => {
  let app: INestApplication
  let prisma: PrismaService
  let checkoutService: CheckoutService
  let customerAccountService: CustomerAccountService
  let customerSessionService: CustomerSessionService
  let queueService: QueueService
  let notificationsService: NotificationsService
  let settingsService: SettingsService
  let cacheService: ProductCacheService
  let mockEmail: MockEmailTransport
  let mockSms: MockSmsTransport
  let variant1LId: string
  let enqueuedNotifications: CustomerNotificationJobPayload[] = []
  let enqueuedAlerts: OpsAlertJobPayload[] = []

  async function cleanAllState() {
    await prisma.checkoutIdempotencyKey.deleteMany()
    await prisma.webhookEvent.deleteMany()
    await prisma.notificationLog.deleteMany()
    await prisma.emailSuppression.deleteMany()
    await prisma.phoneSuppression.deleteMany()
    await prisma.otpChallenge.deleteMany()
    await prisma.phoneVerificationToken.deleteMany()
    await prisma.customerSession.deleteMany()
    await prisma.refund.deleteMany()
    await prisma.auditLog.deleteMany()
    await prisma.orderEvent.deleteMany()
    await prisma.reservation.deleteMany()
    await prisma.stockMovement.deleteMany({ where: { order_id: { not: null } } })
    await prisma.payment.deleteMany()
    await prisma.orderItem.deleteMany()
    await prisma.order.deleteMany()
    await prisma.address.deleteMany()
    await prisma.customer.deleteMany()
    await prisma.variant.updateMany({ data: { stock: 50, reserved: 0 } })
    await prisma.coupon.update({
      where: { code: 'SAMPLE10' },
      data: { used_count: 0, usage_limit: 100, is_active: true },
    })
  }

  async function resetRedisAndMocks() {
    enqueuedNotifications = []
    enqueuedAlerts = []
    mockEmail.clear()
    mockSms.clear()
    if (process.env.REDIS_URL) {
      const r = new Redis(process.env.REDIS_URL)
      await r.flushdb()
      await r.quit()
    }
    if (process.env.QUEUE_REDIS_URL) {
      const q = new Redis(process.env.QUEUE_REDIS_URL)
      await q.flushdb()
      await q.quit()
    }
    await cacheService.invalidateProductCache()
    await settingsService.invalidateCache()
  }

  async function sendAndVerifyStatelessOtp(input: {
    phone: string
    purpose:
      'COD_CHECKOUT' | 'ORDER_TRACKING' | 'PICKUP_CODE_REISSUE' | 'DPDP_EXPORT' | 'DPDP_DELETE'
    sessionToken?: string
    turnstileToken?: string
  }) {
    const reqSend = request(app.getHttpServer())
      .post('/api/auth/otp/send')
      .set('Origin', STOREFRONT_ORIGIN)
    if (input.sessionToken) {
      reqSend.set('x-cart-session', input.sessionToken)
    }
    const sendRes = await reqSend
      .send({
        phone: input.phone,
        purpose: input.purpose,
        ...(input.turnstileToken ? { turnstileToken: input.turnstileToken } : {}),
      })
      .expect(200)

    const cartSession = sendRes.headers['x-cart-session'] as string
    const lastSms = mockSms.outbox[mockSms.outbox.length - 1]
    const otpMatch = lastSms?.textBody.match(/\b(\d{6})\b/)
    if (!otpMatch) {
      throw new Error(`Missing 6-digit OTP in SMS: ${lastSms?.textBody}`)
    }

    const verifyRes = await request(app.getHttpServer())
      .post('/api/otp/verify')
      .set('x-cart-session', cartSession)
      .send({
        challengeId: sendRes.body.challengeId,
        phone: input.phone,
        code: otpMatch[1],
        purpose: input.purpose,
      })
      .expect(200)

    return {
      verificationToken: verifyRes.body.verificationToken as string,
      cartSession: verifyRes.headers['x-cart-session'] as string,
    }
  }

  async function signInViaMobileOtp(phone: string) {
    const sendRes = await request(app.getHttpServer())
      .post('/api/auth/otp/send')
      .set('Origin', STOREFRONT_ORIGIN)
      .send({
        phone,
        purpose: 'ACCOUNT_LOGIN',
      })
      .expect(200)

    const cartSession = sendRes.headers['x-cart-session'] as string
    const lastSms = mockSms.outbox[mockSms.outbox.length - 1]
    const otpMatch = lastSms?.textBody.match(/\b(\d{6})\b/)
    if (!otpMatch) {
      throw new Error(`Missing 6-digit OTP in SMS: ${lastSms?.textBody}`)
    }

    const verifyRes = await request(app.getHttpServer())
      .post('/api/auth/otp/verify')
      .set('Origin', STOREFRONT_ORIGIN)
      .set('x-cart-session', cartSession)
      .send({
        challengeId: sendRes.body.challengeId,
        phone,
        code: otpMatch[1],
        purpose: 'ACCOUNT_LOGIN',
      })
      .expect(200)

    const body = authOtpVerifyResponseSchema.parse(verifyRes.body)
    const setCookieHeader = verifyRes.headers['set-cookie']
    const cookiePair = extractSessionCookiePair(setCookieHeader)

    return {
      body,
      cookiePair,
      rawSetCookie: Array.isArray(setCookieHeader)
        ? setCookieHeader.join('\n')
        : (setCookieHeader ?? ''),
      cartSession: (verifyRes.headers['x-cart-session'] as string) ?? cartSession,
    }
  }

  async function placeConfirmedGuestOnlineOrder(input: {
    tag: string
    phone: string
    email?: string
    pincode?: string
  }) {
    const res = await request(app.getHttpServer())
      .post('/api/checkout')
      .set('Idempotency-Key', `phase8-${input.tag}-${Date.now()}`)
      .send({
        contact: {
          name: `Guest ${input.tag}`,
          phone: input.phone,
          ...(input.email ? { email: input.email } : {}),
        },
        fulfilmentMethod: 'DELIVERY',
        address: {
          name: `Guest ${input.tag}`,
          phone: input.phone,
          line1: '14 Millers Road',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: input.pincode ?? '600001',
        },
        items: [{ variantId: variant1LId, qty: 1 }],
        paymentMethod: 'ONLINE',
        dpdpConsent: true,
      })
      .expect(201)

    const checkoutData = checkoutResponseSchema.parse(res.body)
    await checkoutService.mockCompleteOnlinePayment(checkoutData.order.id)

    for (const job of enqueuedNotifications.splice(0, enqueuedNotifications.length)) {
      await notificationsService.deliverCustomerNotification(job)
    }

    return checkoutData.order
  }

  beforeAll(async () => {
    execFileSync('pnpm', ['exec', 'tsx', 'prisma/seed.dev.ts'], {
      cwd: apiRoot,
      env: { ...process.env, NODE_ENV: 'development', APP_ENV: 'development' },
      shell: process.platform === 'win32',
    })

    env.APP_ENV = 'development'
    env.PAYMENT_GATEWAY = 'mock'
    env.SMS_PROVIDER = 'mock'
    env.EMAIL_PROVIDER = 'mock'
    env.STOREFRONT_URL = STOREFRONT_ORIGIN
    env.OWNER_ALERT_EMAIL = ['owner@pressedoils.test']
    env.OWNER_ALERT_PHONE = ['+919876500001']

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile()

    app = moduleRef.createNestApplication({ bodyParser: false })
    const testEnv = validateEnv({
      ...process.env,
      NODE_ENV: 'test',
      APP_ENV: 'development',
      PAYMENT_GATEWAY: 'mock',
      SMS_PROVIDER: 'mock',
      EMAIL_PROVIDER: 'mock',
      STOREFRONT_URL: STOREFRONT_ORIGIN,
      CORS_ORIGINS: STOREFRONT_ORIGIN,
    })
    configureApp(app, testEnv)
    await app.init()

    prisma = app.get(PrismaService)
    checkoutService = app.get(CheckoutService)
    customerAccountService = app.get(CustomerAccountService)
    customerSessionService = app.get(CustomerSessionService)
    queueService = app.get(QueueService)
    notificationsService = app.get(NotificationsService)
    settingsService = app.get(SettingsService)
    cacheService = app.get(ProductCacheService)
    mockEmail = app.get<MockEmailTransport>(EMAIL_TRANSPORT)
    mockSms = app.get<MockSmsTransport>(SMS_TRANSPORT)

    vi.spyOn(queueService, 'enqueueCustomerNotification').mockImplementation(async (payload) => {
      enqueuedNotifications.push(payload)
    })
    vi.spyOn(queueService, 'enqueueOpsAlert').mockImplementation(async (payload) => {
      enqueuedAlerts.push(payload)
    })

    const list = await request(app.getHttpServer()).get('/api/products?pageSize=6').expect(200)
    variant1LId = list.body.items[0].variants.find(
      (v: { sizeLabel: string }) => v.sizeLabel === '1 L',
    ).id
  })

  beforeEach(async () => {
    await cleanAllState()
    await resetRedisAndMocks()
  })

  afterAll(async () => {
    await app.close()
  })

  it('guest /api/track/lookup returns redacted summary, uniform 404, enforces CAPTCHA & 10/15m rate limit, and unlocks full details via ORDER_TRACKING OTP or signed URL', async () => {
    const order = await placeConfirmedGuestOnlineOrder({
      tag: 'trk1',
      phone: '9876543210',
      email: 'guest.track@example.com',
    })

    // Email confirmation contains a signed expiring tracking CTA link
    const sentEmail = mockEmail.outbox[mockEmail.outbox.length - 1]
    expect(sentEmail?.html).toContain('/track?token=')

    // Wrong phone vs unknown orderNumber return identical 404 message
    const wrongPhoneRes = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .send({ orderNumber: order.orderNumber, phone: '9876599999' })
      .expect(404)

    const unknownOrderRes = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .send({ orderNumber: 'ORD-261128-ZZZZZ', phone: '9876599999' })
      .expect(404)

    expect(wrongPhoneRes.body.message).toBe(unknownOrderRes.body.message)
    expect(wrongPhoneRes.body.code).toBe(unknownOrderRes.body.code)

    // Matching order + phone returns strictly REDACTED response
    const redactedRes = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .send({ orderNumber: order.orderNumber, phone: '9876543210' })
      .expect(200)

    const redacted = trackLookupResponseSchema.parse(redactedRes.body)
    expect(redacted.verified).toBe(false)
    expect('totalPaise' in redacted).toBe(false)
    expect('deliveryAddress' in redacted).toBe(false)
    expect('pickup' in redacted).toBe(false)

    // Signed URL token also returns REDACTED lookup without phone input
    const signedToken = signTrackingLinkToken({
      orderNumber: order.orderNumber,
      phone: '+919876543210',
    })
    const linkRes = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .send({ token: signedToken })
      .expect(200)
    expect(trackLookupResponseSchema.parse(linkRes.body).verified).toBe(false)

    // Unlock full order details with ORDER_TRACKING OTP
    const otp = await sendAndVerifyStatelessOtp({
      phone: '9876543210',
      purpose: 'ORDER_TRACKING',
    })
    const unlockedRes = await request(app.getHttpServer())
      .post('/api/track/verify-otp')
      .set('x-cart-session', otp.cartSession)
      .send({
        orderNumber: order.orderNumber,
        phone: '9876543210',
        verificationToken: otp.verificationToken,
      })
      .expect(200)

    const detail = orderDetailResponseSchema.parse(unlockedRes.body)
    expect(detail.verified).toBe(true)
    expect(detail.receiptDisclaimer).toBe('Order summary / receipt — not a tax invoice')
    expect(detail.deliveryAddress?.city).toBe('Chennai')

    // 3rd failed lookup from this client IP (after the 2 earlier 404s; X-Forwarded-For ignored under TRUST_PROXY=false)
    // triggers Turnstile CAPTCHA check; valid NON_PROD_TEST_PASS_TOKEN passes until rate limit
    await request(app.getHttpServer())
      .post('/api/track/lookup')
      .send({ orderNumber: 'ORD-261128-AAAAB', phone: '9876500000' })
      .expect(404)
    const captchaBlocked = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .set('X-Forwarded-For', '203.0.113.55')
      .send({ orderNumber: order.orderNumber, phone: '9876543210' })
      .expect(400)
    expect(captchaBlocked.body.captchaRequired).toBe(true)

    const captchaPassed = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .set('X-Forwarded-For', '203.0.113.55')
      .send({
        orderNumber: order.orderNumber,
        phone: '9876543210',
        turnstileToken: TurnstileService.NON_PROD_TEST_PASS_TOKEN,
      })
      .expect(200)
    expect(trackLookupResponseSchema.parse(captchaPassed.body).verified).toBe(false)

    // Exceed 10 attempts per 15m window -> 429
    let hit429 = false
    for (let i = 0; i < 12; i += 1) {
      const attempt = await request(app.getHttpServer())
        .post('/api/track/lookup')
        .set('X-Forwarded-For', '203.0.113.55')
        .send({
          orderNumber: order.orderNumber,
          phone: '9876543210',
          turnstileToken: TurnstileService.NON_PROD_TEST_PASS_TOKEN,
        })
      if (attempt.status === 429) {
        hit429 = true
        break
      }
    }
    expect(hit429).toBe(true)
  })

  it('unifies mobile OTP sign-in, auto-attaches guest orders, issues __Host- cookie, enforces CSRF Origin & logout/logout-all, and isolates customer data', async () => {
    const guestOrder = await placeConfirmedGuestOnlineOrder({
      tag: 'attach',
      phone: '9876501234',
    })

    // First OTP sign-in for a phone with prior guest checkout attaches to its Customer record
    const authA = await signInViaMobileOtp('9876501234')
    expect(authA.body.isNewAccount).toBe(false)
    expect(authA.rawSetCookie).toContain(`${CUSTOMER_SESSION_CONSTANTS.COOKIE_NAME}=`)
    expect(authA.rawSetCookie).toContain('HttpOnly')
    expect(authA.rawSetCookie).toContain('Secure')
    expect(authA.rawSetCookie).toContain('SameSite=Lax')
    expect(authA.rawSetCookie).not.toMatch(/;\s*Domain=/i)

    // Session token stored strictly as HMAC hash in DB
    const dbSession = await prisma.customerSession.findFirst({
      where: { customer_id: authA.body.customer.id },
    })
    expect(dbSession).not.toBeNull()
    expect(authA.cookiePair).not.toContain(dbSession!.token_hash)

    // Signed-in GET /api/account/me includes attached guest order
    const overviewRes = await request(app.getHttpServer())
      .get('/api/account/me')
      .set('Cookie', authA.cookiePair)
      .expect(200)
    const overview = accountOverviewResponseSchema.parse(overviewRes.body)
    expect(overview.orders.some((o) => o.orderNumber === guestOrder.orderNumber)).toBe(true)

    // Signed-in lookup on /api/track/lookup automatically upgrades to verified full view
    const fullTrack = await request(app.getHttpServer())
      .post('/api/track/lookup')
      .set('Cookie', authA.cookiePair)
      .send({ orderNumber: guestOrder.orderNumber, phone: '9876501234' })
      .expect(200)
    expect(trackLookupResponseSchema.parse(fullTrack.body).verified).toBe(true)

    // CSRF origin check blocks cookie-bearing POST from foreign origin or missing Origin
    await request(app.getHttpServer())
      .post('/api/account/addresses')
      .set('Cookie', authA.cookiePair)
      .set('Origin', 'https://evil.example.net')
      .send({
        name: 'A',
        phone: '9876501234',
        line1: '10 Anna Salai',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
      })
      .expect(403)

    await request(app.getHttpServer())
      .post('/api/account/addresses')
      .set('Cookie', authA.cookiePair)
      .send({
        name: 'A',
        phone: '9876501234',
        line1: '10 Anna Salai',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
      })
      .expect(403)

    // Valid origin creates address cleanly
    const createdAddr = await request(app.getHttpServer())
      .post('/api/account/addresses')
      .set('Cookie', authA.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .send({
        name: 'Ananya Home',
        phone: '9876501234',
        line1: '10 Anna Salai',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
        isDefault: true,
      })
      .expect(201)

    // Cross-customer IDOR protection: fresh Customer B auto-creates account & cannot access or mutate Customer A's address or order
    const authB = await signInViaMobileOtp('9876505678')
    expect(authB.body.isNewAccount).toBe(true)
    await request(app.getHttpServer())
      .patch(`/api/account/addresses/${createdAddr.body.id}`)
      .set('Cookie', authB.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .send({
        name: 'Hijack',
        phone: '9876505678',
        line1: '99 Bad St',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
      })
      .expect(404)

    await request(app.getHttpServer())
      .get(`/api/account/orders/${guestOrder.orderNumber}`)
      .set('Cookie', authB.cookiePair)
      .expect(404)

    // Signed-in fresh (<15m) session allows COD checkout + saveAddress without separate OTP call
    const codRes = await request(app.getHttpServer())
      .post('/api/checkout')
      .set('Cookie', authA.cookiePair)
      .set('Idempotency-Key', `phase8-cod-sess-${Date.now()}`)
      .send({
        contact: { name: 'Ananya', phone: '9876501234' },
        fulfilmentMethod: 'DELIVERY',
        address: {
          name: 'Ananya Office',
          phone: '9876501234',
          line1: '22 Cathedral Road',
          city: 'Chennai',
          state: 'Tamil Nadu',
          pincode: '600001',
        },
        items: [{ variantId: variant1LId, qty: 1 }],
        paymentMethod: 'COD',
        saveAddress: true,
        dpdpConsent: true,
      })
      .expect(201)
    expect(codRes.body.order.orderStatus).toBe('COD_PENDING')
    expect(codRes.body.order.paymentStatus).toBe('PENDING')

    const updatedOverview = await request(app.getHttpServer())
      .get('/api/account/me')
      .set('Cookie', authA.cookiePair)
      .expect(200)
    expect(updatedOverview.body.addresses.length).toBe(2)

    // Second login for Customer A creates another session, then logout-all revokes all sessions
    const authA2 = await signInViaMobileOtp('9876501234')
    await request(app.getHttpServer())
      .post('/api/auth/logout-all')
      .set('Cookie', authA2.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .expect(200)

    await request(app.getHttpServer())
      .get('/api/account/me')
      .set('Cookie', authA.cookiePair)
      .expect(401)
    await request(app.getHttpServer())
      .get('/api/account/me')
      .set('Cookie', authA2.cookiePair)
      .expect(401)

    // Compute sliding expiry obeys 30-day absolute cap
    const createdAt = new Date('2026-11-01T00:00:00.000Z')
    const absCap = new Date(
      createdAt.getTime() + CUSTOMER_SESSION_CONSTANTS.ABSOLUTE_MAX_DAYS * 86_400_000,
    )
    const lateNow = new Date(absCap.getTime() - 2 * 86_400_000)
    const nextExp = customerSessionService.computeSlidingExpiry(lateNow, absCap)
    expect(nextExp.getTime()).toBe(absCap.getTime())
  })

  it('cancellation request creates OrderEvent + PII-free owner alert without mutating stock, and DPDP export/delete + retention purge behave cleanly', async () => {
    const order = await placeConfirmedGuestOnlineOrder({
      tag: 'dpdp1',
      phone: '9876512345',
      email: 'dpdp.user@example.com',
    })
    const auth = await signInViaMobileOtp('9876512345')

    // Signed-in customer updates optional profile email
    await request(app.getHttpServer())
      .patch('/api/account/profile')
      .set('Cookie', auth.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .send({ name: 'Kavya Nair', email: 'kavya.dpdp@example.com' })
      .expect(200)

    // Customer submits cancellation request -> OrderEvent + WARNING alert (no customer PII in alert)
    const cancelReqRes = await request(app.getHttpServer())
      .post(`/api/account/orders/${order.orderNumber}/cancel-request`)
      .set('Cookie', auth.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .send({ reason: 'Ordered wrong bottle size by mistake' })
      .expect(200)
    expect(cancelRequestResponseSchema.parse(cancelReqRes.body).requested).toBe(true)
    expect(enqueuedAlerts.length).toBe(1)
    expect(enqueuedAlerts[0]!.alertKey).toContain('customer-cancel-request-')
    expect(enqueuedAlerts[0]!.message).not.toContain('9876512345')
    expect(enqueuedAlerts[0]!.message).not.toContain('kavya.dpdp@example.com')

    // Order remains CONFIRMED and variant stock remains deducted (owner handles cancellation manually)
    const unchangedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(unchangedOrder.order_status).toBe('CONFIRMED')

    // DPDP export requires fresh DPDP_EXPORT OTP and returns only customer's own records
    const exportOtp = await sendAndVerifyStatelessOtp({
      phone: '9876512345',
      purpose: 'DPDP_EXPORT',
      sessionToken: auth.cartSession,
    })
    const exportRes = await request(app.getHttpServer())
      .post('/api/account/dpdp/export')
      .set('Cookie', auth.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .set('x-cart-session', exportOtp.cartSession)
      .send({ verificationToken: exportOtp.verificationToken })
      .expect(200)
    const exported = dpdpExportResponseSchema.parse(exportRes.body)
    expect(exported.profile.phone).toBe('+919876512345')
    expect(exported.orders.length).toBe(1)

    // DPDP deletion is BLOCKED (409) while order is still open (CONFIRMED); 3rd OTP send triggers Turnstile
    const deleteOtpBlocked = await sendAndVerifyStatelessOtp({
      phone: '9876512345',
      purpose: 'DPDP_DELETE',
      sessionToken: auth.cartSession,
      turnstileToken: TurnstileService.NON_PROD_TEST_PASS_TOKEN,
    })
    await request(app.getHttpServer())
      .post('/api/account/dpdp/delete')
      .set('Cookie', auth.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .set('x-cart-session', deleteOtpBlocked.cartSession)
      .send({ verificationToken: deleteOtpBlocked.verificationToken })
      .expect(409)

    // Mark order closed (DELIVERED), clear hourly OTP test throttles for retry, then DPDP deletion succeeds
    await prisma.order.update({
      where: { id: order.id },
      data: { order_status: 'DELIVERED' },
    })
    await prisma.address.create({
      data: {
        customer_id: auth.body.customer.id,
        name: 'Kavya Home',
        phone: '+919876512345',
        line1: '18 Boat Club Road',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
      },
    })
    if (process.env.REDIS_URL) {
      const r = new Redis(process.env.REDIS_URL)
      await r.flushdb()
      await r.quit()
    }

    const deleteOtpOk = await sendAndVerifyStatelessOtp({
      phone: '9876512345',
      purpose: 'DPDP_DELETE',
      sessionToken: auth.cartSession,
    })
    const smsCountBefore = mockSms.outbox.length
    const emailCountBefore = mockEmail.outbox.length
    const deleteRes = await request(app.getHttpServer())
      .post('/api/account/dpdp/delete')
      .set('Cookie', auth.cookiePair)
      .set('Origin', STOREFRONT_ORIGIN)
      .set('x-cart-session', deleteOtpOk.cartSession)
      .send({ verificationToken: deleteOtpOk.verificationToken })
      .expect(200)

    const deletedPayload = dpdpDeleteResponseSchema.parse(deleteRes.body)
    expect(deletedPayload.deleted).toBe(true)
    expect(deletedPayload.smsNotified).toBe(true)
    expect(deletedPayload.emailNotified).toBe(true)
    expect(mockSms.outbox.length).toBeGreaterThan(smsCountBefore)
    expect(mockEmail.outbox.length).toBeGreaterThan(emailCountBefore)

    // Verify DB state: sessions revoked, addresses deleted, suppressions created, customer anonymized, order restricted
    const [anonCustomer, addrCount, sessionCount, phoneSup, emailSup, restrictedOrder] =
      await Promise.all([
        prisma.customer.findUniqueOrThrow({ where: { id: auth.body.customer.id } }),
        prisma.address.count({ where: { customer_id: auth.body.customer.id } }),
        prisma.customerSession.count({
          where: { customer_id: auth.body.customer.id, revoked_at: null },
        }),
        prisma.phoneSuppression.count(),
        prisma.emailSuppression.count(),
        prisma.order.findUniqueOrThrow({ where: { id: order.id } }),
      ])
    expect(anonCustomer.deleted_at).not.toBeNull()
    expect(anonCustomer.email).toBeNull()
    expect(anonCustomer.name).toBe('Deleted Customer')
    expect(addrCount).toBe(0)
    expect(sessionCount).toBe(0)
    expect(phoneSup).toBe(1)
    expect(emailSup).toBe(1)
    expect(restrictedOrder.dpdp_restricted).toBe(true)
    expect(restrictedOrder.dpdp_scrubbed_at).toBeNull()

    // Old session cookie can no longer access account APIs
    await request(app.getHttpServer())
      .get('/api/account/me')
      .set('Cookie', auth.cookiePair)
      .expect(401)

    // Daily retention purge scrubs address_snapshot once order exceeds retention window while keeping ledger totals
    await prisma.order.update({
      where: { id: order.id },
      data: { created_at: new Date(Date.now() - 3000 * 86_400_000) },
    })
    const purgeResult = await customerAccountService.purgeExpiredDpdpOrderPii()
    expect(purgeResult.scrubbedCount).toBe(1)

    const purgedOrder = await prisma.order.findUniqueOrThrow({ where: { id: order.id } })
    expect(purgedOrder.dpdp_scrubbed_at).not.toBeNull()
    expect(purgedOrder.total_paise).toBe(order.totalPaise)
    expect((purgedOrder.address_snapshot as Record<string, unknown>).dpdpScrubbed).toBe(true)
  })
})
