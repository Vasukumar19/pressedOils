'use client'

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { ADMIN_PERMISSIONS, type AdminProfileDto } from '@pressedoils/shared'
import { KeyRound, LogOut, Menu, ShieldAlert, X } from 'lucide-react'
import { useAdminSession } from '@/components/admin/admin-session-provider'
import { adminApi, AdminApiError, hasPerm } from '@/lib/admin-api'

interface NavItem {
  href: string
  label: string
  perm?: (typeof ADMIN_PERMISSIONS)[keyof typeof ADMIN_PERMISSIONS]
}

const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Overview' },
  { href: '/products', label: 'Products & Stock' },
  { href: '/orders', label: 'Orders' },
  { href: '/reviews', label: 'Reviews', perm: ADMIN_PERMISSIONS.REVIEWS_FLAG },
  { href: '/coupons', label: 'Coupons', perm: ADMIN_PERMISSIONS.COUPONS_MANAGE },
  { href: '/pincodes', label: 'Pincodes', perm: ADMIN_PERMISSIONS.PINCODES_MANAGE },
  { href: '/settings', label: 'Settings & Staff', perm: ADMIN_PERMISSIONS.SETTINGS_MANAGE },
  { href: '/audit-logs', label: 'Audit Logs', perm: ADMIN_PERMISSIONS.AUDIT_LOGS_READ },
]

export interface AdminShellContext {
  profile: AdminProfileDto
  refreshProfile: () => Promise<void>
  runWithStepUp: <T>(fn: () => Promise<T>) => Promise<T | undefined>
}

