'use client'

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertCircle, Lock } from 'lucide-react'
import { useAdminSession } from '@/components/admin/admin-session-provider'
import { adminApi } from '@/lib/admin-api'

export default function AdminLoginPage() {
  const router = useRouter()
  const { clearSession } = useAdminSession()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [totpCode, setTotpCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      await adminApi.login({
        email: email.trim(),
        password,
        totpOrBackupCode: totpCode.trim(),
      })
      clearSession()
      router.replace('/')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials or verification code.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="bg-ivory text-ink flex min-h-screen items-center justify-center px-4 py-12">
      <div className="border-forest/20 bg-champagne/40 w-full max-w-md border p-6 sm:p-8">
        <div className="flex items-center gap-2">
          <Lock className="text-bronze size-5" aria-hidden />
          <span className="text-bronze text-xs font-semibold tracking-[0.2em] uppercase">
            Restricted Operations
          </span>
        </div>
        <h1 className="text-forest mt-2 font-serif text-4xl font-medium">Admin Sign In</h1>
        <p className="text-sage mt-1 text-xs leading-relaxed">
          Enter your admin email, password, and 6-digit authenticator code (or a single-use backup
          recovery code).
        </p>

        {error ? (
          <div
            role="alert"
            className="border-error/40 bg-error-bg text-error mt-5 flex items-start gap-2 border p-3 text-xs"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="space-y-1">
            <label
              htmlFor="admin-login-email"
              className="text-sage block text-[11px] font-semibold tracking-[0.16em] uppercase"
            >
              Admin email
            </label>
            <input
              id="admin-login-email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="border-forest/30 bg-ivory text-forest focus-visible:border-forest min-h-11 w-full border px-3.5 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-login-password"
              className="text-sage block text-[11px] font-semibold tracking-[0.16em] uppercase"
            >
              Password
            </label>
            <input
              id="admin-login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="border-forest/30 bg-ivory text-forest focus-visible:border-forest min-h-11 w-full border px-3.5 text-sm"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-login-totp"
              className="text-sage block text-[11px] font-semibold tracking-[0.16em] uppercase"
            >
              TOTP 2FA or Backup Code
            </label>
            <input
              id="admin-login-totp"
              type="text"
              required
              autoComplete="one-time-code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="123456 or ABCD-EFGH"
              className="border-forest/30 bg-ivory text-forest focus-visible:border-forest min-h-11 w-full border px-3.5 font-mono text-sm tracking-[0.14em]"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="bg-forest text-ivory hover:bg-ink min-h-12 w-full text-xs font-semibold tracking-[0.2em] uppercase transition-colors disabled:opacity-50"
          >
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>

        <div className="border-forest/15 mt-6 border-t pt-4 text-center">
          <Link href="/setup" className="text-bronze text-xs underline underline-offset-4">
            Have an onboarding invite token? Complete setup
          </Link>
        </div>
      </div>
    </main>
  )
}
