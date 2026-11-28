import { Body, Controller, Headers, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common'
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  type AuthOtpVerifyResponseDto,
  type OtpSendRequestDto,
  otpSendRequestSchema,
  type OtpSendResponseDto,
  type OtpVerifyRequestDto,
  otpVerifyRequestSchema,
} from '@pressedoils/shared'
import type { Request, Response } from 'express'
import { CartSessionService } from '../cart/cart-session.service'
import { getRealClientIp } from '../common/client-ip'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { OtpService } from '../otp/otp.service'
import { CustomerAccountService } from './customer-account.service'
import { CustomerAuthGuard, type CustomerAuthedRequest } from './customer-auth.guard'
import { CustomerSessionService } from './customer-session.service'
import { CsrfOriginGuard } from './csrf-origin.guard'

@ApiTags('auth')
@Controller('auth')
@UseGuards(CsrfOriginGuard)
export class AuthController {
  constructor(
    private readonly otpService: OtpService,
    private readonly customerAccountService: CustomerAccountService,
    private readonly customerSessionService: CustomerSessionService,
    private readonly cartSessionService: CartSessionService,
  ) {}

  @Post('otp/send')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Send a 6-digit Indian mobile OTP for passwordless sign-in, COD verification, order tracking, pickup reissue, or DPDP self-service',
  })
  @ApiHeader({ name: 'x-cart-session', required: false })
  @ApiResponse({ status: 200, description: 'OTP issued cleanly' })
  @ApiResponse({ status: 400, description: 'Invalid Indian mobile or CAPTCHA required' })
  @ApiResponse({ status: 429, description: 'Cooldown or hourly limit exceeded' })
  async sendOtp(
    @Body(new ZodValidationPipe(otpSendRequestSchema)) body: OtpSendRequestDto,
    @Headers('x-cart-session') sessionTokenHeader: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OtpSendResponseDto> {
    const ip = getRealClientIp(req)
    const session = this.cartSessionService.resolveOrCreateSession(sessionTokenHeader)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('X-Cart-Session', session.token)
    return this.otpService.sendOtp(body, { ip, sessionId: session.sessionId })
  }

  @Post('otp/verify')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Verify mobile OTP, auto-create/sign-in customer account via HttpOnly __Host- cookie, and attach guest orders for that phone',
  })
  @ApiHeader({ name: 'x-cart-session', required: false })
  @ApiResponse({ status: 200, description: 'Signed in; __Host-pressedoils_session cookie issued' })
  async verifyOtpAndLogin(
    @Body(new ZodValidationPipe(otpVerifyRequestSchema)) body: OtpVerifyRequestDto,
    @Headers('x-cart-session') sessionTokenHeader: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthOtpVerifyResponseDto> {
    const ip = getRealClientIp(req)
    const session = this.cartSessionService.resolveOrCreateSession(sessionTokenHeader)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Pragma', 'no-cache')
    res.setHeader('X-Cart-Session', session.token)
    const userAgent =
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined

    return this.customerAccountService.verifyOtpAndSignIn({
      dto: body,
      ip,
      cartSessionId: session.sessionId,
      userAgent,
      res,
    })
  }

  @Post('logout')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({ summary: 'Revoke current customer session and clear __Host- cookie' })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ loggedOut: true }> {
    res.setHeader('Cache-Control', 'no-store')
    await this.customerSessionService.revokeFromRequest(req)
    this.customerSessionService.clearSessionCookie(res)
    return { loggedOut: true }
  }

  @Post('logout-all')
  @HttpCode(200)
  @SkipThrottle()
  @UseGuards(CustomerAuthGuard)
  @ApiOperation({
    summary: 'Revoke all active login sessions for this customer across all devices',
  })
  async logoutAll(
    @Req() req: CustomerAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ loggedOutAll: true }> {
    res.setHeader('Cache-Control', 'no-store')
    if (req.customerAuth) {
      await this.customerSessionService.revokeAllForCustomer(req.customerAuth.customerId)
    }
    this.customerSessionService.clearSessionCookie(res)
    return { loggedOutAll: true }
  }
}
