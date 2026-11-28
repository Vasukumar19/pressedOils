import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { OrderStatus as PrismaOrderStatus, Prisma } from '@prisma/client'
import {
  type AccountOverviewResponseDto,
  accountOverviewResponseSchema,
  ALERT_SEVERITY,
  type AuthOtpVerifyResponseDto,
  authOtpVerifyResponseSchema,
  type CancelRequestDto,
  type CancelRequestResponseDto,
  cancelRequestResponseSchema,
  canTransitionOrderStatus,
  type CartTaxBreakdownDto,
  computeGstBreakdownPaise,
  type CustomerAddressDto,
  customerAddressSchema,
  type CustomerProfileDto,
  customerProfileSchema,
  type DpdpActionRequestDto,
  type DpdpDeleteResponseDto,
  dpdpDeleteResponseSchema,
  type DpdpExportResponseDto,
  dpdpExportResponseSchema,
  formatDateIndia,
  type OrderDetailResponseDto,
  orderDetailResponseSchema,
  type OrderStatus,
  OTP_PURPOSE,
  type OtpVerifyRequestDto,
  type SaveCustomerAddressDto,
  type UpdateCustomerProfileDto,
} from '@pressedoils/shared'
import { env } from '../env'
import {
  hashEmailForSuppression,
  hashPhoneForOtp,
  maskEmail,
  maskPhone,
} from '../notifications/notification.types'
import { NotificationsService } from '../notifications/notifications.service'
import { OtpService } from '../otp/otp.service'
import { PrismaService } from '../prisma/prisma.service'
import { OpsAlertService } from '../queue/ops-alert.service'
import { ResilientThrottlerStorage } from '../redis/resilient-throttler.storage'
import { SettingsService } from '../settings/settings.service'
import { TrustService } from '../trust/trust.service'
import { CustomerSessionService } from './customer-session.service'
import type { Response } from 'express'

const TERMINAL_CLOSED_ORDER_STATUSES = new Set<PrismaOrderStatus>([
  PrismaOrderStatus.DELIVERED,
  PrismaOrderStatus.PICKED_UP,
  PrismaOrderStatus.CANCELLED,
  PrismaOrderStatus.REFUNDED,
])

const RECEIPT_DISCLAIMER = 'Order summary / receipt — not a tax invoice'
const DEV_HASH_SECRET = 'dev-only-dpdp-suppression-hmac-secret-1234'

export function parseSnapshotAddress(snapshot: Prisma.JsonValue) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return null
  }
  const obj = snapshot as Record<string, unknown>
  if (obj.dpdpScrubbed === true) {
    return null
  }
  if (typeof obj.line1 !== 'string' || typeof obj.city !== 'string') {
    return null
  }
  return {
    name: typeof obj.name === 'string' ? obj.name : 'Customer',
    maskedPhone: typeof obj.phone === 'string' ? maskPhone(obj.phone) : '******',
    line1: obj.line1,
    line2: typeof obj.line2 === 'string' && obj.line2.trim() ? obj.line2 : null,
    city: obj.city,
    state: typeof obj.state === 'string' ? obj.state : '',
    pincode: typeof obj.pincode === 'string' ? obj.pincode : '',
  }
}

export function scrubAddressSnapshotForRetention(
  snapshot: Prisma.JsonValue,
): Prisma.InputJsonValue {
  const state =
    snapshot &&
    typeof snapshot === 'object' &&
    !Array.isArray(snapshot) &&
    typeof (snapshot as Record<string, unknown>).state === 'string'
      ? (snapshot as Record<string, unknown>).state
      : null
  return {
    dpdpScrubbed: true,
    name: '[REDACTED]',
    phone: '[REDACTED]',
    line1: '[REDACTED]',
    line2: null,
    city: '[REDACTED]',
    state: state ?? '',
    pincode: '[REDACTED]',
    scrubbedAt: new Date().toISOString(),
  }
}

