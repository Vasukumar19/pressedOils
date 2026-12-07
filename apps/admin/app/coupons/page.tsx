'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { formatPaiseToInr } from '@pressedoils/shared'
import { AdminShell } from '@/components/admin/admin-shell'
import { adminApi } from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert } from '@/lib/form-validation'

type CouponRow = Awaited<ReturnType<typeof adminApi.listCoupons>>[number]

function CouponsContent() {
  const [coupons, setCoupons] = useState<CouponRow[]>([])
  const [code, setCode] = useState('')
  const [type, setType] = useState<'PERCENT' | 'FLAT'>('PERCENT')
  const [value, setValue] = useState('10')
  const [minOrderRupees, setMinOrderRupees] = useState('500')
  const [maxDiscountRupees, setMaxDiscountRupees] = useState('')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setCoupons(await adminApi.listCoupons())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load coupons')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await adminApi.createCoupon({
        code: code.trim().toUpperCase(),
        type,
        value: type === 'PERCENT' ? Number(value) : Math.round(Number(value) * 100),
        minOrderPaise: Math.round((Number(minOrderRupees) || 0) * 100),
        ...(maxDiscountRupees.trim()
          ? { maxDiscountPaise: Math.round(Number(maxDiscountRupees) * 100) }
          : {}),
        isActive: true,
      })
      setCode('')
      pushAdminAlert({ kind: 'success', title: 'Coupon created' })
      await load()
    } catch (err) {
      notifyAdminError(err, 'Failed to create coupon', setError)
    }
  }

  async function handleToggle(c: CouponRow) {
    setError(null)
    try {
      await adminApi.updateCoupon(c.id, { isActive: !c.isActive })
      pushAdminAlert({
        kind: 'success',
        title: `${c.code} ${c.isActive ? 'disabled' : 'enabled'}`,
      })
      await load()
    } catch (err) {
      notifyAdminError(err, 'Failed to update coupon', setError)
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
        onSubmit={handleCreate}
        className="border-forest/15 bg-champagne/35 grid gap-3 border p-4 sm:grid-cols-6"
      >
        <input
          type="text"
          required
          placeholder="CODE (e.g. HARVEST10)"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <select
          value={type}
          onChange={(e) => setType(e.target.value as 'PERCENT' | 'FLAT')}
          className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
        >
          <option value="PERCENT">PERCENT (%)</option>
          <option value="FLAT">FLAT (₹)</option>
        </select>
        <input
          type="number"
          required
          min="1"
          placeholder={type === 'PERCENT' ? 'Percent (1-80)' : 'Flat ₹'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <input
          type="number"
          min="0"
          placeholder="Min order (₹)"
          value={minOrderRupees}
          onChange={(e) => setMinOrderRupees(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <input
          type="number"
          min="1"
          placeholder="Max discount (₹)"
          value={maxDiscountRupees}
          onChange={(e) => setMaxDiscountRupees(e.target.value)}
          className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
        />
        <button
          type="submit"
          className="bg-forest text-ivory hover:bg-ink min-h-11 px-4 text-xs font-semibold uppercase"
        >
          Add Coupon
        </button>
      </form>

      <div className="border-forest/15 bg-ivory overflow-x-auto border">
        <table className="w-full text-left text-xs">
          <thead className="border-forest/15 bg-champagne/40 text-sage border-b uppercase">
            <tr>
              <th className="p-3">Code</th>
              <th className="p-3">Discount</th>
              <th className="p-3">Min Order</th>
              <th className="p-3">Usage</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Toggle</th>
            </tr>
          </thead>
          <tbody>
            {coupons.map((c) => (
              <tr key={c.id} className="border-forest/10 border-b">
                <td className="p-3 font-mono font-semibold">{c.code}</td>
                <td className="p-3 font-mono">
                  {c.type === 'PERCENT' ? `${c.value}%` : formatPaiseToInr(c.value)}
                  {c.maxDiscountPaise ? ` (cap ${formatPaiseToInr(c.maxDiscountPaise)})` : ''}
                </td>
                <td className="p-3 font-mono">{formatPaiseToInr(c.minOrderPaise)}</td>
                <td className="p-3 font-mono">
                  {c.usedCount} / {c.usageLimit ?? '∞'}
                </td>
                <td className="p-3">{c.isActive ? 'Active' : 'Disabled'}</td>
                <td className="p-3 text-right">
                  <button
                    type="button"
                    onClick={() => void handleToggle(c)}
                    className={
                      c.isActive
                        ? 'border-bronze/60 text-bronze hover:border-bronze hover:bg-bronze hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase'
                        : 'border-success/55 text-success hover:border-success hover:bg-success hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase'
                    }
                  >
                    {c.isActive ? 'Disable' : 'Enable'}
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

export default function AdminCouponsPage() {
  return (
    <AdminShell title="Coupons" subtitle="Owner-managed promotional discounts and caps">
      {() => <CouponsContent />}
    </AdminShell>
  )
}
