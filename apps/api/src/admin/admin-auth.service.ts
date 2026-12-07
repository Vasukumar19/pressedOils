import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common'
import { AdminRole as PrismaAdminRole } from '@prisma/client'
import {
  ADMIN_ROLE,
  ADMIN_SESSION_CONSTANTS,
  type AdminProfileDto,
  adminProfileDtoSchema,
  type AdminRole,
  ALERT_SEVERITY,
  getPermissionsForRole,
  validateStrongAdminPassword,
} from '@pressedoils/shared'
import type { Response } from 'express'
import { env } from '../env'
import { EMAIL_TRANSPORT, type EmailTransport } from '../notifications/notification.types'
import { buildAdminSetupEmailTemplate } from '../notifications/templates/notification-templates'
import { PrismaService } from '../prisma/prisma.service'
import { OpsAlertService } from '../queue/ops-alert.service'
import { ResilientThrottlerStorage } from '../redis/resilient-throttler.storage'
import { SettingsService } from '../settings/settings.service'
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  generateBackupRecoveryCodes,
  generateRandomToken,
  generateTotpSecretBase32,
  getAdminInviteSecret,
  hashAdminPassword,
  hashBackupCode,
  hmacDigestHex,
  verifyAdminPassword,
  verifyTotpCodeWithReplayGuard,
} from './admin-crypto.util'
import { AdminSessionService } from './admin-session.service'

const GENERIC_LOGIN_ERROR = 'Invalid credentials or verification code.'
const SETUP_NOT_FOUND_MESSAGE = 'Not found'

