'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { type AccountOverviewResponseDto, formatPaiseToInr } from '@pressedoils/shared'
import { Download, LogOut, MapPin, Package, ShieldAlert, Trash2, User } from 'lucide-react'
import {
  createSavedAddress,
  deleteDpdpCustomerAccount,
  deleteSavedAddress,
  exportDpdpCustomerData,
  fetchAccountOverview,
  logoutAccount,
  updateAccountProfile,
} from '@/lib/api'
import { useCart } from '@/lib/cart'
import { MobileOtpPanel } from './mobile-otp-panel'

function SectionFeedback({
  feedback,
}: {
  feedback: { kind: 'success' | 'error'; text: string } | null
}) {
  if (!feedback) return null
  return (
    <p
      role={feedback.kind === 'error' ? 'alert' : 'status'}
      className={
        feedback.kind === 'error'
          ? 'border-error/40 bg-error-bg text-error border p-3 text-xs'
          : 'border-gold/40 bg-champagne/60 text-forest border p-3 text-xs'
      }
    >
      {feedback.text}
    </p>
  )
}

export function AccountClient() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextPath = searchParams.get('next')
  const { setSessionToken } = useCart()

  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<AccountOverviewResponseDto | null>(null)
  const [loginPhone, setLoginPhone] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const [profileName, setProfileName] = useState('')
  const [profileEmail, setProfileEmail] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)

  const [addrName, setAddrName] = useState('')
  const [addrPhone, setAddrPhone] = useState('')
  const [addrLine1, setAddrLine1] = useState('')
  const [addrLine2, setAddrLine2] = useState('')
  const [addrCity, setAddrCity] = useState('')
  const [addrState, setAddrState] = useState('')
  const [addrPincode, setAddrPincode] = useState('')
  const [savingAddr, setSavingAddr] = useState(false)

  const [dpdpMode, setDpdpMode] = useState<'none' | 'export' | 'delete'>('none')
  const [dpdpReviewAction, setDpdpReviewAction] = useState<'DELETE' | 'ANONYMISE'>('DELETE')
  const [dpdpBusy, setDpdpBusy] = useState(false)
  const [profileFeedback, setProfileFeedback] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const [addressFeedback, setAddressFeedback] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const [dpdpFeedback, setDpdpFeedback] = useState<{
    kind: 'success' | 'error'
    text: string
  } | null>(null)
  const dpdpPanelRef = useRef<HTMLDivElement | null>(null)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setErrorMessage(null)
    try {
      const data = await fetchAccountOverview()
      setOverview(data)
      if (data) {
        setProfileName(data.customer.name)
        setProfileEmail(data.customer.email ?? '')
        setAddrName((prev) => prev || data.customer.name)
        setAddrPhone((prev) => prev || data.customer.phone)
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to load account right now.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  useEffect(() => {
    if (dpdpMode !== 'none') {
      dpdpPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [dpdpMode])

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault()
    if (savingProfile) return
    setSavingProfile(true)
    setErrorMessage(null)
    setStatusMessage(null)
    setProfileFeedback(null)
    try {
      await updateAccountProfile({
        name: profileName.trim(),
        email: profileEmail.trim() ? profileEmail.trim() : null,
      })
      const msg = 'Profile details updated.'
      setStatusMessage(msg)
      setProfileFeedback({ kind: 'success', text: msg })
      await loadOverview()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update profile.'
      setErrorMessage(msg)
      setProfileFeedback({ kind: 'error', text: msg })
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleCreateAddress(e: FormEvent) {
    e.preventDefault()
    if (savingAddr) return
    setSavingAddr(true)
    setErrorMessage(null)
    setStatusMessage(null)
    setAddressFeedback(null)
    try {
      await createSavedAddress({
        name: addrName.trim(),
        phone: addrPhone.trim(),
        line1: addrLine1.trim(),
        ...(addrLine2.trim() ? { line2: addrLine2.trim() } : {}),
        city: addrCity.trim(),
        state: addrState.trim(),
        pincode: addrPincode.trim(),
        isDefault: (overview?.addresses.length ?? 0) === 0,
      })
      setAddrLine1('')
      setAddrLine2('')
      setAddrCity('')
      setAddrState('')
      setAddrPincode('')
      const msg = 'Delivery address saved.'
      setStatusMessage(msg)
      setAddressFeedback({ kind: 'success', text: msg })
      await loadOverview()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to save address.'
      setErrorMessage(msg)
      setAddressFeedback({ kind: 'error', text: msg })
    } finally {
      setSavingAddr(false)
    }
  }

  async function handleDeleteAddress(id: string) {
    setErrorMessage(null)
    setAddressFeedback(null)
    try {
      await deleteSavedAddress(id)
      const msg = 'Saved address removed.'
      setStatusMessage(msg)
      setAddressFeedback({ kind: 'success', text: msg })
      await loadOverview()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to remove address.'
      setErrorMessage(msg)
      setAddressFeedback({ kind: 'error', text: msg })
    }
  }

  async function handleLogout(allDevices: boolean) {
    setErrorMessage(null)
    try {
      await logoutAccount(allDevices)
      setOverview(null)
      setStatusMessage(allDevices ? 'Signed out of all devices.' : 'Signed out.')
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Sign out failed.')
    }
  }

  async function handleDpdpVerified(verificationToken: string | null) {
    if (!verificationToken || dpdpBusy) return
    setDpdpBusy(true)
    setErrorMessage(null)
    setStatusMessage(null)
    setDpdpFeedback(null)
    try {
      if (dpdpMode === 'export') {
        const { data, nextSessionToken } = await exportDpdpCustomerData(verificationToken)
        if (nextSessionToken) setSessionToken(nextSessionToken)
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `pressedoils-dpdp-export-${new Date().toISOString().slice(0, 10)}.json`
        document.body.appendChild(a)
        a.click()
        a.remove()
        URL.revokeObjectURL(url)
        const msg = 'Your DPDP personal data export has been downloaded.'
        setStatusMessage(msg)
        setDpdpFeedback({ kind: 'success', text: msg })
        setDpdpMode('none')
      } else if (dpdpMode === 'delete') {
        const { data, nextSessionToken } = await deleteDpdpCustomerAccount(verificationToken, {
          reviewAction: dpdpReviewAction,
        })
        if (nextSessionToken) setSessionToken(nextSessionToken)
        setOverview(null)
        setDpdpMode('none')
        setStatusMessage(data.message)
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'DPDP request could not complete.'
      setErrorMessage(msg)
      setDpdpFeedback({ kind: 'error', text: msg })
    } finally {
      setDpdpBusy(false)
    }
  }

  if (loading) {
    return <div className="mx-auto max-w-4xl px-5 pt-32 pb-20 text-sm">Loading your account…</div>
  }

  if (!overview) {
    return (
      <div className="mx-auto max-w-xl px-5 pt-32 pb-20">
        <p className="text-bronze text-xs font-semibold tracking-[0.24em] uppercase">
          Customer account
        </p>
        <h1 className="mt-2 font-serif text-4xl font-medium">Continue with your mobile number</h1>
        <p className="text-sage mt-3 text-sm leading-relaxed">
          One mobile OTP flow for new and returning customers. Any previous guest orders placed with
          your number attach automatically.
        </p>

        {statusMessage ? (
          <p
            role="status"
            className="border-gold/40 bg-champagne/60 text-forest mt-6 border p-4 text-xs"
          >
            {statusMessage}
          </p>
        ) : null}
        {errorMessage ? (
          <p
            role="alert"
            className="border-error/40 bg-error-bg text-error mt-6 border p-4 text-xs"
          >
            {errorMessage}
          </p>
        ) : null}

        <div className="mt-6">
          <MobileOtpPanel
            purpose="ACCOUNT_LOGIN"
            phone={loginPhone}
            onPhoneChange={setLoginPhone}
            title="Sign in with SMS OTP"
            description="We verify your Indian mobile number via 6-digit OTP and sign you in with an HttpOnly session cookie."
            sendLabel="Send sign-in OTP"
            onVerified={() => {
              if (nextPath && nextPath.startsWith('/')) {
                router.push(nextPath)
              } else {
                void loadOverview()
              }
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-10 px-5 pt-28 pb-20 md:px-10">
      <div className="border-forest/15 flex flex-wrap items-start justify-between gap-4 border-b pb-6">
        <div>
          <p className="text-bronze text-xs font-semibold tracking-[0.24em] uppercase">
            Verified mobile account
          </p>
          <h1 className="mt-1 font-serif text-4xl font-medium">
            {overview.customer.name === 'Customer' ? 'Welcome back' : overview.customer.name}
          </h1>
          <p className="text-sage mt-1 font-mono text-xs">{overview.customer.maskedPhone}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleLogout(false)}
            className="border-forest/30 text-forest hover:border-forest inline-flex min-h-11 items-center gap-2 border px-4 text-xs font-semibold tracking-[0.14em] uppercase"
          >
            <LogOut className="size-4" aria-hidden />
            Sign out
          </button>
          <button
            type="button"
            onClick={() => void handleLogout(true)}
            className="border-forest/20 text-sage hover:text-forest inline-flex min-h-11 items-center border px-4 text-xs font-semibold tracking-[0.14em] uppercase"
          >
            Sign out all devices
          </button>
        </div>
      </div>

      {statusMessage ? (
        <p role="status" className="border-gold/40 bg-champagne/60 text-forest border p-4 text-xs">
          {statusMessage}
        </p>
      ) : null}
      {errorMessage ? (
        <p role="alert" className="border-error/40 bg-error-bg text-error border p-4 text-xs">
          {errorMessage}
        </p>
      ) : null}

      {/* Order history */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="flex items-center gap-2 font-serif text-2xl font-medium">
            <Package className="text-bronze size-5" aria-hidden />
            Your orders ({overview.orders.length})
          </h2>
          <Link
            href="/track"
            className="text-bronze text-xs font-semibold tracking-[0.14em] uppercase underline underline-offset-4"
          >
            Track by order number
          </Link>
        </div>

        {overview.orders.length === 0 ? (
          <div className="border-forest/15 bg-ivory border p-6 text-sm">
            <p className="text-sage">You haven&apos;t placed an order yet.</p>
            <Link
              href="/shop"
              className="bg-forest text-ivory hover:bg-ink mt-4 inline-flex min-h-11 items-center px-6 text-xs font-semibold tracking-[0.18em] uppercase"
            >
              Explore fresh oils
            </Link>
          </div>
        ) : (
          <ul className="divide-forest/15 border-forest/15 bg-ivory divide-y border">
            {overview.orders.map((ord) => (
              <li
                key={ord.id}
                className="flex flex-wrap items-center justify-between gap-4 p-4 sm:px-6"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-mono text-sm font-semibold">{ord.orderNumber}</p>
                  <p className="text-ink/85 text-xs">{ord.firstItemSummary}</p>
                  <p className="text-sage text-xs">
                    {new Date(ord.createdAt).toLocaleDateString('en-IN')} ·{' '}
                    {ord.orderStatus.replace(/_/g, ' ')}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <span className="font-serif text-xl font-medium tabular-nums">
                    {formatPaiseToInr(ord.totalPaise)}
                  </span>
                  <Link
                    href={`/account/orders/${encodeURIComponent(ord.orderNumber)}`}
                    className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center border px-4 text-xs font-semibold tracking-[0.14em] uppercase transition-colors"
                  >
                    View receipt
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Profile & Saved Addresses */}
      <div className="grid gap-8 lg:grid-cols-2">
        <section className="border-forest/15 bg-ivory space-y-4 border p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-serif text-2xl font-medium">
            <User className="text-bronze size-5" aria-hidden />
            Profile
          </h2>
          <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4">
            <div className="space-y-1">
              <label
                htmlFor="profile-name"
                className="text-sage block text-[11px] font-semibold uppercase"
              >
                Full name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                minLength={2}
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 text-sm"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="profile-email"
                className="text-sage block text-[11px] font-semibold uppercase"
              >
                Receipt email <span className="font-normal normal-case">(optional)</span>
              </label>
              <input
                id="profile-email"
                type="email"
                value={profileEmail}
                onChange={(e) => setProfileEmail(e.target.value)}
                placeholder="you@example.com"
                className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 text-sm"
              />
              {overview.customer.email && !overview.customer.emailVerified ? (
                <p className="text-sage text-[11px]">
                  Used for order receipts; mobile OTP remains your verified sign-in credential.
                </p>
              ) : null}
            </div>
            <SectionFeedback feedback={profileFeedback} />
            <button
              type="submit"
              disabled={savingProfile}
              className="bg-forest text-ivory hover:bg-ink min-h-11 px-6 text-xs font-semibold tracking-[0.16em] uppercase transition-colors disabled:opacity-45"
            >
              {savingProfile ? 'Saving…' : 'Save profile'}
            </button>
          </form>
        </section>

        <section className="border-forest/15 bg-ivory space-y-4 border p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-serif text-2xl font-medium">
            <MapPin className="text-bronze size-5" aria-hidden />
            Saved delivery addresses
          </h2>

          {overview.addresses.length > 0 ? (
            <ul className="space-y-3">
              {overview.addresses.map((addr) => (
                <li
                  key={addr.id}
                  className="border-forest/15 bg-champagne/30 flex items-start justify-between gap-3 border p-3 text-xs"
                >
                  <div>
                    <p className="text-forest font-semibold">
                      {addr.name}
                      {addr.isDefault ? (
                        <span className="text-bronze ml-2 text-[10px] uppercase">Default</span>
                      ) : null}
                    </p>
                    <p className="text-ink/85 mt-0.5">
                      {addr.line1}
                      {addr.line2 ? `, ${addr.line2}` : ''}
                    </p>
                    <p className="text-sage">
                      {addr.city}, {addr.state} – {addr.pincode}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Delete address ${addr.line1}`}
                    onClick={() => void handleDeleteAddress(addr.id)}
                    className="text-error hover:bg-error-bg flex size-11 shrink-0 items-center justify-center"
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sage text-xs">No saved delivery addresses yet.</p>
          )}

          <form
            onSubmit={(e) => void handleCreateAddress(e)}
            className="border-forest/15 space-y-3 border-t pt-4"
          >
            <p className="text-bronze text-xs font-semibold tracking-[0.14em] uppercase">
              Add new address
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                type="text"
                required
                placeholder="Recipient name"
                value={addrName}
                onChange={(e) => setAddrName(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 border px-3 text-sm"
              />
              <input
                type="tel"
                required
                placeholder="Mobile number"
                value={addrPhone}
                onChange={(e) => setAddrPhone(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 border px-3 font-mono text-sm"
              />
              <input
                type="text"
                required
                placeholder="House / street address"
                value={addrLine1}
                onChange={(e) => setAddrLine1(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 border px-3 text-sm sm:col-span-2"
              />
              <input
                type="text"
                placeholder="City"
                required
                value={addrCity}
                onChange={(e) => setAddrCity(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 border px-3 text-sm"
              />
              <input
                type="text"
                placeholder="State"
                required
                value={addrState}
                onChange={(e) => setAddrState(e.target.value)}
                className="border-forest/30 bg-ivory text-forest min-h-11 border px-3 text-sm"
              />
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                placeholder="6-digit Pincode"
                value={addrPincode}
                onChange={(e) => setAddrPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="border-forest/30 bg-ivory text-forest min-h-11 border px-3 font-mono text-sm"
              />
            </div>
            <SectionFeedback feedback={addressFeedback} />
            <button
              type="submit"
              disabled={savingAddr}
              className="border-forest text-forest hover:bg-forest hover:text-ivory min-h-11 border px-5 text-xs font-semibold tracking-[0.16em] uppercase transition-colors disabled:opacity-45"
            >
              {savingAddr ? 'Saving…' : 'Save address'}
            </button>
          </form>
        </section>
      </div>

      {/* DPDP Export & Account Deletion */}
      <section className="border-forest/15 bg-champagne/40 space-y-4 border p-5 sm:p-7">
        <h2 className="flex items-center gap-2 font-serif text-2xl font-medium">
          <ShieldAlert className="text-bronze size-5" aria-hidden />
          Your data &amp; privacy rights (DPDP Act)
        </h2>
        <p className="text-sage text-xs leading-relaxed">
          Both exporting your personal data and deleting your account require a fresh SMS OTP for
          your protection. Deletion anonymizes your profile, removes saved addresses, revokes all
          sessions, and keeps statutory order amounts restricted until scheduled retention purge.
        </p>
        <SectionFeedback feedback={dpdpFeedback} />
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => setDpdpMode((m) => (m === 'export' ? 'none' : 'export'))}
            className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center gap-2 border px-5 text-xs font-semibold tracking-[0.14em] uppercase transition-colors"
          >
            <Download className="size-4" aria-hidden />
            Export my data (JSON)
          </button>
          <button
            type="button"
            onClick={() => setDpdpMode((m) => (m === 'delete' ? 'none' : 'delete'))}
            className="border-error/40 text-error hover:bg-error-bg inline-flex min-h-11 items-center gap-2 border px-5 text-xs font-semibold tracking-[0.14em] uppercase transition-colors"
          >
            <Trash2 className="size-4" aria-hidden />
            Delete my account
          </button>
        </div>

        <div ref={dpdpPanelRef} className="space-y-4">
          {dpdpMode === 'delete' ? (
            <div className="border-forest/15 bg-ivory/70 space-y-2 border p-4 text-xs">
              <p className="text-forest font-semibold">
                What should happen to your published reviews?
              </p>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="dpdp-review-action"
                  checked={dpdpReviewAction === 'DELETE'}
                  onChange={() => setDpdpReviewAction('DELETE')}
                />
                <span>Delete my reviews permanently</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="radio"
                  name="dpdp-review-action"
                  checked={dpdpReviewAction === 'ANONYMISE'}
                  onChange={() => setDpdpReviewAction('ANONYMISE')}
                />
                <span>Keep my reviews anonymised as &ldquo;Verified Customer&rdquo;</span>
              </label>
            </div>
          ) : null}

          {dpdpMode !== 'none' ? (
            <MobileOtpPanel
              purpose={dpdpMode === 'export' ? 'DPDP_EXPORT' : 'DPDP_DELETE'}
              phone={overview.customer.phone}
              lockedPhone
              title={
                dpdpMode === 'export'
                  ? 'Confirm SMS OTP to download personal data export'
                  : 'Confirm SMS OTP to permanently delete account'
              }
              description={
                dpdpMode === 'delete'
                  ? 'Blocked if any order is still open or a refund is pending. You will receive SMS & email confirmation once complete.'
                  : 'Downloads a direct JSON copy of your profile, saved addresses, and orders.'
              }
              onVerified={(res) => void handleDpdpVerified(res.verificationToken)}
            />
          ) : null}
        </div>
      </section>
    </div>
  )
}
