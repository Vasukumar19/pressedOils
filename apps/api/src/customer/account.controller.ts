import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  type AccountOverviewResponseDto,
  type CancelRequestDto,
  cancelRequestSchema,
  type CancelRequestResponseDto,
  type CustomerAddressDto,
  type CustomerProfileDto,
  createVerifiedReviewSchema,
  type CreateVerifiedReviewDto,
  type DpdpActionRequestDto,
  dpdpActionRequestSchema,
  type DpdpDeleteResponseDto,
  type DpdpExportResponseDto,
  type OrderDetailResponseDto,
  orderNumberSchema,
  type SaveCustomerAddressDto,
  saveCustomerAddressSchema,
  type UpdateCustomerProfileDto,
  updateCustomerProfileSchema,
  updateVerifiedReviewSchema,
  type UpdateVerifiedReviewDto,
} from '@pressedoils/shared'
import type { Response } from 'express'
import { CartSessionService } from '../cart/cart-session.service'
import { getRealClientIp } from '../common/client-ip'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { TrustService } from '../trust/trust.service'
import { CustomerAccountService } from './customer-account.service'
import { CustomerAuthGuard, type CustomerAuthedRequest } from './customer-auth.guard'
import { CustomerSessionService } from './customer-session.service'
import { CsrfOriginGuard } from './csrf-origin.guard'

@ApiTags('account')
@Controller('account')
@UseGuards(CsrfOriginGuard, CustomerAuthGuard)
export class AccountController {
  constructor(
    private readonly customerAccountService: CustomerAccountService,
    private readonly customerSessionService: CustomerSessionService,
    private readonly cartSessionService: CartSessionService,
    private readonly trustService: TrustService,
  ) {}

