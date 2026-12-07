'use client'

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { X } from 'lucide-react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import { adminApi } from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert } from '@/lib/form-validation'

type AdminsList = Awaited<ReturnType<typeof adminApi.listAdmins>>
type SessionsList = Awaited<ReturnType<typeof adminApi.listSessions>>
type PickupList = Awaited<ReturnType<typeof adminApi.listPickupLocations>>

function SettingsContent({ ctx }: { ctx: AdminShellContext }) {
  const [brandName, setBrandName] = useState('')
  const [fssaiNumber, setFssaiNumber] = useState('')
  const [supportEmail, setSupportEmail] = useState('')
  const [supportPhone, setSupportPhone] = useState('')
  const [registeredAddress, setRegisteredAddress] = useState('')

  const [legalApproved, setLegalApproved] = useState(false)
  const [codEnabled, setCodEnabled] = useState(false)
  const [freeShippingEnabled, setFreeShippingEnabled] = useState(false)
  const [freeShippingThresholdRupees, setFreeShippingThresholdRupees] = useState('999')
  const [defaultShippingRupees, setDefaultShippingRupees] = useState('70')
  const [showTaxBreakdown, setShowTaxBreakdown] = useState(false)
  const [gstRateBps, setGstRateBps] = useState('500')
  const [gstHsn, setGstHsn] = useState('1508')
  const [dpdpDays, setDpdpDays] = useState('2920')

  const [admins, setAdmins] = useState<AdminsList>([])
  const [sessions, setSessions] = useState<SessionsList>([])
  const [pickups, setPickups] = useState<PickupList>([])
  const [inviteEmail, setInviteEmail] = useState('')
  const [issuedSetup, setIssuedSetup] = useState<{
    url: string
    email: string
    emailSent: boolean
    emailError: string | null
  } | null>(null)
  const [removeTarget, setRemoveTarget] = useState<{ id: string; email: string } | null>(null)
  const [removingStaff, setRemovingStaff] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const issuedSetupRef = useRef<HTMLDivElement | null>(null)

  const [storeName, setStoreName] = useState('')
  const [storeAddr, setStoreAddr] = useState('')
  const [storeHours, setStoreHours] = useState('')

  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  const { runWithStepUp } = ctx

  const load = useCallback(async () => {
    setError(null)
    try {
      const data = await runWithStepUp(async () => {
        const [snap, adminRows, sessionRows, pickupRows] = await Promise.all([
          adminApi.getSettingsSnapshot(),
          adminApi.listAdmins(),
          adminApi.listSessions(),
          adminApi.listPickupLocations(),
        ])
        return { snap, adminRows, sessionRows, pickupRows }
      })
      if (!data) return
      const pub = data.snap.publicSettings
      setBrandName(pub.brandName)
      setFssaiNumber(pub.fssaiNumber)
      setSupportEmail(pub.supportEmail.includes('TODO') ? '' : pub.supportEmail)
      setSupportPhone(pub.supportPhone.includes('TODO') ? '' : pub.supportPhone)
      setRegisteredAddress(pub.registeredAddress)
      setLegalApproved(pub.legalPagesApproved)
      setCodEnabled(pub.codEnabled)
      setFreeShippingEnabled(pub.freeShippingEnabled)
      setFreeShippingThresholdRupees(String((pub.freeShippingThresholdPaise ?? 99900) / 100))
      setDefaultShippingRupees(String(pub.defaultShippingPaise / 100))
      setShowTaxBreakdown(pub.showTaxBreakdown)
      setGstRateBps(String(pub.gstRateBps))
      setGstHsn(data.snap.gstHsnDefault ?? '1508')
      setDpdpDays(String(data.snap.dpdpRetentionDays))
      setAdmins(data.adminRows)
      setSessions(data.sessionRows)
      setPickups(data.pickupRows)
    } catch (err) {
      notifyAdminError(err, 'Unable to load settings', setError)
    }
  }, [runWithStepUp])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!removeTarget || removingStaff) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setRemoveTarget(null)
        setRemoveError(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [removeTarget, removingStaff])

  useEffect(() => {
    if (issuedSetup) {
      issuedSetupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    }
  }, [issuedSetup])

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setStatus(null)
    try {
      const updated = await ctx.runWithStepUp(() =>
        adminApi.updateSettings({
          ...(supportEmail.includes('@')
            ? {
                storeInfo: {
                  brandName: brandName.trim(),
                  fssaiNumber: fssaiNumber.trim(),
                  supportEmail: supportEmail.trim(),
                  supportPhone: supportPhone.trim(),
                  registeredAddress: registeredAddress.trim(),
                },
              }
            : {}),
          legalPages: { approved: legalApproved },
          cod: { enabled: codEnabled },
          freeShipping: {
            enabled: freeShippingEnabled,
            thresholdPaise: Math.round(Number(freeShippingThresholdRupees) * 100),
          },
          defaultShippingPaise: {
            amountPaise: Math.round(Number(defaultShippingRupees) * 100),
          },
          taxDisplay: { showTaxBreakdown },
          gstConfig: {
            rateBps: Number(gstRateBps) || 500,
            includedInPrice: true,
            hsnCode: gstHsn.trim() || '1508',
          },
          dpdpRetention: { retentionDays: Number(dpdpDays) || 2920 },
        }),
      )
      if (updated) {
        const msg = 'Store, tax, shipping, COD, and DPDP settings updated (audit logged).'
        setStatus(msg)
        pushAdminAlert({ kind: 'success', title: msg })
      }
    } catch (err) {
      notifyAdminError(err, 'Settings update failed', setError)
    }
  }

  function presentSetupResult(
    res: {
      email: string
      setupToken: string
      emailSent: boolean
      emailError: string | null
    },
    actionLabel: 'invite' | 'reset',
  ) {
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    setIssuedSetup({
      url: `${origin}/setup#${res.setupToken}`,
      email: res.email,
      emailSent: res.emailSent,
      emailError: res.emailError,
    })
    if (res.emailSent) {
      const title =
        actionLabel === 'invite'
          ? `Invite email sent to ${res.email}`
          : `2FA reset email sent to ${res.email}`
      setStatus(title)
      pushAdminAlert({ kind: 'success', title })
    } else {
      const title =
        actionLabel === 'invite'
          ? `Staff account ready for ${res.email} — share setup link manually`
          : `2FA reset ready for ${res.email} — share setup link manually`
      pushAdminAlert({
        kind: 'info',
        title,
        message: res.emailError ?? 'Automatic email could not be delivered.',
      })
    }
  }

  async function handleInviteStaff(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setStatus(null)
    setIssuedSetup(null)
    try {
      const res = await ctx.runWithStepUp(() => adminApi.inviteStaff(inviteEmail.trim()))
      if (res) {
        presentSetupResult(res, 'invite')
        setInviteEmail('')
        await load()
      }
    } catch (err) {
      notifyAdminError(err, 'Failed to invite staff', setError)
    }
  }

  async function handleReset2fa(adminId: string) {
    setError(null)
    setStatus(null)
    setIssuedSetup(null)
    try {
      const res = await ctx.runWithStepUp(() => adminApi.resetStaff2fa(adminId))
      if (res) {
        presentSetupResult(res, 'reset')
        await load()
      }
    } catch (err) {
      notifyAdminError(err, 'Failed to reset 2FA', setError)
    }
  }

  async function handleConfirmRemoveStaff() {
    if (!removeTarget || removingStaff) return
    setError(null)
    setRemoveError(null)
    setStatus(null)
    setRemovingStaff(true)
    try {
      const res = await ctx.runWithStepUp(() => adminApi.removeStaffAdmin(removeTarget.id))
      if (res) {
        const msg = `Permanently removed staff access for ${res.email}.`
        setStatus(msg)
        pushAdminAlert({ kind: 'success', title: msg })
        setRemoveTarget(null)
        setRemoveError(null)
        await load()
      }
    } catch (err) {
      const msg = notifyAdminError(err, 'Failed to remove staff account', setError)
      setRemoveError(msg)
    } finally {
      setRemovingStaff(false)
    }
  }

  async function handleCreatePickup(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const res = await ctx.runWithStepUp(() =>
        adminApi.createPickupLocation({
          name: storeName.trim(),
          address: storeAddr.trim(),
          hours: storeHours.trim(),
          prepTimeMinutes: 30,
          isActive: false,
        }),
      )
      if (res) {
        setStoreName('')
        setStoreAddr('')
        setStoreHours('')
        pushAdminAlert({ kind: 'success', title: 'Pickup store added (inactive by default)' })
        await load()
      }
    } catch (err) {
      notifyAdminError(err, 'Failed to add pickup location', setError)
    }
  }

  return (
    <div className="space-y-8">
      {status ? (
        <div
          role="status"
          className="border-success/40 bg-success-bg text-success border p-3 text-xs"
        >
          {status}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      <form
        onSubmit={handleSaveSettings}
        className="border-forest/15 bg-ivory grid gap-4 border p-5 sm:grid-cols-2"
      >
        <h2 className="font-serif text-2xl font-medium sm:col-span-2">
          Store, Legal, Tax, Shipping &amp; DPDP Settings (Step-Up Required)
        </h2>

        <input
          type="text"
          placeholder="Brand name"
          value={brandName}
          onChange={(e) => setBrandName(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="text"
          placeholder="FSSAI licence number"
          value={fssaiNumber}
          onChange={(e) => setFssaiNumber(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="email"
          placeholder="Support email"
          value={supportEmail}
          onChange={(e) => setSupportEmail(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="text"
          placeholder="Support phone"
          value={supportPhone}
          onChange={(e) => setSupportPhone(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="text"
          placeholder="Registered address"
          value={registeredAddress}
          onChange={(e) => setRegisteredAddress(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs sm:col-span-2"
        />

        <div className="grid grid-cols-2 gap-3 sm:col-span-2 sm:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="set-ship-def" className="text-sage block text-[11px] uppercase">
              Default shipping (₹)
            </label>
            <input
              id="set-ship-def"
              type="number"
              value={defaultShippingRupees}
              onChange={(e) => setDefaultShippingRupees(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="set-free-thresh" className="text-sage block text-[11px] uppercase">
              Free shipping threshold (₹)
            </label>
            <input
              id="set-free-thresh"
              type="number"
              value={freeShippingThresholdRupees}
              onChange={(e) => setFreeShippingThresholdRupees(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="set-gst-bps" className="text-sage block text-[11px] uppercase">
              GST rate (bps)
            </label>
            <input
              id="set-gst-bps"
              type="number"
              value={gstRateBps}
              onChange={(e) => setGstRateBps(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="set-dpdp-days" className="text-sage block text-[11px] uppercase">
              DPDP retention (days)
            </label>
            <input
              id="set-dpdp-days"
              type="number"
              value={dpdpDays}
              onChange={(e) => setDpdpDays(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-xs"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-5 text-xs sm:col-span-2">
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={legalApproved}
              onChange={(e) => setLegalApproved(e.target.checked)}
              className="accent-forest size-4"
            />
            Legal pages approved (enables checkout)
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={codEnabled}
              onChange={(e) => setCodEnabled(e.target.checked)}
              className="accent-forest size-4"
            />
            COD enabled
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={freeShippingEnabled}
              onChange={(e) => setFreeShippingEnabled(e.target.checked)}
              className="accent-forest size-4"
            />
            Free shipping promo
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={showTaxBreakdown}
              onChange={(e) => setShowTaxBreakdown(e.target.checked)}
              className="accent-forest size-4"
            />
            Show GST breakdown
          </label>
        </div>

        <div className="flex justify-end sm:col-span-2">
          <button
            type="submit"
            className="bg-forest text-ivory hover:bg-ink min-h-11 px-6 text-xs font-semibold uppercase"
          >
            Save Settings
          </button>
        </div>
      </form>

      {/* Pickup Stores */}
      <section className="border-forest/15 bg-ivory space-y-4 border p-5 text-xs">
        <h2 className="font-serif text-2xl font-medium">Pickup Stores</h2>
        <div className="space-y-2">
          {pickups.map((loc) => (
            <div
              key={loc.id}
              className="border-forest/15 flex flex-wrap items-center justify-between gap-2 border p-3"
            >
              <div>
                <p className="font-semibold">
                  {loc.name} {loc.isSample ? '(SAMPLE)' : ''}
                </p>
                <p className="text-sage">
                  {loc.address} · {loc.hours}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void ctx
                    .runWithStepUp(() =>
                      adminApi.updatePickupLocation(loc.id, { isActive: !loc.isActive }),
                    )
                    .then((res) => {
                      if (res) {
                        pushAdminAlert({
                          kind: 'success',
                          title: `${loc.name} ${loc.isActive ? 'deactivated' : 'activated'}`,
                        })
                        return load()
                      }
                    })
                    .catch((err) => notifyAdminError(err, 'Pickup store update failed', setError))
                }
                className={
                  loc.isActive
                    ? 'border-bronze/60 text-bronze hover:border-bronze hover:bg-bronze hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase'
                    : 'border-success/55 text-success hover:border-success hover:bg-success hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase'
                }
              >
                {loc.isActive ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          ))}
        </div>
        <form onSubmit={handleCreatePickup} className="grid gap-2 sm:grid-cols-4">
          <input
            type="text"
            required
            placeholder="Store name"
            value={storeName}
            onChange={(e) => setStoreName(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Full store address"
            value={storeAddr}
            onChange={(e) => setStoreAddr(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
          />
          <input
            type="text"
            required
            placeholder="Hours (Mon-Sat 9am-7pm)"
            value={storeHours}
            onChange={(e) => setStoreHours(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
          />
          <button
            type="submit"
            className="bg-forest text-ivory min-h-11 px-4 text-xs font-semibold uppercase"
          >
            Add Real Store
          </button>
        </form>
      </section>

      {/* Staff Accounts & Sessions */}
      <section className="border-forest/15 bg-ivory space-y-4 border p-5 text-xs">
        <h2 className="font-serif text-2xl font-medium">
          Staff Accounts, 2FA &amp; Active Sessions
        </h2>
        {issuedSetup ? (
          <div ref={issuedSetupRef} className="border-gold/50 bg-champagne space-y-1.5 border p-3">
            <p className="font-semibold">
              {issuedSetup.emailSent
                ? `Setup email sent to ${issuedSetup.email} (expires in 48h). Fallback single-use link:`
                : `Automatic email was not delivered to ${issuedSetup.email}${issuedSetup.emailError ? ` (${issuedSetup.emailError})` : ''}. Share this single-use setup link privately (expires in 48h):`}
            </p>
            <code className="block font-mono text-xs break-all select-all">{issuedSetup.url}</code>
          </div>
        ) : null}

        {removeTarget ? (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="remove-staff-heading"
            onClick={(e) => {
              if (e.target === e.currentTarget && !removingStaff) {
                setRemoveTarget(null)
                setRemoveError(null)
              }
            }}
            className="bg-forest/50 fixed inset-0 z-40 flex items-center justify-center p-4"
          >
            <div className="border-error/40 bg-ivory w-full max-w-md space-y-3 border p-6 shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <h3 id="remove-staff-heading" className="text-error font-serif text-xl font-medium">
                  Permanently remove staff access?
                </h3>
                <button
                  type="button"
                  disabled={removingStaff}
                  onClick={() => {
                    setRemoveTarget(null)
                    setRemoveError(null)
                  }}
                  aria-label="Close removal confirmation"
                  className="text-sage hover:text-forest min-h-11 min-w-11 px-2 text-xs disabled:opacity-50"
                >
                  <X className="size-4" />
                </button>
              </div>
              <p className="text-ink text-xs leading-relaxed">
                This will permanently remove{' '}
                <span className="font-semibold">{removeTarget.email}</span> and immediately delete
                their password, 2FA, backup codes, and active sessions. Past audit logs remain
                preserved. Use Deactivate if you only want a temporary pause.
              </p>
              {removeError ? (
                <div
                  role="alert"
                  className="border-error/40 bg-error-bg text-error border p-2.5 text-xs"
                >
                  {removeError}
                </div>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <button
                  type="button"
                  autoFocus
                  disabled={removingStaff}
                  onClick={() => {
                    setRemoveTarget(null)
                    setRemoveError(null)
                  }}
                  className="border-forest/30 text-forest min-h-11 border px-4 text-[11px] font-semibold uppercase disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={removingStaff}
                  onClick={() => void handleConfirmRemoveStaff()}
                  className="bg-error text-ivory min-h-11 px-4 text-[11px] font-semibold uppercase disabled:opacity-50"
                >
                  {removingStaff ? 'Removing…' : 'Confirm Permanent Removal'}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <form onSubmit={handleInviteStaff} className="flex flex-wrap gap-2">
          <input
            type="email"
            required
            placeholder="Invite new STAFF email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 flex-1 border px-3 text-xs"
          />
          <button
            type="submit"
            className="bg-forest text-ivory min-h-11 px-5 text-xs font-semibold uppercase"
          >
            Invite Staff
          </button>
        </form>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-forest/15 text-sage border-b uppercase">
              <tr>
                <th className="py-2">Email</th>
                <th className="py-2">Role</th>
                <th className="py-2">2FA</th>
                <th className="py-2">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {admins.map((a) => (
                <tr key={a.id} className="border-forest/10 border-b">
                  <td className="py-2 font-medium">{a.email}</td>
                  <td className="py-2 font-mono">{a.role}</td>
                  <td className="py-2">{a.totpEnabled ? 'Enrolled' : 'Pending setup'}</td>
                  <td className="py-2">{a.isActive ? 'Active' : 'Inactive'}</td>
                  <td className="space-x-2 py-2 text-right">
                    {a.role === 'STAFF' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleReset2fa(a.id)}
                          className="border-forest/35 text-forest hover:border-forest hover:bg-forest hover:text-ivory min-h-11 border px-3 text-[11px] font-semibold uppercase"
                        >
                          Reset 2FA
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setError(null)
                            void ctx
                              .runWithStepUp(() => adminApi.setAdminActive(a.id, !a.isActive))
                              .then((res) => {
                                if (res) {
                                  pushAdminAlert({
                                    kind: 'success',
                                    title: `${a.email} ${a.isActive ? 'deactivated' : 'activated'}`,
                                  })
                                  return load()
                                }
                              })
                              .catch((err) =>
                                notifyAdminError(err, 'Status update failed', setError),
                              )
                          }}
                          className={
                            a.isActive
                              ? 'border-bronze/60 text-bronze hover:border-bronze hover:bg-bronze hover:text-ivory min-h-11 border px-3 text-[11px] font-semibold uppercase'
                              : 'border-success/55 text-success hover:border-success hover:bg-success hover:text-ivory min-h-11 border px-3 text-[11px] font-semibold uppercase'
                          }
                        >
                          {a.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRemoveError(null)
                            setRemoveTarget({ id: a.id, email: a.email })
                          }}
                          className="border-error/45 text-error hover:border-error hover:bg-error hover:text-ivory min-h-11 border px-3 text-[11px] font-semibold uppercase"
                        >
                          Remove
                        </button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border-forest/15 border-t pt-4">
          <h3 className="font-serif text-lg font-medium">Active Admin Sessions</h3>
          <div className="mt-2 space-y-2">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="border-forest/10 flex flex-wrap items-center justify-between gap-2 border p-2.5"
              >
                <div>
                  <span className="font-medium">{s.adminEmail}</span>{' '}
                  {s.isCurrent ? (
                    <span className="text-success font-semibold">(This device)</span>
                  ) : null}
                  <p className="text-sage text-[11px]">
                    Last active {new Date(s.lastSeenAt).toLocaleString()} ·{' '}
                    {s.userAgent ?? 'Browser'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void ctx
                      .runWithStepUp(() => adminApi.revokeSession(s.id))
                      .then((res) => {
                        if (res) {
                          pushAdminAlert({
                            kind: 'success',
                            title: `Session revoked for ${s.adminEmail}`,
                          })
                          return load()
                        }
                      })
                      .catch((err) => notifyAdminError(err, 'Failed to revoke session', setError))
                  }
                  className="border-error/45 text-error hover:border-error hover:bg-error hover:text-ivory min-h-11 border px-3 text-[11px] font-semibold uppercase"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}

export default function AdminSettingsPage() {
  return (
    <AdminShell
      title="Settings & Staff"
      subtitle="Owner-only configuration, pickup stores, 2FA & active sessions"
    >
      {(ctx) => <SettingsContent ctx={ctx} />}
    </AdminShell>
  )
}