@Injectable()
export class CustomerAccountService {
  private readonly logger = new Logger(CustomerAccountService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly otpService: OtpService,
    private readonly customerSessionService: CustomerSessionService,
    private readonly settingsService: SettingsService,
    private readonly notificationsService: NotificationsService,
    private readonly opsAlertService: OpsAlertService,
    private readonly throttlerStorage: ResilientThrottlerStorage,
    private readonly trustService: TrustService,
  ) {}

  private getHashSecret(): string {
    return env.OTP_HMAC_SECRET ?? env.PICKUP_CODE_HMAC_SECRET ?? DEV_HASH_SECRET
  }

  private toProfileDto(row: {
    id: string
    name: string
    phone: string
    email: string | null
    verified_email: string | null
    email_verified_at: Date | null
    consent_given_at: Date | null
    created_at: Date
  }): CustomerProfileDto {
    return customerProfileSchema.parse({
      id: row.id,
      name: row.name,
      phone: row.phone,
      maskedPhone: maskPhone(row.phone),
      email: row.email,
      verifiedEmail: row.verified_email,
      emailVerified: Boolean(row.email_verified_at && row.verified_email),
      consentGivenAt: row.consent_given_at ? row.consent_given_at.toISOString() : null,
      createdAt: row.created_at.toISOString(),
    })
  }

  private toAddressDto(row: {
    id: string
    name: string
    phone: string
    line1: string
    line2: string | null
    city: string
    state: string
    pincode: string
    is_default: boolean
    created_at: Date
  }): CustomerAddressDto {
    return customerAddressSchema.parse({
      id: row.id,
      name: row.name,
      phone: row.phone,
      line1: row.line1,
      line2: row.line2,
      city: row.city,
      state: row.state,
      pincode: row.pincode,
      isDefault: row.is_default,
      createdAt: row.created_at.toISOString(),
    })
  }

  /**
   * Verifies OTP and creates/signs in the customer's HttpOnly __Host- session cookie.
   * For purpose=COD_CHECKOUT, preserves the single-use verificationToken for checkout submission.
   */
  async verifyOtpAndSignIn(input: {
    dto: OtpVerifyRequestDto
    ip: string
    cartSessionId: string
    userAgent?: string
    res: Response
  }): Promise<AuthOtpVerifyResponseDto> {
    if (
      input.dto.purpose !== OTP_PURPOSE.ACCOUNT_LOGIN &&
      input.dto.purpose !== OTP_PURPOSE.COD_CHECKOUT
    ) {
      throw new BadRequestException('Use ACCOUNT_LOGIN or COD_CHECKOUT purpose to sign in')
    }

    const verified = await this.otpService.verifyOtp(input.dto, {
      ip: input.ip,
      sessionId: input.cartSessionId,
    })

    const { customer, isNewAccount } = await this.prisma.$transaction(async (tx) => {
      if (input.dto.purpose === OTP_PURPOSE.ACCOUNT_LOGIN) {
        await this.otpService.consumeVerificationTokenInTx(tx, {
          token: verified.verificationToken,
          phone: input.dto.phone,
          purpose: OTP_PURPOSE.ACCOUNT_LOGIN,
          sessionId: input.cartSessionId,
        })
      }

      const existing = await tx.customer.findUnique({
        where: { phone: input.dto.phone },
      })

      if (existing && !existing.deleted_at) {
        return { customer: existing, isNewAccount: false }
      }

      const created = await tx.customer.create({
        data: {
          name: 'Customer',
          phone: input.dto.phone,
          consent_given_at: new Date(),
        },
      })
      return { customer: created, isNewAccount: true }
    })

    const session = await this.customerSessionService.createSession({
      customerId: customer.id,
      ip: input.ip,
      userAgent: input.userAgent,
    })
    this.customerSessionService.setSessionCookie(input.res, session.rawToken, session.expiresAt)

    return authOtpVerifyResponseSchema.parse({
      authenticated: true,
      isNewAccount,
      customer: this.toProfileDto(customer),
      verificationToken:
        input.dto.purpose === OTP_PURPOSE.COD_CHECKOUT ? verified.verificationToken : null,
      verificationExpiresAt:
        input.dto.purpose === OTP_PURPOSE.COD_CHECKOUT ? verified.expiresAt : null,
    })
  }

