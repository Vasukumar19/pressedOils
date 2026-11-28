import { timingSafeEqual } from 'node:crypto'
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import {
  ADMIN_SESSION_CONSTANTS,
  type AdminPermission,
  type AdminRole,
  getPermissionsForRole,
  hasAdminPermission,
  isProductionRuntime,
  requiresStepUpForPermissions,
  TEMP_ADMIN_RATE_LIMITS,
} from '@pressedoils/shared'
import type { Request, Response } from 'express'
import { getRealClientIp } from '../common/client-ip'
import { ipMatchesCidrList } from '../common/ip-cidr.util'
import { isAllowedCsrfOrigin } from '../customer/csrf-origin.guard'
import { env } from '../env'
import { PrismaService } from '../prisma/prisma.service'
import { ResilientThrottlerStorage } from '../redis/resilient-throttler.storage'
import { ADMIN_PERMISSIONS_KEY, ADMIN_PUBLIC_KEY, ADMIN_STEP_UP_KEY } from './admin-auth.decorator'
import { type ActiveAdminAuth, AdminSessionService } from './admin-session.service'

export interface AdminAuthedRequest extends Request {
  adminAuth?: ActiveAdminAuth
}

function constantTimeMatch(provided: string | undefined, expected: string): boolean {
  if (!provided) return false
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly sessionService: AdminSessionService,
    private readonly throttlerStorage: ResilientThrottlerStorage,
  ) {}

  private getAllowedAdminOrigins(): string[] {
    const list: string[] = []
    if (env.ADMIN_ORIGIN) list.push(env.ADMIN_ORIGIN)
    if (!isProductionRuntime({ APP_ENV: env.APP_ENV, IS_PRODUCTION_DB: env.IS_PRODUCTION_DB })) {
      list.push('http://localhost:3001')
    }
    return Array.from(new Set(list))
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AdminAuthedRequest>()
    const res = context.switchToHttp().getResponse<Response>()
    const ip = getRealClientIp(req)

    res.setHeader('X-Robots-Tag', 'noindex, nofollow')

    // 1. Optional ADMIN_IP_ALLOWLIST enforced across ALL admin routes including auth/setup
    if (env.ADMIN_IP_ALLOWLIST.length > 0 && !ipMatchesCidrList(ip, env.ADMIN_IP_ALLOWLIST)) {
      throw new ForbiddenException('Client IP is not permitted for admin access')
    }

    // 2. CSRF Origin/Referer enforcement on state-changing requests with cookie OR public admin auth routes
    const method = req.method.toUpperCase()
    const isMutating = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
    const cookieHeader = typeof req.headers.cookie === 'string' ? req.headers.cookie : ''
    const hasAdminCookie = cookieHeader.includes(`${ADMIN_SESSION_CONSTANTS.COOKIE_NAME}=`)

    if (isMutating && hasAdminCookie) {
      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
      const refererHeader =
        typeof req.headers.referer === 'string' ? req.headers.referer : undefined
      if (
        !isAllowedCsrfOrigin({
          originHeader,
          refererHeader,
          hasSessionCookie: true,
          allowedOrigins: this.getAllowedAdminOrigins(),
        })
      ) {
        throw new ForbiddenException('Admin request blocked by CSRF origin verification')
      }
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(ADMIN_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    if (isPublic) {
      return true
    }

    const requiredPermissions = this.reflector.getAllAndOverride<AdminPermission[] | undefined>(
      ADMIN_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    )
    if (!requiredPermissions || requiredPermissions.length === 0) {
      throw new ForbiddenException('Admin endpoint lacks required permission metadata')
    }

    // 3. Authenticate via __Host- admin session cookie (or strictly non-prod dev secret fallback)
    let auth = await this.sessionService.resolveFromRequest(req, res)

    if (!auth) {
      const isProd = isProductionRuntime({
        APP_ENV: env.APP_ENV,
        IS_PRODUCTION_DB: env.IS_PRODUCTION_DB,
      })
      const secretHeader = req.headers['x-admin-secret']
      const providedSecret = Array.isArray(secretHeader) ? secretHeader[0] : secretHeader
      const emailHeader = req.headers['x-admin-email']
      const providedEmail = (Array.isArray(emailHeader) ? emailHeader[0] : emailHeader)
        ?.trim()
        .toLowerCase()

      if (isProd && providedSecret) {
        throw new ForbiddenException(
          'Temporary x-admin-secret authentication is disabled in production',
        )
      }

      if (
        !isProd &&
        env.ENABLE_TEMP_ADMIN_API === 'true' &&
        env.OWNER_SETTINGS_SECRET &&
        providedSecret &&
        constantTimeMatch(providedSecret, env.OWNER_SETTINGS_SECRET)
      ) {
        const rate = await this.throttlerStorage.increment(
          `temp-admin:${ip}`,
          60_000,
          TEMP_ADMIN_RATE_LIMITS.IP_PER_MIN,
          60_000,
          'temp-admin-ip',
        )
        if (rate.totalHits > TEMP_ADMIN_RATE_LIMITS.IP_PER_MIN || rate.isBlocked) {
          throw new HttpException('Too many admin requests', HttpStatus.TOO_MANY_REQUESTS)
        }
        if (!providedEmail) {
          throw new ForbiddenException('Admin email header (x-admin-email) is required')
        }
        const devAdmin = await this.prisma.admin.findUnique({
          where: { email: providedEmail },
          select: { id: true, email: true, role: true, is_active: true },
        })
        if (!devAdmin || !devAdmin.is_active) {
          throw new ForbiddenException('Active admin account required')
        }
        const role = devAdmin.role as AdminRole
        auth = {
          sessionId: null,
          adminId: devAdmin.id,
          email: devAdmin.email,
          role,
          permissions: getPermissionsForRole(role),
          stepUpVerifiedAt: new Date(),
          stepUpValidUntil: new Date(Date.now() + 600_000),
          viaTempDevSecret: true,
        }
      }
    }

    if (!auth) {
      throw new UnauthorizedException('Admin authentication required')
    }

    req.adminAuth = auth

    // 4. Enforce Role-to-Permission map
    for (const perm of requiredPermissions) {
      if (!hasAdminPermission(auth.role, perm)) {
        throw new ForbiddenException(`Missing required admin permission: ${perm}`)
      }
    }

    // 5. Enforce fresh 2FA step-up window on sensitive OWNER actions
    const explicitStepUp = this.reflector.getAllAndOverride<boolean>(ADMIN_STEP_UP_KEY, [
      context.getHandler(),
      context.getClass(),
    ])
    const needsStepUp = Boolean(explicitStepUp) || requiresStepUpForPermissions(requiredPermissions)

    if (needsStepUp && !auth.viaTempDevSecret) {
      if (!auth.stepUpValidUntil || auth.stepUpValidUntil.getTime() <= Date.now()) {
        throw new ForbiddenException({
          statusCode: HttpStatus.FORBIDDEN,
          code: 'STEP_UP_REQUIRED',
          message: 'Please enter a fresh authenticator code to authorize this sensitive action.',
        })
      }
    }

    return true
  }
}
