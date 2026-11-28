import 'dotenv/config'
import { createHmac, randomBytes } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { ADMIN_ROLE, ADMIN_SESSION_CONSTANTS, isProductionRuntime } from '@pressedoils/shared'

function resolveInviteSecret(): string {
  const isProd = isProductionRuntime({
    APP_ENV: process.env.APP_ENV,
    IS_PRODUCTION_DB: process.env.IS_PRODUCTION_DB,
  })
  if (isProd && !process.env.ADMIN_INVITE_HMAC_SECRET) {
    throw new Error('ADMIN_INVITE_HMAC_SECRET is required in production')
  }
  return (
    process.env.ADMIN_INVITE_HMAC_SECRET ??
    process.env.ADMIN_SESSION_HMAC_SECRET ??
    'dev-only-admin-invite-hmac-not-for-prod-12345'
  )
}

async function main() {
  const emailArg = process.argv[2]?.trim().toLowerCase()
  if (!emailArg || !emailArg.includes('@')) {
    console.error('Usage: pnpm --filter @pressedoils/api admin:reset <admin-email>')
    process.exit(1)
  }

  const prisma = new PrismaClient()
  try {
    const admin = await prisma.admin.findUnique({ where: { email: emailArg } })
    if (!admin) {
      throw new Error(`Admin account not found for ${emailArg}`)
    }

    const rawToken = randomBytes(32).toString('base64url')
    const tokenHash = createHmac('sha256', resolveInviteSecret())
      .update(`admin-invite:${rawToken}`)
      .digest('hex')

    const ttlHours =
      admin.role === ADMIN_ROLE.OWNER
        ? ADMIN_SESSION_CONSTANTS.OWNER_INVITE_TTL_HOURS
        : ADMIN_SESSION_CONSTANTS.STAFF_INVITE_TTL_HOURS
    const expiresAt = new Date(Date.now() + ttlHours * 3_600_000)

    await prisma.$transaction(async (tx) => {
      await tx.admin.update({
        where: { id: admin.id },
        data: {
          password_hash: null,
          must_set_password: true,
          totp_secret_enc: null,
          totp_enabled_at: null,
          totp_last_used_step: null,
          failed_login_attempts: 0,
          locked_until: null,
        },
      })
      await tx.adminBackupCode.deleteMany({ where: { admin_id: admin.id } })
      await tx.adminSession.updateMany({
        where: { admin_id: admin.id, revoked_at: null },
        data: { revoked_at: new Date() },
      })
      await tx.adminInvite.updateMany({
        where: { admin_id: admin.id, consumed_at: null },
        data: { consumed_at: new Date() },
      })
      await tx.adminInvite.create({
        data: {
          admin_id: admin.id,
          token_hash: tokenHash,
          expires_at: expiresAt,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: admin.id,
          action: 'CLI_ADMIN_RECOVERY_RESET',
          entity: 'Admin',
          entity_id: admin.id,
          after: { email: admin.email, role: admin.role },
        },
      })
    })

    const adminOrigin = (process.env.ADMIN_ORIGIN || 'http://localhost:3001').replace(/\/+$/, '')
    process.stdout.write(
      [
        '',
        `Credentials, sessions & 2FA reset for ${admin.email} (${admin.role}).`,
        `Single-use recovery link (valid ${ttlHours}h, hash fragment keeps token out of HTTP logs):`,
        `${adminOrigin}/setup#${rawToken}`,
        '',
      ].join('\n'),
    )
  } finally {
    await prisma.$disconnect()
  }
}

void main()
