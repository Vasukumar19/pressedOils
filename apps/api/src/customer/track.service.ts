import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  OTP_PURPOSE,
  type OrderDetailResponseDto,
  TRACK_RATE_LIMITS,
  type TrackLookupRequestDto,
  type TrackLookupResponseDto,
  trackRedactedOrderSchema,
} from '@pressedoils/shared'
import { env } from '../env'
import { hashPhoneForOtp } from '../notifications/notification.types'
import { OtpService } from '../otp/otp.service'
import { TurnstileService } from '../otp/turnstile.service'
import { PrismaService } from '../prisma/prisma.service'
import { RedisService } from '../redis/redis.service'
import { ResilientThrottlerStorage } from '../redis/resilient-throttler.storage'
import { CustomerAccountService } from './customer-account.service'
import { computeTrackingPhoneTag, verifyTrackingLinkToken } from './tracking-token.util'

const TRACK_NOT_FOUND_MESSAGE = 'We could not find an active order matching those details.'
const DEV_TRACK_HASH_SECRET = 'dev-only-track-rl-hmac-secret-123456'

@Injectable()
export class TrackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly throttlerStorage: ResilientThrottlerStorage,
    private readonly turnstileService: TurnstileService,
    private readonly otpService: OtpService,
    private readonly customerAccountService: CustomerAccountService,
  ) {}

  private getRateSecret(): string {
    return env.TRACKING_TOKEN_HMAC_SECRET ?? env.OTP_HMAC_SECRET ?? DEV_TRACK_HASH_SECRET
  }

  private async assertTrackingLookupAllowed(input: {
    ip: string
    orderNumber?: string
    phone?: string
    token?: string
    turnstileToken?: string
  }): Promise<void> {
    const windowMs = TRACK_RATE_LIMITS.WINDOW_SECONDS * 1000
    const checks: Array<Promise<{ totalHits: number; isBlocked: boolean }>> = [
      this.throttlerStorage.increment(
        `track:ip:${input.ip}`,
        windowMs,
        TRACK_RATE_LIMITS.ATTEMPTS_PER_WINDOW,
        windowMs,
        'track-ip-15m',
      ),
    ]

    if (input.orderNumber) {
      checks.push(
        this.throttlerStorage.increment(
          `track:ord:${input.orderNumber}`,
          windowMs,
          TRACK_RATE_LIMITS.ATTEMPTS_PER_WINDOW,
          windowMs,
          'track-ord-15m',
        ),
      )
    }

    if (input.phone) {
      const phoneHash = hashPhoneForOtp(input.phone, this.getRateSecret())
      checks.push(
        this.throttlerStorage.increment(
          `track:ph:${phoneHash}`,
          windowMs,
          TRACK_RATE_LIMITS.ATTEMPTS_PER_WINDOW,
          windowMs,
          'track-ph-15m',
        ),
      )
    }

    const rates = await Promise.all(checks)
    if (rates.some((r) => r.totalHits > TRACK_RATE_LIMITS.ATTEMPTS_PER_WINDOW || r.isBlocked)) {
      throw new HttpException(
        'Too many order tracking attempts. Please try again in 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const failKeys = [`track:fail:ip:${input.ip}`]
    if (input.orderNumber) {
      failKeys.push(`track:fail:ord:${input.orderNumber}`)
    }

    const failCountsRaw = await Promise.all(failKeys.map((k) => this.redis.getString(k)))
    const maxFails = Math.max(0, ...failCountsRaw.map((v) => Number(v ?? '0') || 0))

    if (maxFails >= TRACK_RATE_LIMITS.CAPTCHA_TRIGGER_FAILS) {
      const captchaOk = await this.turnstileService.verifyToken(input.turnstileToken, input.ip)
      if (!captchaOk) {
        throw new BadRequestException({
          statusCode: HttpStatus.BAD_REQUEST,
          code: 'CAPTCHA_REQUIRED',
          captchaRequired: true,
          message: 'Please complete the security check before searching again.',
        })
      }
    }
  }

  private async recordLookupFailure(ip: string, orderNumber?: string): Promise<void> {
    const ops: Array<Promise<unknown>> = [
      this.redis.incrKey(`track:fail:ip:${ip}`, TRACK_RATE_LIMITS.WINDOW_SECONDS),
    ]
    if (orderNumber) {
      ops.push(
        this.redis.incrKey(`track:fail:ord:${orderNumber}`, TRACK_RATE_LIMITS.WINDOW_SECONDS),
      )
    }
    await Promise.all(ops)
  }

  /**
   * Guest order lookup (Option A tightly redacted unless caller holds an active
   * CustomerSession owning the order). Returns exact uniform 404 on unknown order OR wrong phone.
   */
  async lookupOrder(input: {
    dto: TrackLookupRequestDto
    ip: string
    authedCustomerId?: string
  }): Promise<TrackLookupResponseDto> {
    let targetOrderNumber = input.dto.orderNumber
    let expectedPhoneTag: string | null = null

    if (input.dto.token) {
      const decoded = verifyTrackingLinkToken(input.dto.token)
      if (decoded) {
        targetOrderNumber = decoded.orderNumber
        expectedPhoneTag = decoded.phoneTag
      }
    }

    await this.assertTrackingLookupAllowed({
      ip: input.ip,
      orderNumber: targetOrderNumber,
      phone: input.dto.phone,
      token: input.dto.token,
      turnstileToken: input.dto.turnstileToken,
    })

    if (!targetOrderNumber) {
      await this.recordLookupFailure(input.ip)
      throw new NotFoundException(TRACK_NOT_FOUND_MESSAGE)
    }

    const order = await this.prisma.order.findUnique({
      where: { order_number: targetOrderNumber },
      include: {
        customer: { select: { id: true, phone: true, deleted_at: true } },
        items: { select: { product_name_snapshot: true, size_snapshot: true, qty: true } },
        events: { orderBy: { created_at: 'asc' } },
      },
    })

    const matchesToken =
      expectedPhoneTag !== null &&
      order !== null &&
      order.customer.phone === order.customer.phone &&
      computeTrackingPhoneTag(order.customer.phone) === expectedPhoneTag

    const matchesPhone =
      input.dto.phone !== undefined && order !== null && order.customer.phone === input.dto.phone

    const authorizedLookup =
      order !== null &&
      !order.dpdp_restricted &&
      order.customer.deleted_at === null &&
      (matchesToken || matchesPhone)

    if (!authorizedLookup) {
      await this.recordLookupFailure(input.ip, targetOrderNumber)
      throw new NotFoundException(TRACK_NOT_FOUND_MESSAGE)
    }

    if (input.authedCustomerId && input.authedCustomerId === order.customer.id) {
      return this.customerAccountService.buildOrderDetailDto(order.id)
    }

    return trackRedactedOrderSchema.parse({
      verified: false,
      orderNumber: order.order_number,
      orderStatus: order.order_status,
      paymentStatus: order.payment_status,
      fulfilmentMethod: order.fulfilment_method,
      createdAt: order.created_at.toISOString(),
      trackingUrl: order.tracking_url,
      items: order.items.map((item) => ({
        productName: item.product_name_snapshot,
        sizeLabel: item.size_snapshot,
        qty: item.qty,
      })),
      timeline: order.events.map((ev) => ({
        status: ev.status,
        note: ev.note,
        createdAt: ev.created_at.toISOString(),
      })),
    })
  }

  /**
   * Unlocks full Track Order details + receipt + pickup reissue + cancellation request
   * using a fresh single-use ORDER_TRACKING OTP verification token.
   */
  async verifyTrackingOtpDetails(input: {
    orderNumber: string
    phone: string
    verificationToken: string
    cartSessionId: string
  }): Promise<OrderDetailResponseDto> {
    const order = await this.prisma.order.findUnique({
      where: { order_number: input.orderNumber.trim().toUpperCase() },
      include: { customer: { select: { phone: true, deleted_at: true } } },
    })

    if (
      !order ||
      order.dpdp_restricted ||
      order.customer.deleted_at ||
      order.customer.phone !== input.phone
    ) {
      throw new NotFoundException(TRACK_NOT_FOUND_MESSAGE)
    }

    await this.prisma.$transaction(async (tx) => {
      await this.otpService.consumeVerificationTokenInTx(tx, {
        token: input.verificationToken,
        phone: input.phone,
        purpose: OTP_PURPOSE.ORDER_TRACKING,
        sessionId: input.cartSessionId,
      })
    })

    return this.customerAccountService.buildOrderDetailDto(order.id)
  }

  async requestGuestVerifiedCancellation(input: {
    orderNumber: string
    phone: string
    verificationToken: string
    reason: string
    cartSessionId: string
    ip: string
  }) {
    const order = await this.prisma.order.findUnique({
      where: { order_number: input.orderNumber.trim().toUpperCase() },
      include: { customer: { select: { id: true, phone: true, deleted_at: true } } },
    })

    if (
      !order ||
      order.dpdp_restricted ||
      order.customer.deleted_at ||
      order.customer.phone !== input.phone
    ) {
      throw new NotFoundException(TRACK_NOT_FOUND_MESSAGE)
    }

    await this.prisma.$transaction(async (tx) => {
      await this.otpService.consumeVerificationTokenInTx(tx, {
        token: input.verificationToken,
        phone: input.phone,
        purpose: OTP_PURPOSE.ORDER_TRACKING,
        sessionId: input.cartSessionId,
      })
    })

    return this.customerAccountService.requestOrderCancellation({
      customerId: order.customer.id,
      orderNumber: order.order_number,
      dto: { reason: input.reason },
      ip: input.ip,
    })
  }
}
