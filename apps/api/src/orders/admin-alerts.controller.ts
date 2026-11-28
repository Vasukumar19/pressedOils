import { Body, Controller, Headers, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  type AdminTestAlertDto,
  adminTestAlertSchema,
  type AdminTestAlertResponseDto,
} from '@pressedoils/shared'
import { RequireAdminPermissions } from '../admin/admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from '../admin/admin-auth.guard'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { OrdersService } from './orders.service'

@ApiTags('admin-orders')
@Controller('admin/alerts')
@UseGuards(AdminAuthGuard)
export class AdminAlertsController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post('test')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ALERTS_MANAGE)
  @ApiOperation({
    summary:
      'OWNER-only: Send a staging test alert across logs, Sentry, external uptime webhook, owner email, and SMS',
  })
  @ApiResponse({ status: 200, description: 'Test alert dispatched across configured channels' })
  async sendTestAlert(
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(adminTestAlertSchema.default({}))) body: AdminTestAlertDto,
  ): Promise<AdminTestAlertResponseDto> {
    return this.ordersService.triggerTestOwnerAlert(req.adminAuth?.email ?? email, body)
  }
}
