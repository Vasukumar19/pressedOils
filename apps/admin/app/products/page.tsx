'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ADMIN_PERMISSIONS } from '@pressedoils/shared'
import { AlertTriangle, CheckCircle2, Plus } from 'lucide-react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import { adminApi, type AdminProductListItem, hasPerm } from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert } from '@/lib/form-validation'

function ProductsListContent({ ctx }: { ctx: AdminShellContext }) {
  const [items, setItems] = useState<AdminProductListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)

  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [bestFor, setBestFor] = useState('')
  const [originRegion, setOriginRegion] = useState('')
  const [hsnCode, setHsnCode] = useState('1508')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      setItems(await adminApi.listProducts())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load products')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (saving) return
    setError(null)
    setSaving(true)
    try {
      await adminApi.createProduct({
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        description: description.trim(),
        bestFor: bestFor.trim(),
        originRegion: originRegion.trim(),
        ...(hsnCode.trim() ? { hsnCode: hsnCode.trim() } : {}),
      })
      setShowCreate(false)
      setName('')
      setSlug('')
      setDescription('')
      setBestFor('')
      setOriginRegion('')
      pushAdminAlert({ kind: 'success', title: 'Draft product created' })
      await load()
    } catch (err) {
      notifyAdminError(err, 'Failed to create draft product', setError)
    } finally {
      setSaving(false)
    }
  }

  const canDraft = hasPerm(ctx.profile, ADMIN_PERMISSIONS.PRODUCTS_DRAFT_WRITE)

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="border-error/40 bg-error-bg text-error border p-3 text-xs">
          {error}
        </div>
      ) : null}

      {canDraft ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="bg-forest text-ivory hover:bg-ink inline-flex min-h-11 items-center gap-2 px-5 text-xs font-semibold tracking-[0.16em] uppercase"
          >
            <Plus className="size-4" aria-hidden />
            {showCreate ? 'Close draft form' : 'New product draft'}
          </button>
        </div>
      ) : null}

      {showCreate ? (
        <form
          onSubmit={handleCreate}
          className="border-forest/20 bg-champagne/35 grid gap-4 border p-5 sm:grid-cols-2"
        >
          <h2 className="font-serif text-2xl font-medium sm:col-span-2">Create Product Draft</h2>
          <div className="space-y-1">
            <label
              htmlFor="new-prod-name"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Product name
            </label>
            <input
              id="new-prod-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Wood-Pressed Groundnut Oil"
              className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="new-prod-slug"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              URL slug
            </label>
            <input
              id="new-prod-slug"
              type="text"
              required
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="wood-pressed-groundnut-oil"
              className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 font-mono text-sm"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="new-prod-origin"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Origin region
            </label>
            <input
              id="new-prod-origin"
              type="text"
              required
              value={originRegion}
              onChange={(e) => setOriginRegion(e.target.value)}
              placeholder="Pollachi, Tamil Nadu"
              className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 text-sm"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="new-prod-hsn"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              HSN code
            </label>
            <input
              id="new-prod-hsn"
              type="text"
              value={hsnCode}
              onChange={(e) => setHsnCode(e.target.value)}
              className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 font-mono text-sm"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label
              htmlFor="new-prod-bestfor"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Best for
            </label>
            <input
              id="new-prod-bestfor"
              type="text"
              required
              value={bestFor}
              onChange={(e) => setBestFor(e.target.value)}
              placeholder="Everyday frying, sautéing, and traditional tempering"
              className="border-forest/30 bg-ivory text-forest min-h-11 w-full border px-3 text-sm"
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label
              htmlFor="new-prod-desc"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Story &amp; pressing notes
            </label>
            <textarea
              id="new-prod-desc"
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="border-forest/30 bg-ivory text-forest w-full border p-3 text-sm"
            />
          </div>
          <div className="flex justify-end sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="bg-forest text-ivory hover:bg-ink min-h-11 px-6 text-xs font-semibold tracking-[0.16em] uppercase"
            >
              {saving ? 'Creating…' : 'Create Draft'}
            </button>
          </div>
        </form>
      ) : null}

      {loading ? (
        <p className="text-sage text-sm">Loading catalog…</p>
      ) : (
        <div className="border-forest/15 bg-ivory overflow-x-auto border">
          <table className="w-full text-left text-xs">
            <thead className="border-forest/15 bg-champagne/40 text-sage border-b uppercase">
              <tr>
                <th className="p-3">Product</th>
                <th className="p-3">Status</th>
                <th className="p-3">Stock</th>
                <th className="p-3">Current Batch</th>
                <th className="p-3">Readiness</th>
                <th className="p-3 text-right">Manage</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.id} className="border-forest/10 border-b align-top">
                  <td className="p-3">
                    <p className="text-forest font-semibold">{p.name}</p>
                    <p className="text-sage font-mono text-[11px]">
                      /{p.slug} · {p.originRegion}
                    </p>
                    {p.hasPlaceholderImage ? (
                      <span className="border-error/40 bg-error-bg text-error mt-1 inline-flex items-center gap-1 border px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                        <AlertTriangle className="size-3" aria-hidden /> Placeholder media
                      </span>
                    ) : null}
                  </td>
                  <td className="p-3">
                    <span
                      className={`inline-block border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        p.isActive
                          ? 'border-success/40 bg-success-bg text-success'
                          : 'border-forest/25 bg-sand/60 text-ink'
                      }`}
                    >
                      {p.isActive ? 'Published' : 'Draft'}
                    </span>
                  </td>
                  <td className="p-3 font-mono">
                    {p.totalAvailableUnits} units ({p.variantsCount} sizes)
                    {p.lowStockCount > 0 ? (
                      <p className="text-error text-[11px]">{p.lowStockCount} low stock</p>
                    ) : null}
                  </td>
                  <td className="p-3 font-mono">
                    {p.currentBatchNo ?? <span className="text-sage">None</span>}
                  </td>
                  <td className="p-3">
                    {p.activationCheck.allowed ? (
                      <span className="text-success inline-flex items-center gap-1 font-medium">
                        <CheckCircle2 className="size-3.5" aria-hidden /> Ready to publish
                      </span>
                    ) : (
                      <ul className="text-error list-disc space-y-0.5 pl-4 text-[11px]">
                        {p.activationCheck.reasons.map((r) => (
                          <li key={r}>{r}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <Link
                      href={`/products/${p.id}`}
                      className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center border px-4 text-xs font-semibold tracking-[0.12em] uppercase"
                    >
                      Edit
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

export default function AdminProductsPage() {
  return (
    <AdminShell
      title="Products & Inventory"
      subtitle="Replace placeholders cleanly, upload verified photos & lab PDFs, adjust stock, and publish batches"
    >
      {(ctx) => <ProductsListContent ctx={ctx} />}
    </AdminShell>
  )
}