  async getAccountOverview(customerId: string): Promise<AccountOverviewResponseDto> {
    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
    })
    if (!customer || customer.deleted_at) {
      throw new NotFoundException('Customer account not found')
    }

    const [addresses, orders] = await Promise.all([
      this.prisma.address.findMany({
        where: { customer_id: customerId },
        orderBy: [{ is_default: 'desc' }, { created_at: 'desc' }],
      }),
      this.prisma.order.findMany({
        where: { customer_id: customerId, dpdp_restricted: false },
        orderBy: { created_at: 'desc' },
        take: 50,
        include: {
          items: { select: { product_name_snapshot: true, size_snapshot: true, qty: true } },
        },
      }),
    ])

    return accountOverviewResponseSchema.parse({
      customer: this.toProfileDto(customer),
      addresses: addresses.map((a) => this.toAddressDto(a)),
      orders: orders.map((o) => {
        const totalItems = o.items.reduce((sum, i) => sum + i.qty, 0)
        const first = o.items[0]
        const firstSummary = first
          ? `${first.product_name_snapshot} (${first.size_snapshot})${o.items.length > 1 ? ` + ${o.items.length - 1} more` : ''}`
          : o.order_number
        return {
          id: o.id,
          orderNumber: o.order_number,
          orderStatus: o.order_status,
          paymentStatus: o.payment_status,
          paymentMethod: o.payment_method,
          fulfilmentMethod: o.fulfilment_method,
          totalPaise: o.total_paise,
          itemCount: Math.max(1, totalItems),
          firstItemSummary: firstSummary,
          createdAt: o.created_at.toISOString(),
          trackingUrl: o.tracking_url,
        }
      }),
    })
  }

  async updateProfile(
    customerId: string,
    dto: UpdateCustomerProfileDto,
  ): Promise<CustomerProfileDto> {
    const existing = await this.prisma.customer.findUnique({ where: { id: customerId } })
    if (!existing || existing.deleted_at) {
      throw new NotFoundException('Customer account not found')
    }

    const nextEmail =
      dto.email === undefined ? existing.email : dto.email ? dto.email.trim().toLowerCase() : null
    const emailChanged = dto.email !== undefined && nextEmail !== existing.email

    const updated = await this.prisma.customer.update({
      where: { id: customerId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.email !== undefined ? { email: nextEmail } : {}),
        ...(emailChanged ? { verified_email: null, email_verified_at: null } : {}),
      },
    })

    return this.toProfileDto(updated)
  }

  async createAddress(
    customerId: string,
    dto: SaveCustomerAddressDto,
  ): Promise<CustomerAddressDto> {
    const addressCount = await this.prisma.address.count({ where: { customer_id: customerId } })
    if (addressCount >= 10) {
      throw new BadRequestException('Maximum 10 saved delivery addresses allowed per account')
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const shouldDefault = dto.isDefault || addressCount === 0
      if (shouldDefault) {
        await tx.address.updateMany({
          where: { customer_id: customerId, is_default: true },
          data: { is_default: false },
        })
      }
      return tx.address.create({
        data: {
          customer_id: customerId,
          name: dto.name.trim(),
          phone: dto.phone,
          line1: dto.line1.trim(),
          line2: dto.line2?.trim() || null,
          city: dto.city.trim(),
          state: dto.state.trim(),
          pincode: dto.pincode,
          is_default: shouldDefault,
        },
      })
    })

    return this.toAddressDto(created)
  }

  async updateAddress(
    customerId: string,
    addressId: string,
    dto: SaveCustomerAddressDto,
  ): Promise<CustomerAddressDto> {
    const existing = await this.prisma.address.findFirst({
      where: { id: addressId, customer_id: customerId },
    })
    if (!existing) {
      throw new NotFoundException('Saved address not found')
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.address.updateMany({
          where: { customer_id: customerId, is_default: true, id: { not: addressId } },
          data: { is_default: false },
        })
      }
      return tx.address.update({
        where: { id: addressId },
        data: {
          name: dto.name.trim(),
          phone: dto.phone,
          line1: dto.line1.trim(),
          line2: dto.line2?.trim() || null,
          city: dto.city.trim(),
          state: dto.state.trim(),
          pincode: dto.pincode,
          is_default: dto.isDefault,
        },
      })
    })

    return this.toAddressDto(updated)
  }

  async deleteAddress(customerId: string, addressId: string): Promise<{ deleted: true }> {
    const result = await this.prisma.address.deleteMany({
      where: { id: addressId, customer_id: customerId },
    })
    if (result.count === 0) {
      throw new NotFoundException('Saved address not found')
    }
    return { deleted: true }
  }

  async buildOrderDetailDto(orderId: string): Promise<OrderDetailResponseDto> {
    const settings = await this.settingsService.getInternalPricingSettings()
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { deleted_at: true } },
        pickup_location: { select: { name: true, address: true, hours: true } },
        items: {
          include: {
            variant: {
              select: {
                stock: true,
                reserved: true,
                is_active: true,
                product: { select: { slug: true, hsn_code: true, is_active: true } },
              },
            },
          },
        },
        events: { orderBy: { created_at: 'asc' } },
      },
    })

    if (!order || order.dpdp_restricted || order.customer.deleted_at) {
      throw new NotFoundException('Order not found')
    }

    const netItemsTotalPaise = Math.max(0, order.subtotal_paise - order.discount_paise)
    const gst = computeGstBreakdownPaise(
      netItemsTotalPaise,
      settings.gstRateBps,
      settings.gstIncludedInPrice,
    )
    const tax: CartTaxBreakdownDto = settings.showTaxBreakdown
      ? {
          showTaxBreakdown: true,
          rateBps: settings.gstRateBps,
          includedInPrice: settings.gstIncludedInPrice,
          taxPaise: gst.taxPaise,
        }
      : { showTaxBreakdown: false }
    const taxAddedPaise = Math.max(
      0,
      order.total_paise - (netItemsTotalPaise + order.shipping_paise + order.cod_fee_paise),
    )

    const canTransitionCancel = canTransitionOrderStatus(
      order.order_status as OrderStatus,
      'CANCELLED',
      order.fulfilment_method,
    )
    const cancellationRequested = Boolean(order.cancellation_requested_at)

    return orderDetailResponseSchema.parse({
      verified: true,
      id: order.id,
      orderNumber: order.order_number,
      orderStatus: order.order_status,
      paymentStatus: order.payment_status,
      paymentMethod: order.payment_method,
      fulfilmentMethod: order.fulfilment_method,
      createdAt: order.created_at.toISOString(),
      trackingUrl: order.tracking_url,
      subtotalPaise: order.subtotal_paise,
      discountPaise: order.discount_paise,
      shippingPaise: order.shipping_paise,
      codFeePaise: order.cod_fee_paise,
      taxAddedPaise,
      totalPaise: order.total_paise,
      refundedPaise: order.refunded_paise,
      showTaxBreakdown: settings.showTaxBreakdown,
      gstRateBps: settings.gstRateBps,
      gstIncludedInPrice: settings.gstIncludedInPrice,
      tax,
      couponCode: order.coupon_code,
      deliveryAddress:
        order.fulfilment_method === 'DELIVERY'
          ? parseSnapshotAddress(order.address_snapshot)
          : null,
      pickup:
        order.fulfilment_method === 'STORE_PICKUP' && order.pickup_location
          ? {
              locationName: order.pickup_location.name,
              address: order.pickup_location.address,
              hours: order.pickup_location.hours,
              lastCollectionDate: order.pickup_last_collection_at
                ? formatDateIndia(order.pickup_last_collection_at)
                : null,
              readyAt: order.pickup_ready_at ? order.pickup_ready_at.toISOString() : null,
              pickedUpAt: order.picked_up_at ? order.picked_up_at.toISOString() : null,
              reissueCount: order.pickup_code_reissue_count,
            }
          : null,
      canRequestCancellation: canTransitionCancel && !cancellationRequested,
      cancellationRequested,
      receiptDisclaimer: RECEIPT_DISCLAIMER,
      items: order.items.map((item) => {
        const avail = item.variant.stock - item.variant.reserved
        return {
          variantId: item.variant_id,
          productSlug: item.variant.product.slug,
          productName: item.product_name_snapshot,
          sizeLabel: item.size_snapshot,
          qty: item.qty,
          unitPricePaise: item.unit_price_paise,
          discountPaise: item.discount_paise,
          lineTotalPaise: item.unit_price_paise * item.qty - item.discount_paise,
          hsnCode: item.variant.product.hsn_code,
          isAvailableNow: item.variant.is_active && item.variant.product.is_active && avail > 0,
        }
      }),
      timeline: order.events.map((ev) => ({
        status: ev.status,
        note: ev.note,
        createdAt: ev.created_at.toISOString(),
      })),
    })
  }

  async getCustomerOrderDetail(
    customerId: string,
    orderNumber: string,
  ): Promise<OrderDetailResponseDto> {
    const order = await this.prisma.order.findFirst({
      where: {
        order_number: orderNumber.trim().toUpperCase(),
        customer_id: customerId,
        dpdp_restricted: false,
      },
      select: { id: true },
    })
    if (!order) {
      throw new NotFoundException('Order not found')
    }
    return this.buildOrderDetailDto(order.id)
  }

  /**
   * Customer cancellation request (never cancels immediately or alters stock directly;
   * logs an OrderEvent and alerts owner/staff via OpsAlertService).
   */
  async requestOrderCancellation(input: {
    customerId: string
    orderNumber: string
    dto: CancelRequestDto
    ip: string
  }): Promise<CancelRequestResponseDto> {
    const rate = await this.throttlerStorage.increment(
      `cancel-req:${input.customerId}:${input.ip}`,
      3_600_000,
      5,
      3_600_000,
      'cancel-request-1h',
    )
    if (rate.totalHits > 5 || rate.isBlocked) {
      throw new HttpException(
        'Too many cancellation requests. Please contact support directly.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const normalizedOrd = input.orderNumber.trim().toUpperCase()

    const outcome = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string
          order_number: string
          customer_id: string
          order_status: PrismaOrderStatus
          fulfilment_method: string
          dpdp_restricted: boolean
          cancellation_requested_at: Date | null
        }>
      >`SELECT id, order_number, customer_id, order_status, fulfilment_method, dpdp_restricted, cancellation_requested_at FROM orders WHERE order_number = ${normalizedOrd} FOR UPDATE`

      const order = rows[0]
      if (!order || order.customer_id !== input.customerId || order.dpdp_restricted) {
        throw new NotFoundException('Order not found')
      }

      if (order.cancellation_requested_at) {
        return {
          alreadyRequested: true as const,
          orderId: order.id,
          orderNumber: order.order_number,
        }
      }

      const eligible = canTransitionOrderStatus(
        order.order_status as OrderStatus,
        'CANCELLED',
        order.fulfilment_method as 'DELIVERY' | 'STORE_PICKUP',
      )
      if (!eligible) {
        throw new BadRequestException(
          `Orders in status ${order.order_status} have already been dispatched or closed. Please contact support for returns.`,
        )
      }

      const now = new Date()
      await tx.order.update({
        where: { id: order.id },
        data: { cancellation_requested_at: now },
      })

      await tx.orderEvent.create({
        data: {
          order_id: order.id,
          status: order.order_status,
          note: `Customer requested order cancellation: ${input.dto.reason}`,
          actor: 'customer:otp',
        },
      })

      return {
        alreadyRequested: false as const,
        orderId: order.id,
        orderNumber: order.order_number,
      }
    })

    if (!outcome.alreadyRequested) {
      await this.opsAlertService.alertCritical({
        alertKey: `customer-cancel-request-${outcome.orderNumber}`,
        severity: ALERT_SEVERITY.WARNING,
        orderId: outcome.orderId,
        orderNumber: outcome.orderNumber,
        message: `Customer requested cancellation for ${outcome.orderNumber}: ${input.dto.reason}`,
      })
    }

    return cancelRequestResponseSchema.parse({
      requested: true,
      orderNumber: outcome.orderNumber,
      alreadyRequested: outcome.alreadyRequested,
      message: outcome.alreadyRequested
        ? 'Your cancellation request is already logged for team review.'
        : 'Cancellation request received. Our team will confirm cancellation and refund shortly.',
    })
  }

  /**
   * Direct DPDP Act personal data export (requires fresh OTP verification token).
   */
  async exportCustomerData(input: {
    customerId: string
    dto: DpdpActionRequestDto
    cartSessionId: string
  }): Promise<DpdpExportResponseDto> {
    const customer = await this.prisma.customer.findUnique({ where: { id: input.customerId } })
    if (!customer || customer.deleted_at) {
      throw new NotFoundException('Customer account not found')
    }

    await this.prisma.$transaction(async (tx) => {
      await this.otpService.consumeVerificationTokenInTx(tx, {
        token: input.dto.verificationToken,
        phone: customer.phone,
        purpose: OTP_PURPOSE.DPDP_EXPORT,
        sessionId: input.cartSessionId,
      })
    })

    const [addresses, orders] = await Promise.all([
      this.prisma.address.findMany({
        where: { customer_id: customer.id },
        orderBy: [{ is_default: 'desc' }, { created_at: 'desc' }],
      }),
      this.prisma.order.findMany({
        where: { customer_id: customer.id, dpdp_restricted: false },
        orderBy: { created_at: 'desc' },
        select: { id: true, dpdp_policy_version: true },
      }),
    ])

    const orderDetails = await Promise.all(orders.map((o) => this.buildOrderDetailDto(o.id)))
    const latestPolicy = orders.find((o) => o.dpdp_policy_version)?.dpdp_policy_version ?? null

    return dpdpExportResponseSchema.parse({
      exportedAt: new Date().toISOString(),
      policyVersion: latestPolicy,
      profile: {
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        email: customer.email,
        verifiedEmail: customer.verified_email,
        emailVerifiedAt: customer.email_verified_at
          ? customer.email_verified_at.toISOString()
          : null,
        consentGivenAt: customer.consent_given_at ? customer.consent_given_at.toISOString() : null,
        createdAt: customer.created_at.toISOString(),
      },
      savedAddresses: addresses.map((a) => this.toAddressDto(a)),
      orders: orderDetails,
    })
  }

  /**
   * DPDP Act account deletion:
   * - Requires fresh OTP token (`DPDP_DELETE`)
   * - Blocks while any order is open or any refund is PENDING
   * - Revokes sessions, deletes saved addresses, adds hashed phone/email suppression entries,
   *   anonymizes Customer, sets `dpdp_restricted = true` on historical orders (keeping accounting records
   *   intact until scheduled retention purge), and notifies customer via email + SMS.
   */
  async deleteCustomerAccount(input: {
    customerId: string
    dto: DpdpActionRequestDto
    cartSessionId: string
  }): Promise<DpdpDeleteResponseDto> {
    const customer = await this.prisma.customer.findUnique({ where: { id: input.customerId } })
    if (!customer || customer.deleted_at) {
      throw new NotFoundException('Customer account not found')
    }

    const secret = this.getHashSecret()
    const rawPhone = customer.phone
    const rawEmail = customer.email

    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM customers WHERE id = ${customer.id} FOR UPDATE`

      await this.otpService.consumeVerificationTokenInTx(tx, {
        token: input.dto.verificationToken,
        phone: rawPhone,
        purpose: OTP_PURPOSE.DPDP_DELETE,
        sessionId: input.cartSessionId,
      })

      const customerOrders = await tx.order.findMany({
        where: { customer_id: customer.id },
        select: {
          id: true,
          order_status: true,
          needs_attention: true,
          refunds: { where: { status: 'PENDING' }, select: { id: true } },
        },
      })

      const hasOpenOrder = customerOrders.some(
        (o) =>
          !TERMINAL_CLOSED_ORDER_STATUSES.has(o.order_status) ||
          o.needs_attention ||
          o.refunds.length > 0,
      )
      if (hasOpenOrder) {
        throw new ConflictException(
          'Your account has open orders or pending refunds. Please complete delivery/refund or wait for cancellation before deleting your account.',
        )
      }

      const now = new Date()

      await tx.customerSession.updateMany({
        where: { customer_id: customer.id, revoked_at: null },
        data: { revoked_at: now },
      })

      await tx.address.deleteMany({
        where: { customer_id: customer.id },
      })

      const phoneHash = hashPhoneForOtp(rawPhone, secret)
      await tx.phoneSuppression.upsert({
        where: { phone_hash: phoneHash },
        update: { reason: 'DPDP_DELETED' },
        create: {
          phone_hash: phoneHash,
          masked_phone: maskPhone(rawPhone),
          reason: 'DPDP_DELETED',
          source_provider: 'dpdp',
        },
      })

      if (rawEmail) {
        const emailHash = hashEmailForSuppression(rawEmail, secret)
        await tx.emailSuppression.upsert({
          where: { email_hash: emailHash },
          update: { reason: 'DPDP_DELETED', source_provider: 'dpdp' },
          create: {
            email_hash: emailHash,
            masked_email: maskEmail(rawEmail),
            reason: 'DPDP_DELETED',
            source_provider: 'dpdp',
          },
        })
      }

      await tx.customer.update({
        where: { id: customer.id },
        data: {
          name: 'Deleted Customer',
          phone: `deleted_${customer.id}`,
          email: null,
          verified_email: null,
          email_verified_at: null,
          deleted_at: now,
        },
      })

      await tx.order.updateMany({
        where: { customer_id: customer.id },
        data: { dpdp_restricted: true },
      })

      const reviewAction = input.dto.reviewAction ?? 'DELETE'
      if (reviewAction === 'ANONYMISE') {
        await tx.review.updateMany({
          where: { customer_id: customer.id },
          data: {
            customer_id: null,
            author_display: 'Verified Customer',
            verified_city: null,
          },
        })
      } else {
        const customerReviews = await tx.review.findMany({
          where: { customer_id: customer.id },
          select: { product_id: true },
        })
        if (customerReviews.length > 0) {
          await tx.review.deleteMany({
            where: { customer_id: customer.id },
          })
          const affectedProductIds = Array.from(new Set(customerReviews.map((r) => r.product_id)))
          for (const productId of affectedProductIds) {
            await this.trustService.recomputeProductRatingAggregate(tx, productId)
          }
        }
      }
    })

    const { smsNotified, emailNotified } =
      await this.notificationsService.deliverAccountDeletedConfirmation({
        customerId: customer.id,
        phone: rawPhone,
        email: rawEmail,
      })

    return dpdpDeleteResponseSchema.parse({
      deleted: true,
      message:
        'Your personal profile and saved addresses have been deleted. Restricted financial records will be purged automatically after the statutory retention period.',
      emailNotified,
      smsNotified,
    })
  }

  /**
   * Daily scheduled retention purge (`sched-dpdp-retention-daily`):
   * Scrubs personal fields on DPDP-restricted order snapshots past the configured retention period,
   * while preserving order numbers, GST/HSN/money totals, and accounting audit records.
   */
  async purgeExpiredDpdpOrderPii(): Promise<{ scrubbedCount: number; retentionDays: number }> {
    const settings = await this.settingsService.getInternalPricingSettings()
    const retentionDays = Math.max(30, settings.dpdpRetentionDays)
    const cutoff = new Date(Date.now() - retentionDays * 86_400_000)

    const candidates = await this.prisma.order.findMany({
      where: {
        dpdp_restricted: true,
        dpdp_scrubbed_at: null,
        created_at: { lte: cutoff },
      },
      orderBy: { created_at: 'asc' },
      take: 200,
      select: { id: true, address_snapshot: true },
    })

    let scrubbedCount = 0
    for (const candidate of candidates) {
      await this.prisma.order.update({
        where: { id: candidate.id },
        data: {
          address_snapshot: scrubAddressSnapshotForRetention(candidate.address_snapshot),
          dpdp_scrubbed_at: new Date(),
        },
      })
      scrubbedCount += 1
    }

    if (scrubbedCount > 0) {
      this.logger.log({
        event: 'DPDP_RETENTION_PURGE_COMPLETED',
        scrubbedCount,
        retentionDays,
      })
    }

    return { scrubbedCount, retentionDays }
  }
}