export function AdminShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode | ((ctx: AdminShellContext) => ReactNode)
  children: (ctx: AdminShellContext) => ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const { profile, status, ensureProfile, refreshProfile, clearSession } = useAdminSession()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const [stepUpOpen, setStepUpOpen] = useState(false)
  const [stepUpCode, setStepUpCode] = useState('')
  const [stepUpError, setStepUpError] = useState<string | null>(null)
  const [stepUpBusy, setStepUpBusy] = useState(false)
  const stepUpOpenRef = useRef(false)
  const stepUpWaitersRef = useRef<Array<(ok: boolean) => void>>([])

  const loadProfile = useCallback(async () => {
    await refreshProfile()
  }, [refreshProfile])

  useEffect(() => {
    void ensureProfile()
  }, [ensureProfile])

  const promptStepUp = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      const alreadyOpen = stepUpOpenRef.current
      stepUpWaitersRef.current.push(resolve)
      if (!alreadyOpen) {
        stepUpOpenRef.current = true
        setStepUpCode('')
        setStepUpError(null)
        setStepUpOpen(true)
      }
    })
  }, [])

  const settleStepUp = useCallback((ok: boolean) => {
    stepUpOpenRef.current = false
    setStepUpOpen(false)
    const waiters = stepUpWaitersRef.current.splice(0)
    for (const resolve of waiters) {
      resolve(ok)
    }
  }, [])

  const runWithStepUp = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await fn()
      } catch (err) {
        if (err instanceof AdminApiError && err.stepUpRequired) {
          const verified = await promptStepUp()
          if (!verified) return undefined
          return await fn()
        }
        throw err
      }
    },
    [promptStepUp],
  )

  async function handleStepUpSubmit(e: FormEvent) {
    e.preventDefault()
    if (stepUpBusy) return
    setStepUpError(null)
    setStepUpBusy(true)
    try {
      await adminApi.stepUp(stepUpCode.trim())
      await loadProfile()
      settleStepUp(true)
    } catch (err) {
      setStepUpError(err instanceof Error ? err.message : 'Invalid authenticator code')
    } finally {
      setStepUpBusy(false)
    }
  }

  function cancelStepUp() {
    settleStepUp(false)
  }

  const ctx = useMemo<AdminShellContext | null>(
    () =>
      profile
        ? {
            profile,
            refreshProfile: loadProfile,
            runWithStepUp,
          }
        : null,
    [profile, loadProfile, runWithStepUp],
  )

  async function handleLogout() {
    await adminApi.logout().catch(() => undefined)
    clearSession()
    router.replace('/login')
  }

  if (!profile && (status === 'idle' || status === 'loading')) {
    return (
      <main className="mx-auto flex min-h-screen max-w-6xl items-center justify-center px-4 text-sm">
        <span className="text-sage tracking-[0.16em] uppercase">Loading admin session…</span>
      </main>
    )
  }

  if (!profile || !ctx) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-error text-sm">Unable to verify your admin session.</p>
        <Link
          href="/login"
          className="bg-forest text-ivory hover:bg-ink inline-flex min-h-11 items-center px-6 text-xs font-semibold tracking-[0.18em] uppercase"
        >
          Sign in
        </Link>
      </main>
    )
  }

  const visibleNav = NAV_ITEMS.filter((item) => !item.perm || hasPerm(profile, item.perm))

  return (
    <div className="bg-ivory text-ink min-h-screen">
      <header className="border-forest/15 bg-champagne/60 border-b">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="border-forest/25 text-forest inline-flex min-h-11 min-w-11 items-center justify-center border lg:hidden"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            >
              {mobileMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
            <Link href="/" className="font-serif text-xl font-semibold tracking-tight sm:text-2xl">
              [YOUR BRAND]{' '}
              <span className="text-bronze font-sans text-xs font-semibold tracking-[0.2em] uppercase">
                Ops
              </span>
            </Link>
          </div>

          <nav aria-label="Admin sections" className="hidden items-center gap-1 lg:flex">
            {visibleNav.map((item) => {
              const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex min-h-11 items-center px-3 text-xs font-medium tracking-[0.08em] uppercase transition-colors ${
                    active
                      ? 'bg-forest text-ivory'
                      : 'text-ink/80 hover:bg-sand/70 hover:text-forest'
                  }`}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <div className="flex items-center gap-2">
            <span className="border-gold/50 bg-ivory text-bronze hidden border px-2.5 py-1 text-[11px] font-semibold tracking-[0.14em] uppercase sm:inline-block">
              {profile.role}
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="border-forest/25 text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center gap-1.5 border px-3 text-xs font-semibold tracking-[0.12em] uppercase transition-colors"
            >
              <LogOut className="size-4" aria-hidden />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <nav
            aria-label="Mobile admin navigation"
            className="border-forest/15 border-t px-4 py-2 lg:hidden"
          >
            <div className="flex flex-col gap-1">
              {visibleNav.map((item) => {
                const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href)
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex min-h-11 items-center px-3 text-xs font-semibold tracking-[0.12em] uppercase ${
                      active ? 'bg-forest text-ivory' : 'text-ink hover:bg-sand/60'
                    }`}
                  >
                    {item.label}
                  </Link>
                )
              })}
            </div>
          </nav>
        ) : null}
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        <div className="border-forest/15 mb-6 flex flex-wrap items-end justify-between gap-4 border-b pb-5">
          <div>
            <p className="text-sage text-xs font-semibold tracking-[0.16em] uppercase">
              Signed in as {profile.email} ({profile.role})
            </p>
            <h1 className="text-forest mt-1 font-serif text-3xl font-medium sm:text-4xl">
              {title}
            </h1>
            {subtitle ? <p className="text-sage mt-1 text-sm">{subtitle}</p> : null}
          </div>
          {actions ? (
            <div className="flex flex-wrap items-center gap-2">
              {typeof actions === 'function' ? actions(ctx) : actions}
            </div>
          ) : null}
        </div>

        {children(ctx)}
      </main>

      {stepUpOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="step-up-title"
          className="bg-forest/50 fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="border-forest/20 bg-ivory w-full max-w-md border p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <KeyRound className="text-bronze size-5" aria-hidden />
                <h2 id="step-up-title" className="font-serif text-2xl font-medium">
                  2FA Step-Up Verification
                </h2>
              </div>
              <button
                type="button"
                onClick={cancelStepUp}
                className="text-sage hover:text-forest min-h-11 min-w-11 px-2 text-xs"
                aria-label="Cancel step-up verification"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-sage mt-2 text-xs leading-relaxed">
              This sensitive owner operation requires a fresh 6-digit authenticator code (valid for
              10 minutes) or a backup recovery code.
            </p>

            {stepUpError ? (
              <div
                role="alert"
                className="border-error/40 bg-error-bg text-error mt-4 flex items-center gap-2 border p-3 text-xs"
              >
                <ShieldAlert className="size-4 shrink-0" aria-hidden />
                <span>{stepUpError}</span>
              </div>
            ) : null}

            <form onSubmit={handleStepUpSubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="step-up-code"
                  className="text-sage mb-1 block text-[11px] font-semibold tracking-[0.14em] uppercase"
                >
                  Authenticator or backup code
                </label>
                <input
                  id="step-up-code"
                  type="text"
                  required
                  autoFocus
                  value={stepUpCode}
                  onChange={(e) => setStepUpCode(e.target.value)}
                  placeholder="6-digit code or XXXX-XXXX"
                  className="border-forest/30 bg-ivory text-forest focus-visible:border-forest min-h-11 w-full border px-3 font-mono text-sm tracking-[0.15em]"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelStepUp}
                  className="border-forest/30 text-forest min-h-11 border px-4 text-xs font-semibold tracking-[0.14em] uppercase"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={stepUpBusy}
                  className="bg-forest text-ivory hover:bg-ink min-h-11 px-5 text-xs font-semibold tracking-[0.16em] uppercase disabled:opacity-50"
                >
                  {stepUpBusy ? 'Verifying…' : 'Authorize'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
