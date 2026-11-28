import 'dotenv/config'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const prisma = new PrismaClient()
const apiRoot = resolve(__dirname, '..')

function runTsx(scriptPath: string, extraEnv: Record<string, string> = {}) {
  return execFileSync('pnpm', ['exec', 'tsx', scriptPath], {
    cwd: apiRoot,
    env: { ...process.env, ...extraEnv },
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
}

async function cleanDatabase() {
  await prisma.checkoutIdempotencyKey.deleteMany()
  await prisma.webhookEvent.deleteMany()
  await prisma.notificationLog.deleteMany()
  await prisma.emailSuppression.deleteMany()
  await prisma.otpChallenge.deleteMany()
  await prisma.phoneVerificationToken.deleteMany()
  await prisma.customerSession.deleteMany()
  await prisma.phoneSuppression.deleteMany()
  await prisma.refund.deleteMany()
  await prisma.review.deleteMany()
  await prisma.productRatingAggregate.deleteMany()
  await prisma.orderEvent.deleteMany()
  await prisma.reservation.deleteMany()
  await prisma.stockMovement.deleteMany()
  await prisma.payment.deleteMany()
  await prisma.orderItem.deleteMany()
  await prisma.order.deleteMany()
  await prisma.address.deleteMany()
  await prisma.customer.deleteMany()
  await prisma.batch.deleteMany()
  await prisma.variant.deleteMany()
  await prisma.productImage.deleteMany()
  await prisma.product.deleteMany()
  await prisma.coupon.deleteMany()
  await prisma.pickupLocation.deleteMany()
  await prisma.serviceablePincode.deleteMany()
  await prisma.setting.deleteMany()
  await prisma.adminSession.deleteMany()
  await prisma.adminInvite.deleteMany()
  await prisma.adminBackupCode.deleteMany()
  await prisma.uploadAsset.deleteMany()
  await prisma.admin.deleteMany({ where: { audit_logs: { none: {} } } })
}

describe('PostgreSQL schema, constraints, and seeds (integration)', () => {
  beforeAll(async () => {
    await prisma.$connect()
    await cleanDatabase()
  })

  afterAll(async () => {
    await prisma.$disconnect()
  })

  it('bootstrap:prod creates owner admin and default settings with ZERO products', async () => {
    runTsx('prisma/bootstrap.prod.ts', {
      BOOTSTRAP_ADMIN_EMAIL: 'owner@pressedoils.test',
    })

    const productCount = await prisma.product.count()
    const admin = await prisma.admin.findUnique({ where: { email: 'owner@pressedoils.test' } })
    const settingsCount = await prisma.setting.count()

    expect(productCount).toBe(0)
    expect(admin).not.toBeNull()
    expect(admin?.role).toBe('OWNER')
    expect(admin?.password_hash).toBeNull()
    expect(admin?.must_set_password).toBe(true)
    expect(settingsCount).toBeGreaterThanOrEqual(4)
  })

  it('seed:dev is repeatable (running twice yields exact 6 products, 18 variants, 6 batches, 18 initial stock movements)', async () => {
    await cleanDatabase()

    runTsx('prisma/seed.dev.ts', { NODE_ENV: 'development', APP_ENV: 'development' })
    runTsx('prisma/seed.dev.ts', { NODE_ENV: 'development', APP_ENV: 'development' })

    const [products, variants, batches, images, stockMovements] = await Promise.all([
      prisma.product.count(),
      prisma.variant.count(),
      prisma.batch.count(),
      prisma.productImage.count(),
      prisma.stockMovement.count(),
    ])

    expect(products).toBe(6)
    expect(variants).toBe(18)
    expect(batches).toBe(6)
    expect(images).toBe(6)
    expect(stockMovements).toBe(18)
  })

  it('enforces one current batch per product via partial unique index', async () => {
    const product = await prisma.product.findFirstOrThrow()

    await expect(
      prisma.batch.create({
        data: {
          product_id: product.id,
          batch_no: 'SECOND-CURRENT-SHOULD-FAIL',
          pressed_on: new Date('2026-02-01'),
          best_before: new Date('2026-11-01'),
          is_current: true,
          is_active: true,
        },
      }),
    ).rejects.toThrow()

    // Non-current historical or future batch is allowed
    const secondary = await prisma.batch.create({
      data: {
        product_id: product.id,
        batch_no: 'NEXT-NOT-CURRENT',
        pressed_on: new Date('2026-02-02'),
        best_before: new Date('2026-11-02'),
        is_current: false,
        is_active: true,
      },
    })
    expect(secondary.is_current).toBe(false)
    await prisma.batch.delete({ where: { id: secondary.id } })
  })

  it('enforces ON DELETE RESTRICT on batches referenced by order_items', async () => {
    const product = await prisma.product.findFirstOrThrow({
      include: { variants: true, batches: true },
    })
    const variant = product.variants[0]!
    const batch = product.batches[0]!

    const customer = await prisma.customer.create({
      data: { name: 'Test Buyer', phone: '+919876543210' },
    })

    const order = await prisma.order.create({
      data: {
        order_number: 'ORD-TEST-0001',
        customer_id: customer.id,
        address_snapshot: { city: 'Chennai', pincode: '600001' },
        subtotal_paise: variant.price_paise,
        shipping_paise: 0,
        total_paise: variant.price_paise,
        payment_method: 'ONLINE',
        items: {
          create: {
            variant_id: variant.id,
            batch_id: batch.id,
            product_name_snapshot: product.name,
            size_snapshot: variant.size_label,
            qty: 1,
            unit_price_paise: variant.price_paise,
          },
        },
      },
    })

    // Deleting a batch referenced by an order item must fail due to ON DELETE RESTRICT
    await expect(prisma.batch.delete({ where: { id: batch.id } })).rejects.toThrow()

    // Marking it inactive instead succeeds
    const inactivated = await prisma.batch.update({
      where: { id: batch.id },
      data: { is_active: false },
    })
    expect(inactivated.is_active).toBe(false)

    // Restore for subsequent checks
    await prisma.batch.update({ where: { id: batch.id }, data: { is_active: true } })
    await prisma.order.delete({ where: { id: order.id } })
    await prisma.customer.delete({ where: { id: customer.id } })
  })

  it('enforces reserved <= stock CHECK constraint and non-negative order/payment constraints at database level', async () => {
    const variant = await prisma.variant.findFirstOrThrow()

    await expect(
      prisma.variant.update({
        where: { id: variant.id },
        data: { reserved: variant.stock + 1 },
      }),
    ).rejects.toThrow()

    const customer = await prisma.customer.create({
      data: { name: 'Constraint Check', phone: '+919876543299' },
    })

    await expect(
      prisma.order.create({
        data: {
          order_number: 'ORD-CHK-NEG',
          customer_id: customer.id,
          address_snapshot: {},
          subtotal_paise: 1000,
          shipping_paise: 0,
          cod_fee_paise: -1,
          total_paise: 1000,
          payment_method: 'COD',
        },
      }),
    ).rejects.toThrow()

    await expect(
      prisma.order.create({
        data: {
          order_number: 'ORD-CHK-REFUND-NEG',
          customer_id: customer.id,
          address_snapshot: {},
          subtotal_paise: 1000,
          shipping_paise: 0,
          refunded_paise: -10,
          total_paise: 1000,
          payment_method: 'ONLINE',
        },
      }),
    ).rejects.toThrow()

    await expect(
      prisma.order.create({
        data: {
          order_number: 'ORD-CHK-ATTEMPTS-NEG',
          customer_id: customer.id,
          address_snapshot: {},
          subtotal_paise: 1000,
          shipping_paise: 0,
          failed_payment_attempts: -1,
          total_paise: 1000,
          payment_method: 'ONLINE',
        },
      }),
    ).rejects.toThrow()

    // webhook_events.event_id uniqueness enforces idempotent deduplication at DB level
    await prisma.webhookEvent.create({
      data: {
        provider: 'razorpay',
        event_id: 'evt_constraint_unique_01',
        event_type: 'payment.captured',
        payload_hash: 'hash_01',
        status: 'RECEIVED',
        raw_payload: {},
      },
    })
    await expect(
      prisma.webhookEvent.create({
        data: {
          provider: 'razorpay',
          event_id: 'evt_constraint_unique_01',
          event_type: 'payment.captured',
          payload_hash: 'hash_01',
          status: 'RECEIVED',
          raw_payload: {},
        },
      }),
    ).rejects.toThrow()
    await prisma.webhookEvent.delete({ where: { event_id: 'evt_constraint_unique_01' } })

    // notifications.idempotency_key uniqueness guarantees idempotent SMS/Email delivery at DB level
    await prisma.notificationLog.create({
      data: {
        idempotency_key: 'notify:SMS:constraint-test:01',
        channel: 'SMS',
        event: 'ORDER_CONFIRMED',
        template_id: 'order-confirmed-v1',
        template_version: 'v1',
        provider: 'mock',
        masked_recipient: '+91******3299',
        status: 'SENT',
      },
    })
    await expect(
      prisma.notificationLog.create({
        data: {
          idempotency_key: 'notify:SMS:constraint-test:01',
          channel: 'SMS',
          event: 'ORDER_CONFIRMED',
          template_id: 'order-confirmed-v1',
          template_version: 'v1',
          provider: 'mock',
          masked_recipient: '+91******3299',
          status: 'SENT',
        },
      }),
    ).rejects.toThrow()
    await prisma.notificationLog.delete({
      where: { idempotency_key: 'notify:SMS:constraint-test:01' },
    })

    // otp_challenges.attempts >= 0 check constraint
    await expect(
      prisma.otpChallenge.create({
        data: {
          purpose: 'COD_CHECKOUT',
          phone_hash: 'hash_phone_neg',
          session_id: 'sess-neg',
          code_hmac: 'hmac_neg',
          attempts: -1,
          max_attempts: 5,
          expires_at: new Date(Date.now() + 300_000),
        },
      }),
    ).rejects.toThrow()

    await prisma.customer.delete({ where: { id: customer.id } })

    // audit_logs append-only trigger blocks UPDATE and DELETE
    const auditRow = await prisma.auditLog.create({
      data: {
        admin_id: null,
        action: 'TEST_IMMUTABLE_AUDIT',
        entity: 'ConstraintTest',
        entity_id: 'constraint-check-01',
        after: { ok: true },
      },
    })
    await expect(
      prisma.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ${auditRow.id}`,
    ).rejects.toThrow(/append-only/i)
    await expect(
      prisma.$executeRaw`DELETE FROM audit_logs WHERE id = ${auditRow.id}`,
    ).rejects.toThrow(/append-only/i)

    // Phase 10: reviews CHECK (rating BETWEEN 1 AND 5) and @@unique([customer_id, product_id])
    const revProduct = await prisma.product.findFirstOrThrow()
    const revVariant = await prisma.variant.findFirstOrThrow({
      where: { product_id: revProduct.id },
    })
    const revCustomer = await prisma.customer.create({
      data: { name: 'Review Constraint', phone: '9888877777' },
    })
    const revOrder = await prisma.order.create({
      data: {
        order_number: 'PO-CONST-REV-1',
        customer_id: revCustomer.id,
        payment_method: 'COD',
        payment_status: 'CAPTURED',
        order_status: 'DELIVERED',
        fulfilment_method: 'DELIVERY',
        subtotal_paise: revVariant.price_paise,
        shipping_paise: 0,
        total_paise: revVariant.price_paise,
        address_snapshot: { line1: '12 MG Road', city: 'Pune' },
        items: {
          create: {
            variant_id: revVariant.id,
            product_name_snapshot: revProduct.name,
            size_snapshot: revVariant.size_label,
            unit_price_paise: revVariant.price_paise,
            qty: 1,
          },
        },
      },
      include: { items: true },
    })
    await expect(
      prisma.review.create({
        data: {
          product_id: revProduct.id,
          customer_id: revCustomer.id,
          order_id: revOrder.id,
          order_item_id: revOrder.items[0]!.id,
          rating: 6,
          body: 'Invalid rating out of bounds check test',
          author_display: 'Review C.',
          size_label: revVariant.size_label,
        },
      }),
    ).rejects.toThrow()

    await prisma.review.create({
      data: {
        product_id: revProduct.id,
        customer_id: revCustomer.id,
        order_id: revOrder.id,
        order_item_id: revOrder.items[0]!.id,
        rating: 5,
        body: 'Valid verified review for unique constraint test',
        author_display: 'Review C.',
        size_label: revVariant.size_label,
      },
    })
    await expect(
      prisma.review.create({
        data: {
          product_id: revProduct.id,
          customer_id: revCustomer.id,
          order_id: revOrder.id,
          order_item_id: revOrder.items[0]!.id,
          rating: 4,
          body: 'Duplicate customer+product review must fail',
          author_display: 'Review C.',
          size_label: revVariant.size_label,
        },
      }),
    ).rejects.toThrow()
  })

  it('check:no-placeholders fails when active seeded placeholder products exist, and passes when clean', async () => {
    expect(() => runTsx('scripts/check-no-placeholders.ts')).toThrow()

    await cleanDatabase()
    runTsx('prisma/bootstrap.prod.ts', {
      BOOTSTRAP_ADMIN_EMAIL: 'owner@pressedoils.test',
    })
    expect(() => runTsx('scripts/check-no-placeholders.ts')).not.toThrow()

    // Re-seed dev data so local DB ends ready for development
    await cleanDatabase()
    runTsx('prisma/seed.dev.ts', { NODE_ENV: 'development', APP_ENV: 'development' })
  })
})
