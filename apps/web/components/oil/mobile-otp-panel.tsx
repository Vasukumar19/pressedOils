'use client'

import { useEffect, useState } from 'react'
import type { CustomerProfileDto, OtpPurpose } from '@pressedoils/shared'
import { ShieldCheck } from 'lucide-react'
import { ApiRequestError, sendOtpCode, verifyAuthOtp, verifyOtpCode } from '@/lib/api'
import { useCart } from '@/lib/cart'

interface MobileOtpPanelProps {
  purpose: OtpPurpose
  phone: string
  onPhoneChange?: (nextPhone: string) => void
  lockedPhone?: boolean
  title?: string
  description?: string
  sendLabel?: string
  verifiedLabel?: string
  onVerified: (result: {
    phone: string
    verificationToken: string | null
    customer?: CustomerProfileDto
    isNewAccount?: boolean
  }) => void
}

export function MobileOtpPanel({
  purpose,
  phone,
  onPhoneChange,
  lockedPhone = false,
  title = 'Continue with your mobile number',
  description,
  sendLabel = 'Send OTP',
  verifiedLabel = 'Verified ✓',
  onVerified,
}: MobileOtpPanelProps) {
  const { getSessionToken, setSessionToken, smsOtpReady } = useCart()
  const [challengeId, setChallengeId] = useState<string | null>(null)
  const [maskedPhone, setMaskedPhone] = useState<string | null>(null)
  const [otpInput, setOtpInput] = useState('')
  const [cooldownSeconds, setCooldownSeconds] = useState(0)
  const [captchaRequired, setCaptchaRequired] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [verifiedDone, setVerifiedDone] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    if (cooldownSeconds <= 0) return
    const id = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0))
    }, 1000)
    return () => window.clearInterval(id)
  }, [cooldownSeconds])

  function handlePhoneEdit(nextVal: string) {
    setVerifiedDone(false)
    setChallengeId(null)
    setMaskedPhone(null)
    setOtpInput('')
    setStatusMessage(null)
    setErrorMessage(null)
    onPhoneChange?.(nextVal)
  }

  async function handleSend() {
    if (busy || cooldownSeconds > 0 || !phone.trim()) return
    setErrorMessage(null)
    setStatusMessage(null)
    setBusy(true)
    try {
      const { data, nextSessionToken } = await sendOtpCode(
        {
          phone: phone.trim(),
          purpose,
          ...(turnstileToken.trim() ? { turnstileToken: turnstileToken.trim() } : {}),
        },
        { sessionToken: getSessionToken() },
      )
      if (nextSessionToken) {
        setSessionToken(nextSessionToken)
      }
      setChallengeId(data.challengeId)
      setMaskedPhone(data.maskedPhone)
      setCaptchaRequired(data.captchaRequired)
      const cooldownSec = Math.max(
        1,
        Math.ceil((new Date(data.resendAvailableAt).getTime() - Date.now()) / 1000),
      )
      setCooldownSeconds(cooldownSec)
      setStatusMessage(`6-digit OTP sent to ${data.maskedPhone}. Valid for 5 minutes.`)
    } catch (err) {
      if (err instanceof ApiRequestError && err.captchaRequired) {
        setCaptchaRequired(true)
      }
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send OTP right now.')
    } finally {
      setBusy(false)
    }
  }

  async function handleVerify() {
    if (busy || !challengeId || otpInput.length !== 6) return
    setErrorMessage(null)
    setStatusMessage(null)
    setBusy(true)
    try {
      if (purpose === 'ACCOUNT_LOGIN' || purpose === 'COD_CHECKOUT') {
        const { data, nextSessionToken } = await verifyAuthOtp(
          {
            challengeId,
            phone: phone.trim(),
            code: otpInput.trim(),
            purpose,
          },
          { sessionToken: getSessionToken() },
        )
        if (nextSessionToken) {
          setSessionToken(nextSessionToken)
        }
        setVerifiedDone(true)
        setStatusMessage(
          data.isNewAccount
            ? `Account created & signed in (${data.customer.maskedPhone}).`
            : `Signed in cleanly (${data.customer.maskedPhone}).`,
        )
        onVerified({
          phone: data.customer.phone,
          verificationToken: data.verificationToken,
          customer: data.customer,
          isNewAccount: data.isNewAccount,
        })
      } else {
        const { data, nextSessionToken } = await verifyOtpCode(
          {
            challengeId,
            phone: phone.trim(),
            code: otpInput.trim(),
            purpose,
          },
          { sessionToken: getSessionToken() },
        )
        if (nextSessionToken) {
          setSessionToken(nextSessionToken)
        }
        setVerifiedDone(true)
        setStatusMessage('Mobile number verified.')
        onVerified({
          phone: phone.trim(),
          verificationToken: data.verificationToken,
        })
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'OTP verification failed.')
    } finally {
      setBusy(false)
    }
  }

  if (!smsOtpReady) {
    return (
      <div className="border-forest/20 bg-champagne/40 border p-4 text-xs">
        <p className="text-forest font-semibold">{title}</p>
        <p className="text-sage mt-1">
          SMS verification is currently unavailable. Please contact support if you need help.
        </p>
      </div>
    )
  }

  return (
    <div className="border-forest/20 bg-champagne/40 space-y-3 border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-forest flex items-center gap-2 text-xs font-semibold tracking-[0.16em] uppercase">
          <ShieldCheck className="text-bronze size-4 shrink-0" aria-hidden />
          {title}
        </p>
        {verifiedDone ? (
          <span className="text-success text-xs font-semibold">{verifiedLabel}</span>
        ) : null}
      </div>

      {description ? <p className="text-sage text-xs leading-relaxed">{description}</p> : null}

      {!lockedPhone ? (
        <div>
          <label
            htmlFor={`otp-phone-${purpose}`}
            className="text-sage mb-1 block text-[11px] font-semibold tracking-[0.16em] uppercase"
          >
            Indian mobile number
          </label>
          <input
            id={`otp-phone-${purpose}`}
            type="tel"
            autoComplete="tel-national"
            value={phone}
            onChange={(e) => handlePhoneEdit(e.target.value)}
            placeholder="10-digit mobile (e.g. 9876543210)"
            className="border-forest/30 bg-ivory text-forest placeholder:text-sage/70 focus-visible:border-forest min-h-11 w-full border px-3.5 font-mono text-sm"
          />
        </div>
      ) : null}

      {!verifiedDone ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || cooldownSeconds > 0 || !phone.trim()}
            onClick={() => void handleSend()}
            className="border-forest text-forest hover:bg-forest hover:text-ivory min-h-11 border px-4 text-xs font-semibold tracking-[0.16em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45"
          >
            {cooldownSeconds > 0
              ? `Resend in ${cooldownSeconds}s`
              : challengeId
                ? 'Resend OTP'
                : sendLabel}
          </button>

          {challengeId ? (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                aria-label="6-digit SMS OTP"
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit OTP"
                className="border-forest/30 bg-ivory text-forest min-h-11 w-36 border px-3 font-mono text-sm tracking-[0.2em]"
              />
              <button
                type="button"
                disabled={busy || otpInput.length !== 6}
                onClick={() => void handleVerify()}
                className="bg-forest text-ivory hover:bg-ink min-h-11 px-4 text-xs font-semibold tracking-[0.16em] uppercase transition-colors disabled:cursor-not-allowed disabled:opacity-45"
              >
                Verify OTP
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {captchaRequired && !verifiedDone ? (
        <div className="space-y-1">
          <label
            htmlFor={`turnstile-${purpose}`}
            className="text-sage block text-[11px] font-medium"
          >
            Security check token (Turnstile verification triggered)
          </label>
          <input
            id={`turnstile-${purpose}`}
            type="text"
            value={turnstileToken}
            onChange={(e) => setTurnstileToken(e.target.value)}
            placeholder="Complete CAPTCHA / paste verification token"
            className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 font-mono text-xs"
          />
        </div>
      ) : null}

      {statusMessage ? (
        <p role="status" className="text-success text-xs">
          {statusMessage}
          {maskedPhone && !statusMessage.includes(maskedPhone) ? ` (${maskedPhone})` : ''}
        </p>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="text-error text-xs">
          {errorMessage}
        </p>
      ) : null}
    </div>
  )
}
