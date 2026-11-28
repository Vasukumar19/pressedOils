import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  type AdminCancelOrderDto,
  adminCancelOrderSchema,
  type AdminCancelOrderResponseDto,
  type AdminConfirmOrderDto,
  adminConfirmOrderSchema,
  type AdminOrderTransitionResponseDto,
  type AdminPackOrderDto,
  adminPackOrderSchema,
  type AdminPickupCompleteDto,
  adminPickupCompleteSchema,
  type AdminRefundOrderDto,
  adminRefundOrderSchema,
  type AdminRefundOrderResponseDto,
  type AdminReturnStockDto,
  adminReturnStockSchema,
  type AdminReturnStockResponseDto,
  type AdminShipOrderDto,
  adminShipOrderSchema,
} from '@pressedoils/shared'
import { RequireAdminPermissions } from '../admin/admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from '../admin/admin-auth.guard'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { OrdersService } from './orders.service'

@ApiTags('admin-orders')
@Controller('admin/orders')
@UseGuards(AdminAuthGuard)
export class AdminOrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post(':id/confirm')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({ summary: 'Transition a PAID or COD_PENDING order to CONFIRMED' })
  @ApiResponse({ status: 200, description: 'Order confirmed cleanly' })
  async confirmOrder(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminConfirmOrderSchema.default({}))) body: AdminConfirmOrderDto,
  ) {
    return this.ordersService.confirmOrder(orderId, req.adminAuth?.email ?? email, body)
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_CANCEL)
  @ApiOperation({
    summary:
      'OWNER-only (step-up): Cancel an unshipped order, restore stock ONCE, write AuditLog, and initiate refund',
  })
  @ApiResponse({ status: 200, description: 'Order cancelled and stock restored cleanly' })
  @ApiResponse({ status: 409, description: 'Order already cancelled; double-restock prevented' })
  async cancelOrder(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminCancelOrderSchema)) body: AdminCancelOrderDto,
  ): Promise<AdminCancelOrderResponseDto> {
    return this.ordersService.cancelOrder(orderId, req.adminAuth?.email ?? email, body)
  }

  @Post(':id/refund')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_REFUND)
  @ApiOperation({
    summary: 'OWNER-only (step-up): Initiate full or partial Razorpay refund with Idempotency-Key',
  })
  @ApiHeader({ name: 'idempotency-key', required: true })
  @ApiResponse({ status: 200, description: 'Refund initiated (or idempotent replay)' })
  async refundOrder(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(adminRefundOrderSchema)) body: AdminRefundOrderDto,
  ): Promise<AdminRefundOrderResponseDto> {
    return this.ordersService.refundOrder(
      orderId,
      req.adminAuth?.email ?? email,
      idempotencyKey,
      body,
    )
  }

  @Post(':id/return-stock')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({
    summary:
      'Record inspected physical return stock (sealed restock vs damaged write-off) on post-shipment orders',
  })
  @ApiResponse({ status: 200, description: 'Return stock inspection recorded cleanly' })
  async returnOrderStock(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminReturnStockSchema)) body: AdminReturnStockDto,
  ): Promise<AdminReturnStockResponseDto> {
    return this.ordersService.returnOrderStock(orderId, req.adminAuth?.email ?? email, body)
  }

  @Post(':id/pack')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({ summary: 'Transition CONFIRMED order to PACKED and notify customer' })
  async packOrder(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminPackOrderSchema.default({}))) body: AdminPackOrderDto,
  ): Promise<AdminOrderTransitionResponseDto> {
    return this.ordersService.packOrder(orderId, req.adminAuth?.email ?? email, body)
  }

  @Post(':id/ship')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({ summary: 'Transition PACKED delivery order to SHIPPED with tracking URL' })
  async shipOrder(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminShipOrderSchema.default({}))) body: AdminShipOrderDto,
  ): Promise<AdminOrderTransitionResponseDto> {
    return this.ordersService.shipOrder(orderId, req.adminAuth?.email ?? email, body)
  }

  @Post(':id/ready-for-pickup')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({
    summary:
      'Transition PACKED pickup order to READY_FOR_PICKUP, generate 6-digit pickup code, and send SMS/email',
  })
  async readyForPickup(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
  ): Promise<AdminOrderTransitionResponseDto> {
    return this.ordersService.markReadyForPickup(orderId, req.adminAuth?.email ?? email)
  }

  @Post(':id/deliver')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({ summary: 'Transition SHIPPED order to DELIVERED and notify customer' })
  async deliverOrder(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
  ): Promise<AdminOrderTransitionResponseDto> {
    return this.ordersService.markDelivered(orderId, req.adminAuth?.email ?? email)
  }

  @Post(':id/pickup-complete')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_FULFIL)
  @ApiOperation({
    summary:
      'Complete store pickup (verifies 6-digit code or order number + photo ID fallback) and notify customer',
  })
  async pickupComplete(
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminPickupCompleteSchema)) body: AdminPickupCompleteDto,
  ): Promise<AdminOrderTransitionResponseDto> {
    return this.ordersService.completeStorePickup(orderId, req.adminAuth?.email ?? email, body)
  }
}
