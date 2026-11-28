import { Body, Controller, Headers, Patch, Req, UseGuards } from '@nestjs/common'
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  ownerUpdateSettingsSchema,
  type OwnerUpdateSettingsDto,
  type PublicSettingsResponseDto,
} from '@pressedoils/shared'
import { RequireAdminPermissions } from '../admin/admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from '../admin/admin-auth.guard'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { OwnerSettingsService } from './owner-settings.service'

@ApiTags('admin-settings')
@Controller('admin/settings')
@UseGuards(AdminAuthGuard)
export class AdminSettingsController {
  constructor(private readonly ownerSettingsService: OwnerSettingsService) {}

  @Patch()
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.SETTINGS_MANAGE)
  @ApiOperation({
    summary:
      'OWNER-only (step-up): Update store settings (shipping, COD, pickup, tax display, legal approval, DPDP)',
  })
  @ApiResponse({ status: 200, description: 'Updated public settings snapshot (audit logged)' })
  @ApiResponse({
    status: 403,
    description: 'Forbidden: requires OWNER permission + fresh 2FA step-up',
  })
  async updateSettings(
    @Req() req: AdminAuthedRequest,
    @Headers('x-admin-email') email: string | undefined,
    @Body(new ZodValidationPipe(ownerUpdateSettingsSchema)) body: OwnerUpdateSettingsDto,
  ): Promise<PublicSettingsResponseDto> {
    return this.ownerSettingsService.updateOwnerSettings(req.adminAuth?.email ?? email ?? '', body)
  }
}
