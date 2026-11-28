import 'dotenv/config'
import { createHmac, randomBytes } from 'node:crypto'
import { AdminRole, PrismaClient } from '@prisma/client'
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
  const roleArg = (process.argv[3]?.trim().toUpperCase() || 'OWNER') as AdminRole

  if (!emailArg || !emailArg.includes('@')) {
    console.error('Usage: pnpm --filter @pressedoils/api admin:invite <email> [OWNER|STAFF]')
    process.exit(1)
  }
  if (roleArg !== AdminRole.OWNER && roleArg !== AdminRole.STAFF) {
    console.error('Role must be OWNER or STAFF')
    process.exit(1)
  }

  const prisma = new PrismaClient()
  try {
    const existing = await prisma.admin.findUnique({ where: { email: emailArg } })
    if (existing && !existing.must_set_password) {
      throw new Error(
        `Admin ${emailArg} already completed setup. Use admin:reset if all 2FA factors were lost.`,
      )
    }

    const admin =
      existing ??
      (await prisma.admin.create({
        data: {
          email: emailArg,
          role: roleArg,
          must_set_password: true,
          is_active: true,
        },
      }))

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
    })

    const adminOrigin = (process.env.ADMIN_ORIGIN || 'http://localhost:3001').replace(/\/+$/, '')
    // Printed ONCE directly to stdout terminal (never into structured log aggregators)
    process.stdout.write(
      [
        '',
        `Single-use admin onboarding token issued for ${admin.email} (${admin.role})`,
        `Expires: ${expiresAt.toISOString()} (${ttlHours} hours)`,
        `Setup URL (hash fragment keeps token out of HTTP access logs):`,
        `${adminOrigin}/setup#${rawToken}`,
        '',
      ].join('\n'),
    )
  } finally {
    await prisma.$disconnect()
  }
}

void main()