  @Get('me')
  @SkipThrottle()
  @ApiOperation({
    summary: 'Get authenticated customer profile, saved addresses, and order history',
  })
  async getMe(
    @Req() req: CustomerAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AccountOverviewResponseDto> {
    res.setHeader('Cache-Control', 'no-store')
    return this.customerAccountService.getAccountOverview(req.customerAuth!.customerId)
  }

  @Patch('profile')
  @SkipThrottle()
  @ApiOperation({
    summary: 'Update customer name or optional email (resetting email verification until verified)',
  })
  async updateProfile(
    @Req() req: CustomerAuthedRequest,
    @Body(new ZodValidationPipe(updateCustomerProfileSchema)) body: UpdateCustomerProfileDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CustomerProfileDto> {
    res.setHeader('Cache-Control', 'no-store')
    return this.customerAccountService.updateProfile(req.customerAuth!.customerId, body)
  }

  @Post('addresses')
  @SkipThrottle()
  @ApiOperation({ summary: 'Create a saved delivery address' })
  async createAddress(
    @Req() req: CustomerAuthedRequest,
    @Body(new ZodValidationPipe(saveCustomerAddressSchema)) body: SaveCustomerAddressDto,
  ): Promise<CustomerAddressDto> {
    return this.customerAccountService.createAddress(req.customerAuth!.customerId, body)
  }

  @Patch('addresses/:id')
  @SkipThrottle()
  @ApiOperation({ summary: 'Update a saved delivery address belonging to signed-in customer' })
  async updateAddress(
    @Req() req: CustomerAuthedRequest,
    @Param('id', new ParseUUIDPipe()) addressId: string,
    @Body(new ZodValidationPipe(saveCustomerAddressSchema)) body: SaveCustomerAddressDto,
  ): Promise<CustomerAddressDto> {
    return this.customerAccountService.updateAddress(req.customerAuth!.customerId, addressId, body)
  }

  @Delete('addresses/:id')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({ summary: 'Delete a saved delivery address belonging to signed-in customer' })
  async deleteAddress(
    @Req() req: CustomerAuthedRequest,
    @Param('id', new ParseUUIDPipe()) addressId: string,
  ): Promise<{ deleted: true }> {
    return this.customerAccountService.deleteAddress(req.customerAuth!.customerId, addressId)
  }

  @Get('orders/:orderNumber')
  @SkipThrottle()
  @ApiOperation({
    summary: 'Get full order detail and printable non-tax-invoice summary for signed-in customer',
  })
  async getOrderDetail(
    @Req() req: CustomerAuthedRequest,
    @Param('orderNumber', new ZodValidationPipe(orderNumberSchema)) orderNumber: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OrderDetailResponseDto> {
    res.setHeader('Cache-Control', 'no-store')
    return this.customerAccountService.getCustomerOrderDetail(
      req.customerAuth!.customerId,
      orderNumber,
    )
  }

  @Post('orders/:orderNumber/cancel-request')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'Record customer cancellation request for an unshipped order and notify owner via operational alert',
  })
  async requestCancel(
    @Req() req: CustomerAuthedRequest,
    @Param('orderNumber', new ZodValidationPipe(orderNumberSchema)) orderNumber: string,
    @Body(new ZodValidationPipe(cancelRequestSchema)) body: CancelRequestDto,
  ): Promise<CancelRequestResponseDto> {
    return this.customerAccountService.requestOrderCancellation({
      customerId: req.customerAuth!.customerId,
      orderNumber,
      dto: body,
      ip: getRealClientIp(req),
    })
  }

  @Post('dpdp/export')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary: 'Direct DPDP personal data JSON download (requires fresh DPDP_EXPORT OTP)',
  })
  @ApiResponse({ status: 200, description: 'Personal data export payload' })
  async exportData(
    @Req() req: CustomerAuthedRequest,
    @Headers('x-cart-session') sessionTokenHeader: string | undefined,
    @Body(new ZodValidationPipe(dpdpActionRequestSchema)) body: DpdpActionRequestDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DpdpExportResponseDto> {
    const session = this.cartSessionService.resolveOrCreateSession(sessionTokenHeader)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Disposition', 'attachment; filename="pressedoils-dpdp-export.json"')
    res.setHeader('X-Cart-Session', session.token)
    return this.customerAccountService.exportCustomerData({
      customerId: req.customerAuth!.customerId,
      dto: body,
      cartSessionId: session.sessionId,
    })
  }

  @Post('dpdp/delete')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({
    summary:
      'DPDP account deletion (requires fresh DPDP_DELETE OTP; blocks while orders or refunds remain open)',
  })
  async deleteAccount(
    @Req() req: CustomerAuthedRequest,
    @Headers('x-cart-session') sessionTokenHeader: string | undefined,
    @Body(new ZodValidationPipe(dpdpActionRequestSchema)) body: DpdpActionRequestDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DpdpDeleteResponseDto> {
    const session = this.cartSessionService.resolveOrCreateSession(sessionTokenHeader)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Cart-Session', session.token)
    const outcome = await this.customerAccountService.deleteCustomerAccount({
      customerId: req.customerAuth!.customerId,
      dto: body,
      cartSessionId: session.sessionId,
    })
    this.customerSessionService.clearSessionCookie(res)
    return outcome
  }

  @Get('orders/:orderNumber/reviews')
  @SkipThrottle()
  @ApiOperation({
    summary: 'List verified-buyer review eligibility for all items in a customer order',
  })
  async getOrderReviews(
    @Req() req: CustomerAuthedRequest,
    @Param('orderNumber', new ZodValidationPipe(orderNumberSchema)) orderNumber: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store')
    return this.trustService.getCustomerOrderReviews(req.customerAuth!.customerId, orderNumber)
  }

  @Post('reviews')
  @HttpCode(201)
  @SkipThrottle()
  @ApiOperation({ summary: 'Submit a verified-buyer review for a delivered/picked-up order item' })
  async createReview(
    @Req() req: CustomerAuthedRequest,
    @Body(new ZodValidationPipe(createVerifiedReviewSchema)) body: CreateVerifiedReviewDto,
  ) {
    return this.trustService.createVerifiedReview(
      req.customerAuth!.customerId,
      body,
      getRealClientIp(req),
    )
  }

  @Patch('reviews/:id')
  @HttpCode(200)
  @SkipThrottle()
  @ApiOperation({ summary: 'Edit a submitted review within the 14-day edit window' })
  async updateReview(
    @Req() req: CustomerAuthedRequest,
    @Param('id', new ParseUUIDPipe()) reviewId: string,
    @Body(new ZodValidationPipe(updateVerifiedReviewSchema)) body: UpdateVerifiedReviewDto,
  ) {
    return this.trustService.updateVerifiedReview(
      req.customerAuth!.customerId,
      reviewId,
      body,
      getRealClientIp(req),
    )
  }
}