@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger(AdminAuthService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionService: AdminSessionService,
    private readonly opsAlertService: OpsAlertService,
    private readonly throttlerStorage: ResilientThrottlerStorage,
    @Optional() @Inject(EMAIL_TRANSPORT) private readonly emailTransport?: EmailTransport,
    @Optional() private readonly settingsService?: SettingsService,
  ) {}

  private async sendStaffSetupEmail(input: {
    email: string
    setupToken: string
    kind: 'INVITE' | 'RESET_2FA'
  }): Promise<{ emailSent: boolean; emailError: string | null }> {
    if (!this.emailTransport) {
      return { emailSent: false, emailError: 'Email transport is not configured' }
    }
    try {
      const origin = (env.ADMIN_ORIGIN || 'http://localhost:3001').replace(/\/+$/, '')
      const setupUrl = `${origin}/setup#${input.setupToken}`
      const store = await this.settingsService?.getPublicSettings().catch(() => null)
      const template = buildAdminSetupEmailTemplate({
        kind: input.kind,
        brandName: store?.brandName || '[YOUR BRAND]',
        staffEmail: input.email,
        setupUrl,
        expiresHours: ADMIN_SESSION_CONSTANTS.STAFF_INVITE_TTL_HOURS,
        supportEmail: store?.supportEmail || 'support@example.com',
        supportPhone: store?.supportPhone || 'N/A',
      })
      const result = await this.emailTransport.send({
        to: input.email,
        subject: template.emailSubject,
        html: template.emailHtml,
        text: template.emailText,
        tags: [{ name: 'category', value: 'admin-setup' }],
      })
      if (!result.ok) {
        this.logger.warn({
          event: 'ADMIN_SETUP_EMAIL_FAILED',
          kind: input.kind,
          provider: result.provider,
        })
        return {
          emailSent: false,
          emailError: result.error ?? 'Failed to deliver setup email',
        }
      }
      return { emailSent: true, emailError: null }
    } catch (error) {
      this.logger.warn({ event: 'ADMIN_SETUP_EMAIL_ERROR', kind: input.kind })
      return {
        emailSent: false,
        emailError: error instanceof Error ? error.message : 'Failed to deliver setup email',
      }
    }
  }

  private hashInviteToken(rawToken: string): string {
    return hmacDigestHex(getAdminInviteSecret(), 'admin-invite', rawToken)
  }

  private async enforceSetupRateLimit(ip: string): Promise<void> {
    const rate = await this.throttlerStorage.increment(
      `admin-setup:${ip}`,
      900_000,
      20,
      900_000,
      'admin-setup-15m',
    )
    if (rate.totalHits > 20 || rate.isBlocked) {
      throw new HttpException(
        'Too many requests. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
  }

  private async resolveValidInvite(rawToken: string) {
    const tokenHash = this.hashInviteToken(rawToken)
    const invite = await this.prisma.adminInvite.findUnique({
      where: { token_hash: tokenHash },
      include: { admin: true },
    })
    const now = new Date()
    if (
      !invite ||
      invite.consumed_at !== null ||
      invite.expires_at <= now ||
      !invite.admin.is_active
    ) {
      throw new NotFoundException(SETUP_NOT_FOUND_MESSAGE)
    }
    return invite
  }

  async createInviteTokenForAdmin(input: {
    adminId: string
    role: AdminRole
    createdByAdminId?: string
  }): Promise<{ rawToken: string; expiresAt: Date }> {
    const rawToken = generateRandomToken(32)
    const tokenHash = this.hashInviteToken(rawToken)
    const ttlHours =
      input.role === ADMIN_ROLE.OWNER
        ? ADMIN_SESSION_CONSTANTS.OWNER_INVITE_TTL_HOURS
        : ADMIN_SESSION_CONSTANTS.STAFF_INVITE_TTL_HOURS
    const expiresAt = new Date(Date.now() + ttlHours * 3_600_000)

    await this.prisma.$transaction(async (tx) => {
      await tx.adminInvite.updateMany({
        where: { admin_id: input.adminId, consumed_at: null },
        data: { consumed_at: new Date() },
      })
      await tx.adminInvite.create({
        data: {
          admin_id: input.adminId,
          token_hash: tokenHash,
          expires_at: expiresAt,
          created_by_admin_id: input.createdByAdminId ?? null,
        },
      })
    })

    return { rawToken, expiresAt }
  }

  async verifySetupToken(
    rawToken: string,
    ip: string,
  ): Promise<{ email: string; role: AdminRole }> {
    await this.enforceSetupRateLimit(ip)
    const invite = await this.resolveValidInvite(rawToken)
    return {
      email: invite.admin.email,
      role: invite.admin.role as AdminRole,
    }
  }

  async beginSetup(input: {
    token: string
    password: string
    ip: string
  }): Promise<{ email: string; role: AdminRole; otpauthUri: string; secretBase32: string }> {
    await this.enforceSetupRateLimit(input.ip)
    const passwordErr = validateStrongAdminPassword(input.password)
    if (passwordErr) {
      throw new BadRequestException(passwordErr)
    }

    const invite = await this.resolveValidInvite(input.token)
    const passwordHash = await hashAdminPassword(input.password)
    const secretBase32 = generateTotpSecretBase32()
    const totpSecretEnc = encryptTotpSecret(secretBase32)

    await this.prisma.admin.update({
      where: { id: invite.admin.id },
      data: {
        password_hash: passwordHash,
        totp_secret_enc: totpSecretEnc,
        totp_enabled_at: null,
        must_set_password: true,
      },
    })

    return {
      email: invite.admin.email,
      role: invite.admin.role as AdminRole,
      otpauthUri: buildOtpAuthUri({
        email: invite.admin.email,
        secretBase32,
      }),
      secretBase32,
    }
  }

  async completeSetup(input: {
    token: string
    password: string
    totpCode: string
    ip: string
  }): Promise<{ setupComplete: true; email: string; recoveryCodes: string[] }> {
    await this.enforceSetupRateLimit(input.ip)
    const invite = await this.resolveValidInvite(input.token)
    const admin = invite.admin

    if (!admin.password_hash || !admin.totp_secret_enc) {
      throw new BadRequestException('Please start onboarding step 1 before verifying TOTP.')
    }

    const passwordMatches = await verifyAdminPassword(admin.password_hash, input.password)
    if (!passwordMatches) {
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    const secretBase32 = decryptTotpSecret(admin.totp_secret_enc)
    const totpCheck = verifyTotpCodeWithReplayGuard({
      secretBase32,
      code: input.totpCode,
      lastUsedStep: admin.totp_last_used_step,
    })
    if (!totpCheck.valid || totpCheck.matchedStep === null) {
      throw new UnauthorizedException('Invalid 6-digit authenticator code.')
    }

    const recoveryCodes = generateBackupRecoveryCodes(ADMIN_SESSION_CONSTANTS.BACKUP_CODE_COUNT)
    const now = new Date()

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.adminInvite.updateMany({
        where: { id: invite.id, consumed_at: null },
        data: { consumed_at: now },
      })
      if (claimed.count !== 1) {
        throw new NotFoundException(SETUP_NOT_FOUND_MESSAGE)
      }

      await tx.adminBackupCode.deleteMany({ where: { admin_id: admin.id } })
      await tx.adminBackupCode.createMany({
        data: recoveryCodes.map((code) => ({
          admin_id: admin.id,
          code_hash: hashBackupCode(code),
        })),
      })

      await tx.admin.update({
        where: { id: admin.id },
        data: {
          must_set_password: false,
          totp_enabled_at: now,
          totp_last_used_step: totpCheck.matchedStep,
          failed_login_attempts: 0,
          locked_until: null,
        },
      })

      await tx.auditLog.create({
        data: {
          admin_id: admin.id,
          action: 'ADMIN_SETUP_COMPLETED',
          entity: 'Admin',
          entity_id: admin.id,
          after: {
            email: admin.email,
            role: admin.role,
            totpEnabled: true,
            backupCodesCount: recoveryCodes.length,
          },
        },
      })
    })

    return {
      setupComplete: true,
      email: admin.email,
      recoveryCodes,
    }
  }

  private async verifySecondFactor(
    admin: {
      id: string
      totp_secret_enc: string | null
      totp_last_used_step: number | null
    },
    codeInput: string,
  ): Promise<{ usedTotpStep: number | null; usedBackupCodeId: string | null }> {
    const trimmed = codeInput.trim()
    if (/^\d{6}$/.test(trimmed) && admin.totp_secret_enc) {
      const secretBase32 = decryptTotpSecret(admin.totp_secret_enc)
      const result = verifyTotpCodeWithReplayGuard({
        secretBase32,
        code: trimmed,
        lastUsedStep: admin.totp_last_used_step,
      })
      if (result.valid && result.matchedStep !== null) {
        return { usedTotpStep: result.matchedStep, usedBackupCodeId: null }
      }
    }

    const digest = hashBackupCode(trimmed)
    const backup = await this.prisma.adminBackupCode.findFirst({
      where: {
        admin_id: admin.id,
        code_hash: digest,
        used_at: null,
      },
      select: { id: true },
    })
    if (backup) {
      return { usedTotpStep: null, usedBackupCodeId: backup.id }
    }

    throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
  }

  private async recordFailedLoginAttempt(admin: {
    id: string
    role: string
    failed_login_attempts: number
  }) {
    const nextAttempts = admin.failed_login_attempts + 1
    let lockedUntil: Date | null = null
    if (nextAttempts >= ADMIN_SESSION_CONSTANTS.MAX_FAILED_LOGIN_ATTEMPTS) {
      const exponent = Math.min(4, nextAttempts - ADMIN_SESSION_CONSTANTS.MAX_FAILED_LOGIN_ATTEMPTS)
      const lockMinutes = 5 * 2 ** exponent
      lockedUntil = new Date(Date.now() + lockMinutes * 60_000)

      await this.opsAlertService.alertCritical({
        alertKey: `admin-login-lockout-${admin.id}`,
        severity: ALERT_SEVERITY.CRITICAL,
        message: `Admin account (${admin.role}) temporarily locked after ${nextAttempts} failed login attempts.`,
        details: { adminId: admin.id, failedAttempts: nextAttempts },
      })
    }

    await this.prisma.admin.update({
      where: { id: admin.id },
      data: {
        failed_login_attempts: nextAttempts,
        ...(lockedUntil ? { locked_until: lockedUntil } : {}),
      },
    })
  }

  async login(input: {
    email: string
    password: string
    totpOrBackupCode: string
    ip: string
    userAgent?: string
    res: Response
  }): Promise<AdminProfileDto> {
    const normalizedEmail = input.email.trim().toLowerCase()

    const ipRate = await this.throttlerStorage.increment(
      `admin-login:ip:${input.ip}`,
      900_000,
      20,
      900_000,
      'admin-login-ip-15m',
    )
    if (ipRate.totalHits > 20 || ipRate.isBlocked) {
      throw new HttpException(
        'Too many login attempts. Please try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const admin = await this.prisma.admin.findUnique({
      where: { email: normalizedEmail },
    })

    const now = new Date()
    if (
      !admin ||
      !admin.is_active ||
      admin.must_set_password ||
      !admin.password_hash ||
      !admin.totp_enabled_at ||
      !admin.totp_secret_enc
    ) {
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    if (admin.locked_until && admin.locked_until > now) {
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    const passwordValid = await verifyAdminPassword(admin.password_hash, input.password)
    if (!passwordValid) {
      await this.recordFailedLoginAttempt(admin)
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    let factorOutcome: { usedTotpStep: number | null; usedBackupCodeId: string | null }
    try {
      factorOutcome = await this.verifySecondFactor(admin, input.totpOrBackupCode)
    } catch {
      await this.recordFailedLoginAttempt(admin)
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    const knownDevice = await this.sessionService.isKnownDeviceOrIp(
      admin.id,
      input.ip,
      input.userAgent,
    )

    await this.prisma.$transaction(async (tx) => {
      if (factorOutcome.usedBackupCodeId) {
        const claimed = await tx.adminBackupCode.updateMany({
          where: { id: factorOutcome.usedBackupCodeId, used_at: null },
          data: { used_at: now },
        })
        if (claimed.count !== 1) {
          throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
        }
      }

      await tx.admin.update({
        where: { id: admin.id },
        data: {
          failed_login_attempts: 0,
          locked_until: null,
          last_login_at: now,
          ...(factorOutcome.usedTotpStep !== null
            ? { totp_last_used_step: factorOutcome.usedTotpStep }
            : {}),
        },
      })

      await tx.auditLog.create({
        data: {
          admin_id: admin.id,
          action: 'ADMIN_LOGIN',
          entity: 'Admin',
          entity_id: admin.id,
          after: {
            viaBackupCode: Boolean(factorOutcome.usedBackupCodeId),
            knownDevice,
          },
        },
      })
    })

    const session = await this.sessionService.createSession({
      adminId: admin.id,
      ip: input.ip,
      userAgent: input.userAgent,
      stepUpAtLogin: true,
    })
    this.sessionService.setSessionCookie(input.res, session.rawToken, session.expiresAt)

    if (!knownDevice) {
      await this.opsAlertService.alertCritical({
        alertKey: `admin-new-device-${admin.id}`,
        severity: ALERT_SEVERITY.WARNING,
        message: `Admin sign-in (${admin.role}) from a new device or network location.`,
        details: { adminId: admin.id, role: admin.role },
      })
    }

    const role = admin.role as AdminRole
    return adminProfileDtoSchema.parse({
      id: admin.id,
      email: admin.email,
      role,
      permissions: [...getPermissionsForRole(role)],
      stepUpValidUntil: session.stepUpVerifiedAt
        ? new Date(
            session.stepUpVerifiedAt.getTime() + this.sessionService.getStepUpTtlMs(),
          ).toISOString()
        : null,
      lastLoginAt: now.toISOString(),
      totpEnabled: true,
    })
  }

  async verifyStepUp(input: {
    adminId: string
    sessionId: string | null
    totpOrBackupCode: string
  }): Promise<{ stepUpValidUntil: string }> {
    if (!input.sessionId) {
      throw new ForbiddenException('Active admin session cookie required for 2FA step-up')
    }
    const admin = await this.prisma.admin.findUnique({ where: { id: input.adminId } })
    if (!admin || !admin.is_active || !admin.totp_enabled_at) {
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
    }

    const factor = await this.verifySecondFactor(admin, input.totpOrBackupCode)
    const now = new Date()

    await this.prisma.$transaction(async (tx) => {
      if (factor.usedBackupCodeId) {
        const claimed = await tx.adminBackupCode.updateMany({
          where: { id: factor.usedBackupCodeId, used_at: null },
          data: { used_at: now },
        })
        if (claimed.count !== 1) {
          throw new UnauthorizedException(GENERIC_LOGIN_ERROR)
        }
      }
      if (factor.usedTotpStep !== null) {
        await tx.admin.update({
          where: { id: admin.id },
          data: { totp_last_used_step: factor.usedTotpStep },
        })
      }
      await tx.auditLog.create({
        data: {
          admin_id: admin.id,
          action: 'ADMIN_STEP_UP_VERIFIED',
          entity: 'AdminSession',
          entity_id: input.sessionId!,
          after: { viaBackupCode: Boolean(factor.usedBackupCodeId) },
        },
      })
    })

    const validUntil = await this.sessionService.markStepUpVerified(input.sessionId)
    return { stepUpValidUntil: validUntil.toISOString() }
  }

  async getMe(adminId: string, stepUpValidUntil: Date | null): Promise<AdminProfileDto> {
    const admin = await this.prisma.admin.findUniqueOrThrow({ where: { id: adminId } })
    const role = admin.role as AdminRole
    return adminProfileDtoSchema.parse({
      id: admin.id,
      email: admin.email,
      role,
      permissions: [...getPermissionsForRole(role)],
      stepUpValidUntil: stepUpValidUntil ? stepUpValidUntil.toISOString() : null,
      lastLoginAt: admin.last_login_at ? admin.last_login_at.toISOString() : null,
      totpEnabled: Boolean(admin.totp_enabled_at),
    })
  }

  async inviteStaff(input: { ownerAdminId: string; email: string }) {
    const normalizedEmail = input.email.trim().toLowerCase()
    const existing = await this.prisma.admin.findUnique({ where: { email: normalizedEmail } })
    if (existing && !existing.must_set_password) {
      throw new BadRequestException('An active admin account with this email already exists')
    }

    const staff =
      existing ??
      (await this.prisma.admin.create({
        data: {
          email: normalizedEmail,
          role: PrismaAdminRole.STAFF,
          must_set_password: true,
          is_active: true,
        },
      }))

    const invite = await this.createInviteTokenForAdmin({
      adminId: staff.id,
      role: ADMIN_ROLE.STAFF,
      createdByAdminId: input.ownerAdminId,
    })

    await this.prisma.auditLog.create({
      data: {
        admin_id: input.ownerAdminId,
        action: 'INVITE_STAFF_ADMIN',
        entity: 'Admin',
        entity_id: staff.id,
        after: { email: staff.email, role: staff.role, expiresAt: invite.expiresAt.toISOString() },
      },
    })

    const emailOutcome = await this.sendStaffSetupEmail({
      email: staff.email,
      setupToken: invite.rawToken,
      kind: 'INVITE',
    })

    return {
      adminId: staff.id,
      email: staff.email,
      role: staff.role,
      setupToken: invite.rawToken,
      expiresAt: invite.expiresAt.toISOString(),
      emailSent: emailOutcome.emailSent,
      emailError: emailOutcome.emailError,
    }
  }

  async listAdmins() {
    const rows = await this.prisma.admin.findMany({
      orderBy: [{ role: 'asc' }, { created_at: 'asc' }],
    })
    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: r.role as AdminRole,
      isActive: r.is_active,
      mustSetPassword: r.must_set_password,
      totpEnabled: Boolean(r.totp_enabled_at),
      failedLoginAttempts: r.failed_login_attempts,
      lockedUntil: r.locked_until ? r.locked_until.toISOString() : null,
      lastLoginAt: r.last_login_at ? r.last_login_at.toISOString() : null,
      createdAt: r.created_at.toISOString(),
    }))
  }

  async resetStaff2fa(input: { ownerAdminId: string; targetAdminId: string }) {
    if (input.ownerAdminId === input.targetAdminId) {
      throw new BadRequestException('Use CLI admin:reset for owner self-recovery')
    }
    const target = await this.prisma.admin.findUnique({ where: { id: input.targetAdminId } })
    if (!target) {
      throw new NotFoundException('Admin not found')
    }
    if (target.role === PrismaAdminRole.OWNER) {
      throw new ForbiddenException('Owner 2FA reset requires server-side CLI admin:reset')
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.admin.update({
        where: { id: target.id },
        data: {
          must_set_password: true,
          password_hash: null,
          totp_secret_enc: null,
          totp_enabled_at: null,
          totp_last_used_step: null,
          failed_login_attempts: 0,
          locked_until: null,
        },
      })
      await tx.adminBackupCode.deleteMany({ where: { admin_id: target.id } })
      await tx.adminSession.updateMany({
        where: { admin_id: target.id, revoked_at: null },
        data: { revoked_at: new Date() },
      })
      await tx.auditLog.create({
        data: {
          admin_id: input.ownerAdminId,
          action: 'RESET_STAFF_2FA',
          entity: 'Admin',
          entity_id: target.id,
          after: { email: target.email },
        },
      })
    })

    const invite = await this.createInviteTokenForAdmin({
      adminId: target.id,
      role: ADMIN_ROLE.STAFF,
      createdByAdminId: input.ownerAdminId,
    })

    const emailOutcome = await this.sendStaffSetupEmail({
      email: target.email,
      setupToken: invite.rawToken,
      kind: 'RESET_2FA',
    })

    return {
      reset: true,
      email: target.email,
      setupToken: invite.rawToken,
      expiresAt: invite.expiresAt.toISOString(),
      emailSent: emailOutcome.emailSent,
      emailError: emailOutcome.emailError,
    }
  }

  /**
   * OWNER-only: Permanently deletes a STAFF admin account, cascading sessions,
   * backup codes, and invites while recording an AuditLog snapshot first.
   */
  async removeStaffAdmin(input: { ownerAdminId: string; targetAdminId: string }) {
    if (input.ownerAdminId === input.targetAdminId) {
      throw new BadRequestException('Cannot remove your own owner account')
    }
    const target = await this.prisma.admin.findUnique({ where: { id: input.targetAdminId } })
    if (!target) {
      throw new NotFoundException('Admin not found')
    }
    if (target.role === PrismaAdminRole.OWNER) {
      throw new ForbiddenException('Owner accounts cannot be removed via this endpoint')
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          admin_id: input.ownerAdminId,
          action: 'REMOVE_STAFF_ADMIN',
          entity: 'Admin',
          entity_id: target.id,
          before: {
            email: target.email,
            role: target.role,
            isActive: target.is_active,
            totpEnabled: Boolean(target.totp_enabled_at),
          },
          after: { removed: true },
        },
      })
      await tx.admin.delete({ where: { id: target.id } })
    })

    return {
      removed: true as const,
      id: target.id,
      email: target.email,
    }
  }

  async setAdminActive(input: { ownerAdminId: string; targetAdminId: string; isActive: boolean }) {
    if (input.ownerAdminId === input.targetAdminId && !input.isActive) {
      throw new BadRequestException('Cannot deactivate your own active owner account')
    }
    const target = await this.prisma.admin.findUnique({ where: { id: input.targetAdminId } })
    if (!target) {
      throw new NotFoundException('Admin not found')
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.admin.update({
        where: { id: target.id },
        data: { is_active: input.isActive },
      })
      if (!input.isActive) {
        await tx.adminSession.updateMany({
          where: { admin_id: target.id, revoked_at: null },
          data: { revoked_at: new Date() },
        })
      }
      await tx.auditLog.create({
        data: {
          admin_id: input.ownerAdminId,
          action: input.isActive ? 'ACTIVATE_ADMIN' : 'DEACTIVATE_ADMIN',
          entity: 'Admin',
          entity_id: target.id,
          before: { isActive: target.is_active },
          after: { isActive: input.isActive },
        },
      })
    })

    return { id: target.id, email: target.email, isActive: input.isActive }
  }

  async listActiveSessions(currentSessionId: string | null) {
    const now = new Date()
    const rows = await this.prisma.adminSession.findMany({
      where: {
        revoked_at: null,
        expires_at: { gt: now },
        absolute_expires_at: { gt: now },
      },
      orderBy: { last_seen_at: 'desc' },
      include: { admin: { select: { email: true, role: true } } },
    })

    return rows.map((s) => ({
      id: s.id,
      adminId: s.admin_id,
      adminEmail: s.admin.email,
      adminRole: s.admin.role as AdminRole,
      expiresAt: s.expires_at.toISOString(),
      absoluteExpiresAt: s.absolute_expires_at.toISOString(),
      lastSeenAt: s.last_seen_at.toISOString(),
      stepUpVerifiedAt: s.step_up_verified_at ? s.step_up_verified_at.toISOString() : null,
      userAgent: s.user_agent,
      ipHash: s.ip_hash,
      createdAt: s.created_at.toISOString(),
      isCurrent: currentSessionId === s.id,
    }))
  }

  async revokeSession(ownerAdminId: string, sessionId: string) {
    await this.sessionService.revokeById(sessionId)
    await this.prisma.auditLog.create({
      data: {
        admin_id: ownerAdminId,
        action: 'REVOKE_ADMIN_SESSION',
        entity: 'AdminSession',
        entity_id: sessionId,
      },
    })
    return { revoked: true }
  }
}
