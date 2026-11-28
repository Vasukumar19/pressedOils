'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import { adminApi } from '@/lib/admin-api'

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
  const [issuedSetupUrl, setIssuedSetupUrl] = useState<string | null>(null)

  const [storeName, setStoreName] = useState('')
  const [storeAddr, setStoreAddr] = useState('')
  const [storeHours, setStoreHours] = useState('')

  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const data = await ctx.runWithStepUp(async () => {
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
      setError(err instanceof Error ? err.message : 'Unable to load settings')
    }
  }, [ctx])

  useEffect(() => {
    void load()
  }, [load])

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
        setStatus('Store, tax, shipping, COD, and DPDP settings updated (audit logged).')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Settings update failed')
    }
  }

  async function handleInviteStaff(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setIssuedSetupUrl(null)
    try {
      const res = await ctx.runWithStepUp(() => adminApi.inviteStaff(inviteEmail.trim()))
      if (res) {
        const origin = typeof window !== 'undefined' ? window.location.origin : ''
        setIssuedSetupUrl(`${origin}/setup#${res.setupToken}`)
        setInviteEmail('')
        await load()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite staff')
    }
  }

  async function handleReset2fa(adminId: string) {
    setError(null)
    setIssuedSetupUrl(null)
    try {
      const res = await ctx.runWithStepUp(() => adminApi.resetStaff2fa(adminId))
      if (res) {
        const origin = typeof window !== 'undefined' ? window.location.origin : ''
        setIssuedSetupUrl(`${origin}/setup#${res.setupToken}`)
        await load()
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset 2FA')
    }
  }

  async function handleCreatePickup(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await ctx.runWithStepUp(() =>
        adminApi.createPickupLocation({
          name: storeName.trim(),
          address: storeAddr.trim(),
          hours: storeHours.trim(),
          prepTimeMinutes: 30,
          isActive: false,
        }),
      )
      setStoreName('')
      setStoreAddr('')
      setStoreHours('')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add pickup location')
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
                    .then(() => load())
                }
                className="border-forest text-forest min-h-11 border px-4 text-xs font-semibold uppercase"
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
        {issuedSetupUrl ? (
          <div className="border-gold/50 bg-champagne space-y-1 border p-3">
            <p className="font-semibold">
              Single-use setup URL (share privately, expires in 48h — shown once):
            </p>
            <code className="block font-mono text-xs break-all select-all">{issuedSetupUrl}</code>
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
                          className="border-forest/30 text-forest min-h-11 border px-3 text-[11px] uppercase"
                        >
                          Reset 2FA
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void ctx
                              .runWithStepUp(() => adminApi.setAdminActive(a.id, !a.isActive))
                              .then(() => load())
                          }
                          className="border-error/40 text-error min-h-11 border px-3 text-[11px] uppercase"
                        >
                          {a.isActive ? 'Deactivate' : 'Activate'}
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
                    void ctx.runWithStepUp(() => adminApi.revokeSession(s.id)).then(() => load())
                  }
                  className="border-error/40 text-error min-h-11 border px-3 text-[11px] uppercase"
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
