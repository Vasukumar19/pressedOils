'use client'

import { useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import QRCode from 'qrcode'
import { AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react'
import { adminApi, AdminApiError } from '@/lib/admin-api'

type SetupPhase = 'CHECKING' | 'NOT_FOUND' | 'PASSWORD' | 'TOTP' | 'DONE'

export default function AdminSetupPage() {
  const [token, setToken] = useState('')
  const [phase, setPhase] = useState<SetupPhase>('CHECKING')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminRole, setAdminRole] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [secretBase32, setSecretBase32] = useState('')
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [totpCode, setTotpCode] = useState('')
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const hashToken =
      typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '').trim() : ''
    if (!hashToken) {
      setPhase('NOT_FOUND')
      return
    }
    setToken(hashToken)
    void (async () => {
      try {
        const res = await adminApi.verifySetup(hashToken)
        setAdminEmail(res.email)
        setAdminRole(res.role)
        setPhase('PASSWORD')
      } catch {
        setPhase('NOT_FOUND')
      }
    })()
  }, [])

  async function handleBeginSetup(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    setBusy(true)
    try {
      const res = await adminApi.beginSetup(token, password)
      setSecretBase32(res.secretBase32)
      const dataUrl = await QRCode.toDataURL(res.otpauthUri, { width: 220, margin: 1 })
      setQrDataUrl(dataUrl)
      setPhase('TOTP')
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 404) {
        setPhase('NOT_FOUND')
      } else {
        setError(err instanceof Error ? err.message : 'Unable to save password.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleCompleteSetup(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    setBusy(true)
    try {
      const res = await adminApi.completeSetup(token, password, totpCode.trim())
      setRecoveryCodes(res.recoveryCodes)
      setPhase('DONE')
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', '/setup')
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 404) {
        setPhase('NOT_FOUND')
      } else {
        setError(err instanceof Error ? err.message : 'Verification failed.')
      }
    } finally {
      setBusy(false)
    }
  }

  if (phase === 'CHECKING') {
    return (
      <main className="bg-ivory text-sage flex min-h-screen items-center justify-center px-4 text-sm">
        Checking setup token…
      </main>
    )
  }

  if (phase === 'NOT_FOUND') {
    return (
      <main className="bg-ivory text-ink flex min-h-screen flex-col items-center justify-center px-4 text-center">
        <h1 className="text-forest font-serif text-5xl font-medium">404</h1>
        <p className="text-sage mt-2 text-sm">Not found.</p>
      </main>
    )
  }

  return (
    <main className="bg-ivory text-ink flex min-h-screen items-center justify-center px-4 py-12">
      <div className="border-forest/20 bg-champagne/40 w-full max-w-lg border p-6 sm:p-8">
        <div className="flex items-center gap-2">
          <ShieldCheck className="text-bronze size-5" aria-hidden />
          <span className="text-bronze text-xs font-semibold tracking-[0.2em] uppercase">
            {adminRole} Onboarding
          </span>
        </div>
        <h1 className="text-forest mt-2 font-serif text-3xl font-medium sm:text-4xl">
          Set Password &amp; Authenticator
        </h1>
        <p className="text-sage mt-1 text-xs">Account: {adminEmail}</p>

        {error ? (
          <div
            role="alert"
            className="border-error/40 bg-error-bg text-error mt-4 flex items-start gap-2 border p-3 text-xs"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        ) : null}

        {phase === 'PASSWORD' ? (
          <form onSubmit={handleBeginSetup} className="mt-6 space-y-4">
            <div className="space-y-1">
              <label
                htmlFor="setup-password"
                className="text-sage block text-[11px] font-semibold tracking-[0.16em] uppercase"
              >
                New strong password (min 12 chars, upper + lower + digit)
              </label>
              <input
                id="setup-password"
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3.5 text-sm"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="setup-confirm"
                className="text-sage block text-[11px] font-semibold tracking-[0.16em] uppercase"
              >
                Confirm password
              </label>
              <input
                id="setup-confirm"
                type="password"
                required
                minLength={12}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3.5 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="bg-forest text-ivory hover:bg-ink min-h-12 w-full text-xs font-semibold tracking-[0.18em] uppercase disabled:opacity-50"
            >
              {busy ? 'Generating TOTP…' : 'Continue to 2FA QR Setup'}
            </button>
          </form>
        ) : null}

        {phase === 'TOTP' ? (
          <form onSubmit={handleCompleteSetup} className="mt-6 space-y-4">
            <p className="text-ink/85 text-xs leading-relaxed">
              Scan this QR code in Google Authenticator, 1Password, or Authy, then enter a valid
              6-digit code to activate your account.
            </p>
            {qrDataUrl ? (
              <div className="border-forest/15 bg-ivory flex flex-col items-center gap-2 border p-4">
                <img src={qrDataUrl} alt="TOTP authenticator QR code" className="size-48" />
                <p className="text-sage text-[11px]">Manual entry secret:</p>
                <code className="text-forest font-mono text-xs break-all select-all">
                  {secretBase32}
                </code>
              </div>
            ) : null}

            <div className="space-y-1">
              <label
                htmlFor="setup-totp"
                className="text-sage block text-[11px] font-semibold tracking-[0.16em] uppercase"
              >
                6-digit verification code
              </label>
              <input
                id="setup-totp"
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3.5 font-mono text-base tracking-[0.22em]"
              />
            </div>

            <button
              type="submit"
              disabled={busy || totpCode.length !== 6}
              className="bg-forest text-ivory hover:bg-ink min-h-12 w-full text-xs font-semibold tracking-[0.18em] uppercase disabled:opacity-50"
            >
              {busy ? 'Activating 2FA…' : 'Verify & Generate Recovery Codes'}
            </button>
          </form>
        ) : null}

        {phase === 'DONE' ? (
          <div className="mt-6 space-y-4">
            <div className="border-success/40 bg-success-bg text-success flex items-start gap-2 border p-3 text-xs">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                2FA is now active. Save these {recoveryCodes.length} single-use recovery codes in a
                safe place — they are shown <strong>only once</strong>.
              </span>
            </div>

            <div className="border-forest/20 bg-ivory grid grid-cols-2 gap-2 border p-4 font-mono text-xs">
              {recoveryCodes.map((code) => (
                <div key={code} className="text-forest py-1 select-all">
                  {code}
                </div>
              ))}
            </div>

            <Link
              href="/login"
              className="bg-forest text-ivory hover:bg-ink flex min-h-12 w-full items-center justify-center text-xs font-semibold tracking-[0.18em] uppercase"
            >
              Proceed to Admin Sign In
            </Link>
          </div>
        ) : null}
      </div>
    </main>
  )
}
