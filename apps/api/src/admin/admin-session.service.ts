import { Injectable } from '@nestjs/common'
import {
  ADMIN_SESSION_CONSTANTS,
  type AdminPermission,
  type AdminRole,
  getPermissionsForRole,
} from '@pressedoils/shared'
import type { Request, Response } from 'express'
import { env } from '../env'
import { PrismaService } from '../prisma/prisma.service'
import { getAdminSessionSecret, generateRandomToken, hmacDigestHex } from './admin-crypto.util'
import { parseCookieValue } from '../customer/customer-session.service'

export interface ActiveAdminAuth {
  sessionId: string | null
  adminId: string
  email: string
  role: AdminRole
  permissions: readonly AdminPermission[]
  stepUpVerifiedAt: Date | null
  stepUpValidUntil: Date | null
  viaTempDevSecret: boolean
}

export function serializeAdminSessionCookie(
  rawToken: string,
  expiresAt: Date,
  nowMs = Date.now(),
): string {
  const maxAgeSeconds = Math.max(0, Math.floor((expiresAt.getTime() - nowMs) / 1000))
  return `${ADMIN_SESSION_CONSTANTS.COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; Max-Age=${maxAgeSeconds}; Expires=${expiresAt.toUTCString()}; HttpOnly; Secure; SameSite=Strict`
}

export function serializeClearedAdminSessionCookie(): string {
  return `${ADMIN_SESSION_CONSTANTS.COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Strict`
}

@Injectable()
export class AdminSessionService {
  constructor(private readonly prisma: PrismaService) {}

  hashToken(rawToken: string): string {
    return hmacDigestHex(getAdminSessionSecret(), 'admin-sess', rawToken)
  }

  hashIp(ip: string | undefined): string | null {
    if (!ip) return null
    return hmacDigestHex(getAdminSessionSecret(), 'admin-ip', ip).slice(0, 32)
  }

  getIdleTtlMs(): number {
    return env.ADMIN_SESSION_IDLE_MINUTES * 60_000
  }

  getAbsoluteTtlMs(): number {
    return env.ADMIN_SESSION_ABSOLUTE_HOURS * 3_600_000
  }

  getStepUpTtlMs(): number {
    return env.ADMIN_STEP_UP_MINUTES * 60_000
  }

  computeSlidingExpiry(now: Date, absoluteExpiresAt: Date): Date {
    const slidingMs = now.getTime() + this.getIdleTtlMs()
    return new Date(Math.min(slidingMs, absoluteExpiresAt.getTime()))
  }

  computeStepUpValidUntil(stepUpVerifiedAt: Date | null): Date | null {
    if (!stepUpVerifiedAt) return null
    const validUntil = new Date(stepUpVerifiedAt.getTime() + this.getStepUpTtlMs())
    return validUntil.getTime() > Date.now() ? validUntil : null
  }

  setSessionCookie(res: Response, rawToken: string, expiresAt: Date): void {
    res.append('Set-Cookie', serializeAdminSessionCookie(rawToken, expiresAt))
  }

  clearSessionCookie(res: Response): void {
    res.append('Set-Cookie', serializeClearedAdminSessionCookie())
  }

  async isKnownDeviceOrIp(
    adminId: string,
    ip: string | undefined,
    userAgent: string | undefined,
  ): Promise<boolean> {
    const ipHash = this.hashIp(ip)
    const ua = userAgent ? userAgent.slice(0, 180) : null
    const prior = await this.prisma.adminSession.findFirst({
      where: {
        admin_id: adminId,
        ip_hash: ipHash,
        user_agent: ua,
      },
      select: { id: true },
    })
    return prior !== null
  }

  async createSession(input: {
    adminId: string
    ip?: string
    userAgent?: string
    stepUpAtLogin?: boolean
  }) {
    const rawToken = generateRandomToken(32)
    const tokenHash = this.hashToken(rawToken)
    const now = new Date()
    const absoluteExpiresAt = new Date(now.getTime() + this.getAbsoluteTtlMs())
    const expiresAt = this.computeSlidingExpiry(now, absoluteExpiresAt)
    const stepUpVerifiedAt = input.stepUpAtLogin ? now : null

    const session = await this.prisma.adminSession.create({
      data: {
        admin_id: input.adminId,
        token_hash: tokenHash,
        expires_at: expiresAt,
        absolute_expires_at: absoluteExpiresAt,
        step_up_verified_at: stepUpVerifiedAt,
        last_seen_at: now,
        ip_hash: this.hashIp(input.ip),
        user_agent: input.userAgent ? input.userAgent.slice(0, 180) : null,
      },
    })

    return { session, rawToken, expiresAt, absoluteExpiresAt, stepUpVerifiedAt }
  }

  async resolveFromRequest(req: Request, res?: Response): Promise<ActiveAdminAuth | null> {
    const rawToken = parseCookieValue(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
      ADMIN_SESSION_CONSTANTS.COOKIE_NAME,
    )
    if (!rawToken) return null

    const tokenHash = this.hashToken(rawToken)
    const session = await this.prisma.adminSession.findUnique({
      where: { token_hash: tokenHash },
      include: { admin: true },
    })

    const now = new Date()
    if (
      !session ||
      session.revoked_at !== null ||
      session.expires_at <= now ||
      session.absolute_expires_at <= now ||
      !session.admin.is_active ||
      session.admin.must_set_password ||
      !session.admin.totp_enabled_at
    ) {
      return null
    }

    const idleHalfElapsed = now.getTime() - session.last_seen_at.getTime() >= 5 * 60_000
    if (idleHalfElapsed) {
      const activeExpiry = this.computeSlidingExpiry(now, session.absolute_expires_at)
      await this.prisma.adminSession.update({
        where: { id: session.id },
        data: {
          last_seen_at: now,
          expires_at: activeExpiry,
        },
      })
      if (res) {
        this.setSessionCookie(res, rawToken, activeExpiry)
      }
    }

    const role = session.admin.role as AdminRole
    return {
      sessionId: session.id,
      adminId: session.admin.id,
      email: session.admin.email,
      role,
      permissions: getPermissionsForRole(role),
      stepUpVerifiedAt: session.step_up_verified_at,
      stepUpValidUntil: this.computeStepUpValidUntil(session.step_up_verified_at),
      viaTempDevSecret: false,
    }
  }

  async markStepUpVerified(sessionId: string): Promise<Date> {
    const now = new Date()
    await this.prisma.adminSession.update({
      where: { id: sessionId },
      data: { step_up_verified_at: now, last_seen_at: now },
    })
    return new Date(now.getTime() + this.getStepUpTtlMs())
  }

  async revokeFromRequest(req: Request): Promise<void> {
    const rawToken = parseCookieValue(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined,
      ADMIN_SESSION_CONSTANTS.COOKIE_NAME,
    )
    if (!rawToken) return
    const tokenHash = this.hashToken(rawToken)
    await this.prisma.adminSession.updateMany({
      where: { token_hash: tokenHash, revoked_at: null },
      data: { revoked_at: new Date() },
    })
  }

  async revokeById(sessionId: string): Promise<void> {
    await this.prisma.adminSession.updateMany({
      where: { id: sessionId, revoked_at: null },
      data: { revoked_at: new Date() },
    })
  }

  async revokeAllForAdmin(adminId: string): Promise<void> {
    await this.prisma.adminSession.updateMany({
      where: { admin_id: adminId, revoked_at: null },
      data: { revoked_at: new Date() },
    })
  }
}
