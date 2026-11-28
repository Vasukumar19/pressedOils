import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  type AdminUploadPresignDto,
  adminUploadPresignSchema,
} from '@pressedoils/shared'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { RequireAdminPermissions } from './admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from './admin-auth.guard'
import { AdminUploadsService } from './admin-uploads.service'

@ApiTags('admin-uploads')
@Controller('admin/uploads')
@UseGuards(AdminAuthGuard)
export class AdminUploadsController {
  constructor(private readonly uploadsService: AdminUploadsService) {}

  @Post('presign')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.UPLOADS_WRITE)
  @ApiOperation({
    summary: 'Authorize a private quarantine upload for product image or lab PDF',
  })
  async presign(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminUploadPresignSchema)) body: AdminUploadPresignDto,
  ) {
    return this.uploadsService.createPresignedUpload(req.adminAuth!.adminId, body)
  }

  @Put(':id/quarantine')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.UPLOADS_WRITE)
  @ApiOperation({ summary: 'Dev-only local quarantine PUT receiver (blocked in production)' })
  async uploadLocalQuarantine(
    @Param('id', new ParseUUIDPipe()) assetId: string,
    @Req() req: AdminAuthedRequest,
  ) {
    const rawBody = (req as AdminAuthedRequest & { rawBody?: Buffer }).rawBody ?? req.body
    const buf = Buffer.isBuffer(rawBody)
      ? rawBody
      : rawBody instanceof Uint8Array
        ? Buffer.from(rawBody)
        : null
    if (!buf || buf.byteLength === 0) {
      throw new BadRequestException('Binary upload body is required')
    }
    return this.uploadsService.saveLocalQuarantineBytes(assetId, buf)
  }

  @Post(':id/finalise')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.UPLOADS_WRITE)
  @ApiOperation({
    summary:
      'Verify magic bytes, strip image EXIF/GPS and generate WebP sizes or verify PDF, then promote to public CDN key',
  })
  async finalise(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) assetId: string,
  ) {
    return this.uploadsService.finaliseUpload(req.adminAuth!.adminId, assetId)
  }
}
