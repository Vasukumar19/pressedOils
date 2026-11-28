import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  adminAuditLogsQuerySchema,
  adminOrdersQuerySchema,
  adminSaveCouponSchema,
  adminSavePickupLocationSchema,
  adminSavePincodeSchema,
  adminStaffCancelRequestSchema,
  adminUpdateCouponSchema,
} from '@pressedoils/shared'
import type { Response } from 'express'
import { z } from 'zod'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { RequireAdminPermissions } from './admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from './admin-auth.guard'
import { AdminOpsService } from './admin-ops.service'

const pickupPatchSchema = adminSavePickupLocationSchema.partial()

@ApiTags('admin-ops')
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminOpsController {
  constructor(private readonly opsService: AdminOpsService) {}

  @Get('overview')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  @ApiOperation({
    summary: 'Operational KPIs, low-stock variants, flagged adjustments, and role-scoped revenue',
  })
  async overview(@Req() req: AdminAuthedRequest) {
    return this.opsService.getOverview(req.adminAuth!.role)
  }

  @Get('orders')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_READ)
  @ApiOperation({
    summary: 'Paginated order queue (masks phone in list views & excludes totals for STAFF)',
  })
  async listOrders(
    @Req() req: AdminAuthedRequest,
    @Query(new ZodValidationPipe(adminOrdersQuerySchema))
    query: z.infer<typeof adminOrdersQuerySchema>,
  ) {
    return this.opsService.listOrders(req.adminAuth!.role, query)
  }

  @Get('orders/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_READ)
  @ApiOperation({ summary: 'Order fulfilment detail (redacts revenue/export fields for STAFF)' })
  async getOrder(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) orderId: string,
  ) {
    return this.opsService.getOrderDetail(req.adminAuth!.role, orderId)
  }

  @Post('orders/:id/request-cancel')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ORDERS_REQUEST_CANCEL)
  @ApiOperation({
    summary: 'STAFF/OWNER: Log cancellation request for unshipped order and alert OWNER',
  })
  async requestCancel(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) orderId: string,
    @Body(new ZodValidationPipe(adminStaffCancelRequestSchema)) body: { reason: string },
  ) {
    return this.opsService.staffRequestCancellation(req.adminAuth!, orderId, body.reason)
  }

  @Get('coupons')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.COUPONS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only: List discount coupons' })
  async listCoupons() {
    return this.opsService.listCoupons()
  }

  @Post('coupons')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.COUPONS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only: Create discount coupon' })
  async createCoupon(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminSaveCouponSchema)) body: z.infer<typeof adminSaveCouponSchema>,
  ) {
    return this.opsService.createCoupon(req.adminAuth!.adminId, body)
  }

  @Patch('coupons/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.COUPONS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only: Update or toggle coupon' })
  async updateCoupon(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) couponId: string,
    @Body(new ZodValidationPipe(adminUpdateCouponSchema))
    body: z.infer<typeof adminUpdateCouponSchema>,
  ) {
    return this.opsService.updateCoupon(req.adminAuth!.adminId, couponId, body)
  }

  @Get('pincodes')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PINCODES_MANAGE)
  @ApiOperation({ summary: 'OWNER-only: List serviceable pincodes' })
  async listPincodes() {
    return this.opsService.listPincodes()
  }

  @Put('pincodes')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PINCODES_MANAGE)
  @ApiOperation({ summary: 'OWNER-only: Create or update serviceable pincode & COD eligibility' })
  async upsertPincode(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminSavePincodeSchema))
    body: z.infer<typeof adminSavePincodeSchema>,
  ) {
    return this.opsService.upsertPincode(req.adminAuth!.adminId, body)
  }

  @Get('pickup-locations')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): List store pickup locations' })
  async listPickupLocations() {
    return this.opsService.listPickupLocations()
  }

  @Post('pickup-locations')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): Create real store pickup location' })
  async createPickupLocation(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminSavePickupLocationSchema))
    body: z.infer<typeof adminSavePickupLocationSchema>,
  ) {
    return this.opsService.createPickupLocation(req.adminAuth!.adminId, body)
  }

  @Patch('pickup-locations/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): Update or toggle pickup location' })
  async updatePickupLocation(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) locationId: string,
    @Body(new ZodValidationPipe(pickupPatchSchema)) body: z.infer<typeof pickupPatchSchema>,
  ) {
    return this.opsService.updatePickupLocation(req.adminAuth!.adminId, locationId, body)
  }

  @Get('settings/snapshot')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({
    summary: 'OWNER-only (step-up): Inspect store, GST, legal, shipping, COD & DPDP settings',
  })
  async settingsSnapshot() {
    return this.opsService.getOwnerSettingsSnapshot()
  }

  @Get('audit-logs')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.AUDIT_LOGS_READ)
  @ApiOperation({ summary: 'OWNER-only: Read append-only admin audit trail' })
  async listAuditLogs(
    @Query(new ZodValidationPipe(adminAuditLogsQuerySchema))
    query: z.infer<typeof adminAuditLogsQuerySchema>,
  ) {
    return this.opsService.listAuditLogs(query)
  }

  @Get('customers/export')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.CUSTOMERS_EXPORT)
  @ApiOperation({ summary: 'OWNER-only (step-up): Export non-deleted customer CSV' })
  async exportCustomers(@Req() req: AdminAuthedRequest, @Res() res: Response) {
    const csv = await this.opsService.exportCustomersCsv(req.adminAuth!.adminId)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', 'attachment; filename="pressedoils-customers.csv"')
    res.setHeader('Cache-Control', 'no-store')
    res.send(csv)
  }
}
