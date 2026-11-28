import { Body, Controller, Headers, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  type CancelRequestResponseDto,
  indianPhoneSchema,
  type OrderDetailResponseDto,
  orderNumberSchema,
  type TrackLookupRequestDto,
  trackLookupRequestSchema,
  type TrackLookupResponseDto,
} from '@pressedoils/shared'
import type { Response } from 'express'
import { z } from 'zod'
import { CartSessionService } from '../cart/cart-session.service'
import { getRealClientIp } from '../common/client-ip'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { type CustomerAuthedRequest, OptionalCustomerAuthGuard } from './customer-auth.guard'
import { TrackService } from './track.service'

const trackVerifyOtpSchema = z
  .object({
    orderNumber: orderNumberSchema,
    phone: indianPhoneSchema,
    verificationToken: z.string().trim().min(16).max(256),
  })
  .strict()

const trackCancelRequestSchema = z
  .object({
    orderNumber: orderNumberSchema,
    phone: indianPhoneSchema,
    verificationToken: z.string().trim().min(16).max(256),
    reason: z.string().trim().min(5).max(300),
  })
  .strict()

@ApiTags('track')
@Controller('track')
@UseGuards(OptionalCustomerAuthGuard)
export class TrackController {
  constructor(
    private readonly trackService: TrackService,
    private readonly cartSessionService: CartSessionService,
  ) {}

  @Post('lookup')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Rate-limited guest order lookup (returns redacted timeline/items until OTP-verified or signed in)',
  })
  @ApiResponse({ status: 200, description: 'Order summary found' })
  @ApiResponse({
    status: 404,
    description: 'Uniform not-found response for missing order or wrong phone',
  })
  async lookup(
    @Body(new ZodValidationPipe(trackLookupRequestSchema)) body: TrackLookupRequestDto,
    @Req() req: CustomerAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TrackLookupResponseDto> {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Pragma', 'no-cache')
    return this.trackService.lookupOrder({
      dto: body,
      ip: getRealClientIp(req),
      authedCustomerId: req.customerAuth?.customerId,
    })
  }

  @Post('verify-otp')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Unlock full order receipt, pickup info, and totals on /track using an ORDER_TRACKING OTP verification token',
  })
  async verifyTrackingOtp(
    @Body(new ZodValidationPipe(trackVerifyOtpSchema))
    body: z.infer<typeof trackVerifyOtpSchema>,
    @Headers('x-cart-session') sessionTokenHeader: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OrderDetailResponseDto> {
    const session = this.cartSessionService.resolveOrCreateSession(sessionTokenHeader)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Cart-Session', session.token)
    return this.trackService.verifyTrackingOtpDetails({
      orderNumber: body.orderNumber,
      phone: body.phone,
      verificationToken: body.verificationToken,
      cartSessionId: session.sessionId,
    })
  }

  @Post('cancel-request')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary: 'OTP-verified guest order cancellation request from /track',
  })
  async cancelRequest(
    @Body(new ZodValidationPipe(trackCancelRequestSchema))
    body: z.infer<typeof trackCancelRequestSchema>,
    @Headers('x-cart-session') sessionTokenHeader: string | undefined,
    @Req() req: CustomerAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CancelRequestResponseDto> {
    const session = this.cartSessionService.resolveOrCreateSession(sessionTokenHeader)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Cart-Session', session.token)
    return this.trackService.requestGuestVerifiedCancellation({
      orderNumber: body.orderNumber,
      phone: body.phone,
      verificationToken: body.verificationToken,
      reason: body.reason,
      cartSessionId: session.sessionId,
      ip: getRealClientIp(req),
    })
  }
}
