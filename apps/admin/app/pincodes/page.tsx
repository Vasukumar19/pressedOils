'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { formatPaiseToInr } from '@pressedoils/shared'
import { AdminShell } from '@/components/admin/admin-shell'
import { adminApi } from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert } from '@/lib/form-validation'

type PincodeRow = Awaited<ReturnType<typeof adminApi.listPincodes>>[number]

function PincodesContent() {
  const [rows, setRows] = useState<PincodeRow[]>([])
  const [pincode, setPincode] = useState('')
  const [city, setCity] = useState('')
  const [stateName, setStateName] = useState('')
  const [deliveryDays, setDeliveryDays] = useState('3')
  const [shippingRupees, setShippingRupees] = useState('70')
  const [codAllowed, setCodAllowed] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await adminApi.listPincodes())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load pincodes')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await adminApi.upsertPincode({
        pincode: pincode.trim(),
        city: city.trim(),
        state: stateName.trim(),
        deliveryDays: Number(deliveryDays) || 3,
        shippingPaise: Math.round((Number(shippingRupees) || 0) * 100),
        codAllowed,
        isActive: true,
      })
      setPincode('')
      setCity('')
      setStateName('')
      pushAdminAlert({ kind: 'success', title: 'Pincode saved' })
      await load()
    } catch (err) {
      notifyAdminError(err, 'Failed to save pincode', setError)
    }
  }

  async function toggleCod(row: PincodeRow) {
    setError(null)
    try {
      await adminApi.upsertPincode({
        ...row,
        codAllowed: !row.codAllowed,
      })
      pushAdminAlert({
        kind: 'success',
        title: `COD ${row.codAllowed ? 'disabled' : 'enabled'} for ${row.pincode}`,
      })
      await load()
    } catch (err) {
      notifyAdminError(err, 'Update failed', setError)
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      <form
        onSubmit={handleSave}
        className="border-forest/15 bg-champagne/35 grid gap-3 border p-4 sm:grid-cols-7"
      >
        <input
          type="text"
          required
          maxLength={6}
          placeholder="6-digit Pincode"
          value={pincode}
          onChange={(e) => setPincode(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <input
          type="text"
          required
          placeholder="City"
          value={city}
          onChange={(e) => setCity(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="text"
          required
          placeholder="State"
          value={stateName}
          onChange={(e) => setStateName(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        />
        <input
          type="number"
          required
          min="1"
          max="30"
          placeholder="Days"
          value={deliveryDays}
          onChange={(e) => setDeliveryDays(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <input
          type="number"
          required
          min="0"
          placeholder="Shipping ₹"
          value={shippingRupees}
          onChange={(e) => setShippingRupees(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <label className="flex min-h-11 items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={codAllowed}
            onChange={(e) => setCodAllowed(e.target.checked)}
            className="accent-forest size-4"
          />
          COD Allowed
        </label>
        <button
          type="submit"
          className="bg-forest text-ivory hover:bg-ink min-h-11 px-4 text-xs font-semibold uppercase"
        >
          Save Pincode
        </button>
      </form>

      <div className="border-forest/15 bg-ivory overflow-x-auto border">
        <table className="w-full text-left text-xs">
          <thead className="border-forest/15 bg-champagne/40 text-sage border-b uppercase">
            <tr>
              <th className="p-3">Pincode</th>
              <th className="p-3">City / State</th>
              <th className="p-3">TAT</th>
              <th className="p-3">Shipping</th>
              <th className="p-3">COD</th>
              <th className="p-3 text-right">Toggle COD</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.pincode} className="border-forest/10 border-b">
                <td className="p-3 font-mono font-semibold">{r.pincode}</td>
                <td className="p-3">
                  {r.city}, {r.state}
                </td>
                <td className="p-3 font-mono">{r.deliveryDays}d</td>
                <td className="p-3 font-mono">{formatPaiseToInr(r.shippingPaise)}</td>
                <td className="p-3">{r.codAllowed ? 'Allowed' : 'Prepaid only'}</td>
                <td className="p-3 text-right">
                  <button
                    type="button"
                    onClick={() => void toggleCod(r)}
                    className={
                      r.codAllowed
                        ? 'border-bronze/60 text-bronze hover:border-bronze hover:bg-bronze hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase'
                        : 'border-success/55 text-success hover:border-success hover:bg-success hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase'
                    }
                  >
                    {r.codAllowed ? 'Disable COD' : 'Enable COD'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function AdminPincodesPage() {
  return (
    <AdminShell
      title="Serviceable Pincodes"
      subtitle="Owner-managed delivery areas, TAT, shipping fee & COD eligibility"
    >
      {() => <PincodesContent />}
    </AdminShell>
  )
}
