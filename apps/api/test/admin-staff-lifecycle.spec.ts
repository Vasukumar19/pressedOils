import { AdminRole as PrismaAdminRole } from '@prisma/client'
import { describe, expect, it, vi } from 'vitest'
import { AdminAuthService } from '../src/admin/admin-auth.service'
import type { AdminSessionService } from '../src/admin/admin-session.service'
import type { EmailTransport } from '../src/notifications/notification.types'
import { buildAdminSetupEmailTemplate } from '../src/notifications/templates/notification-templates'
import type { PrismaService } from '../src/prisma/prisma.service'
import type { OpsAlertService } from '../src/queue/ops-alert.service'
import type { ResilientThrottlerStorage } from '../src/redis/resilient-throttler.storage'
import type { SettingsService } from '../src/settings/settings.service'

describe('Admin Staff Invite Emails & Permanent Removal', () => {
  it('renders branded INVITE and RESET_2FA setup emails with escaped HTML', () => {
    const inviteEmail = buildAdminSetupEmailTemplate({
      kind: 'INVITE',
      brandName: 'Pressed & Co <Test>',
      staffEmail: 'staff@example.com',
      setupUrl: 'https://admin.example.com/setup#tok_123',
      expiresHours: 48,
      supportEmail: 'help@example.com',
      supportPhone: '+91 98765 43210',
    })
    expect(inviteEmail.emailSubject).toContain('Staff Admin Invite')
    expect(inviteEmail.emailHtml).toContain('Pressed &amp; Co &lt;Test&gt;')
    expect(inviteEmail.emailHtml).toContain('https://admin.example.com/setup#tok_123')
    expect(inviteEmail.emailText).toContain('48 hours')

    const resetEmail = buildAdminSetupEmailTemplate({
      kind: 'RESET_2FA',
      brandName: 'Pressed',
      staffEmail: 'staff@example.com',
      setupUrl: 'https://admin.example.com/setup#tok_456',
      expiresHours: 48,
      supportEmail: 'help@example.com',
      supportPhone: '+91 98765 43210',
    })
    expect(resetEmail.emailSubject).toContain('2FA & Password Reset')
    expect(resetEmail.emailHtml).toContain('Reset Password &amp; 2FA')
  })

  it('automatically emails setup link on inviteStaff and falls back gracefully on provider error', async () => {
    const staffRow = {
      id: 'staff-1',
      email: 'newstaff@example.com',
      role: PrismaAdminRole.STAFF,
      must_set_password: true,
      is_active: true,
    }
    const prismaMock = {
      admin: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue(staffRow),
      },
      auditLog: {
        create: vi.fn().mockResolvedValue({ id: 'audit-1' }),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          adminInvite: {
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
            create: vi.fn().mockResolvedValue({ id: 'inv-1' }),
          },
        }),
      ),
    } as unknown as PrismaService

    const emailTransport: EmailTransport = {
      providerName: 'mock',
      send: vi.fn().mockResolvedValue({ ok: true, provider: 'mock', providerMessageId: 'msg-1' }),
      checkHealth: vi.fn(),
    }

    const settingsService = {
      getPublicSettings: vi.fn().mockResolvedValue({
        brandName: 'Stone Mill Oils',
        supportEmail: 'support@stonemill.in',
        supportPhone: '+91 90000 00000',
      }),
    } as unknown as SettingsService

    const service = new AdminAuthService(
      prismaMock,
      {} as AdminSessionService,
      {} as OpsAlertService,
      {} as ResilientThrottlerStorage,
      emailTransport,
      settingsService,
    )

    const okResult = await service.inviteStaff({
      ownerAdminId: 'owner-1',
      email: 'NewStaff@Example.com',
    })
    expect(okResult.emailSent).toBe(true)
    expect(okResult.emailError).toBeNull()
    expect(okResult.setupToken).toBeTruthy()
    expect(emailTransport.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'newstaff@example.com',
        subject: expect.stringContaining('Stone Mill Oils'),
        html: expect.stringContaining(`/setup#${okResult.setupToken}`),
      }),
    )

    vi.mocked(emailTransport.send).mockResolvedValueOnce({
      ok: false,
      provider: 'resend',
      providerMessageId: null,
      error: 'Resend sandbox recipient restricted',
    })
    const fallbackResult = await service.inviteStaff({
      ownerAdminId: 'owner-1',
      email: 'newstaff@example.com',
    })
    expect(fallbackResult.emailSent).toBe(false)
    expect(fallbackResult.emailError).toContain('Resend sandbox')
    expect(fallbackResult.setupToken).toBeTruthy()
  })

  it('blocks removing self or OWNER and permanently removes STAFF after writing AuditLog', async () => {
    const auditCreate = vi.fn().mockResolvedValue({ id: 'audit-del' })
    const adminDelete = vi.fn().mockResolvedValue({ id: 'staff-1' })

    const prismaMock = {
      admin: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'owner-2',
            email: 'otherowner@example.com',
            role: PrismaAdminRole.OWNER,
            is_active: true,
            totp_enabled_at: new Date(),
          })
          .mockResolvedValueOnce({
            id: 'staff-1',
            email: 'staff@example.com',
            role: PrismaAdminRole.STAFF,
            is_active: true,
            totp_enabled_at: new Date(),
          }),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          auditLog: { create: auditCreate },
          admin: { delete: adminDelete },
        }),
      ),
    } as unknown as PrismaService

    const service = new AdminAuthService(
      prismaMock,
      {} as AdminSessionService,
      {} as OpsAlertService,
      {} as ResilientThrottlerStorage,
    )

    await expect(
      service.removeStaffAdmin({ ownerAdminId: 'owner-1', targetAdminId: 'owner-1' }),
    ).rejects.toThrow('Cannot remove your own owner account')

    await expect(
      service.removeStaffAdmin({ ownerAdminId: 'owner-1', targetAdminId: 'owner-2' }),
    ).rejects.toThrow('Owner accounts cannot be removed via this endpoint')

    const removed = await service.removeStaffAdmin({
      ownerAdminId: 'owner-1',
      targetAdminId: 'staff-1',
    })
    expect(removed).toEqual({ removed: true, id: 'staff-1', email: 'staff@example.com' })
    expect(auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          admin_id: 'owner-1',
          action: 'REMOVE_STAFF_ADMIN',
          entity: 'Admin',
          entity_id: 'staff-1',
        }),
      }),
    )
    expect(adminDelete).toHaveBeenCalledWith({ where: { id: 'staff-1' } })
  })
})
