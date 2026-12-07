import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  adminInviteStaffSchema,
  adminLoginSchema,
  adminSetupBeginSchema,
  adminSetupCompleteSchema,
  adminSetupTokenCheckSchema,
  adminStepUpSchema,
} from '@pressedoils/shared'
import type { Response } from 'express'
import { z } from 'zod'
import { getRealClientIp } from '../common/client-ip'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { PublicAdminRoute, RequireAdminPermissions } from './admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from './admin-auth.guard'
import { AdminAuthService } from './admin-auth.service'
import { AdminSessionService } from './admin-session.service'

const setActiveBodySchema = z.object({ isActive: z.boolean() }).strict()

@ApiTags('admin-auth')
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminAuthController {
  constructor(
    private readonly adminAuthService: AdminAuthService,
    private readonly sessionService: AdminSessionService,
  ) {}

  @Post('auth/setup/verify')
  @HttpCode(200)
  @SkipThrottle()
  @PublicAdminRoute()
  @ApiOperation({
    summary: 'Verify admin onboarding token via POST (uniform 404 on invalid/expired/used)',
  })
  async verifySetup(
    @Body(new ZodValidationPipe(adminSetupTokenCheckSchema)) body: { token: string },
    @Req() req: AdminAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    return this.adminAuthService.verifySetupToken(body.token, getRealClientIp(req))
  }

  @Post('auth/setup/begin')
  @HttpCode(200)
  @SkipThrottle()
  @PublicAdminRoute()
  @ApiOperation({ summary: 'Set Argon2id password and provision TOTP secret for verification' })
  async beginSetup(
    @Body(new ZodValidationPipe(adminSetupBeginSchema)) body: { token: string; password: string },
    @Req() req: AdminAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    return this.adminAuthService.beginSetup({
      token: body.token,
      password: body.password,
      ip: getRealClientIp(req),
    })
  }

  @Post('auth/setup/complete')
  @HttpCode(200)
  @SkipThrottle()
  @PublicAdminRoute()
  @ApiOperation({
    summary: 'Confirm TOTP code, activate admin 2FA, and return one-time recovery codes',
  })
  async completeSetup(
    @Body(new ZodValidationPipe(adminSetupCompleteSchema))
    body: { token: string; password: string; totpCode: string },
    @Req() req: AdminAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    return this.adminAuthService.completeSetup({
      token: body.token,
      password: body.password,
      totpCode: body.totpCode,
      ip: getRealClientIp(req),
    })
  }

  @Post('auth/login')
  @HttpCode(200)
  @SkipThrottle()
  @PublicAdminRoute()
  @ApiOperation({
    summary: 'Admin password + TOTP/backup-code login returning __Host- SameSite=Strict cookie',
  })
  async login(
    @Body(new ZodValidationPipe(adminLoginSchema))
    body: { email: string; password: string; totpOrBackupCode: string },
    @Req() req: AdminAuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    const userAgent =
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined
    return this.adminAuthService.login({
      email: body.email,
      password: body.password,
      totpOrBackupCode: body.totpOrBackupCode,
      ip: getRealClientIp(req),
      userAgent,
      res,
    })
  }

  @Post('auth/logout')
  @HttpCode(200)
  @SkipThrottle()
  @PublicAdminRoute()
  @ApiOperation({ summary: 'Sign out current admin session and clear __Host- admin cookie' })
  async logout(@Req() req: AdminAuthedRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store')
    await this.sessionService.revokeFromRequest(req)
    this.sessionService.clearSessionCookie(res)
    return { loggedOut: true }
  }

  @Get('auth/me')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  @ApiOperation({ summary: 'Return active admin profile, role, and granted permission set' })
  async getMe(@Req() req: AdminAuthedRequest, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store')
    return this.adminAuthService.getMe(req.adminAuth!.adminId, req.adminAuth!.stepUpValidUntil)
  }

  @Post('auth/step-up')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  @ApiOperation({
    summary: 'Verify fresh TOTP/backup code for 10m step-up window on sensitive OWNER actions',
  })
  async stepUp(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminStepUpSchema)) body: { totpOrBackupCode: string },
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store')
    return this.adminAuthService.verifyStepUp({
      adminId: req.adminAuth!.adminId,
      sessionId: req.adminAuth!.sessionId,
      totpOrBackupCode: body.totpOrBackupCode,
    })
  }

  @Get('admins')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only: List admin accounts and 2FA/lockout state' })
  async listAdmins() {
    return this.adminAuthService.listAdmins()
  }

  @Post('admins/invite')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({
    summary: 'OWNER-only (step-up): Invite a new STAFF admin with single-use setup token',
  })
  async inviteStaff(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminInviteStaffSchema)) body: { email: string },
  ) {
    return this.adminAuthService.inviteStaff({
      ownerAdminId: req.adminAuth!.adminId,
      email: body.email,
    })
  }

  @Post('admins/:id/reset-2fa')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): Reset a STAFF admin password & TOTP 2FA' })
  async resetStaff2fa(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) targetAdminId: string,
  ) {
    return this.adminAuthService.resetStaff2fa({
      ownerAdminId: req.adminAuth!.adminId,
      targetAdminId,
    })
  }

  @Patch('admins/:id/active')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): Activate or deactivate a staff admin account' })
  async setAdminActive(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) targetAdminId: string,
    @Body(new ZodValidationPipe(setActiveBodySchema)) body: { isActive: boolean },
  ) {
    return this.adminAuthService.setAdminActive({
      ownerAdminId: req.adminAuth!.adminId,
      targetAdminId,
      isActive: body.isActive,
    })
  }

  @Delete('admins/:id')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({
    summary: 'OWNER-only (step-up): Permanently remove a STAFF admin account and revoke all access',
  })
  async removeStaffAdmin(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) targetAdminId: string,
  ) {
    return this.adminAuthService.removeStaffAdmin({
      ownerAdminId: req.adminAuth!.adminId,
      targetAdminId,
    })
  }

  @Get('sessions')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): List active hashed admin sessions' })
  async listSessions(@Req() req: AdminAuthedRequest) {
    return this.adminAuthService.listActiveSessions(req.adminAuth!.sessionId)
  }

  @Delete('sessions/:id')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.ADMINS_MANAGE)
  @ApiOperation({ summary: 'OWNER-only (step-up): Revoke an active admin session' })
  async revokeSession(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) sessionId: string,
  ) {
    return this.adminAuthService.revokeSession(req.adminAuth!.adminId, sessionId)
  }
}
