'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { ADMIN_PERMISSIONS, formatPaiseToInr } from '@pressedoils/shared'
import { ArrowLeft, CheckCircle2, Trash2, Upload } from 'lucide-react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import {
  adminApi,
  type AdminProductDetail,
  hasPerm,
  uploadAssetViaQuarantine,
} from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert, validateFields } from '@/lib/form-validation'

function ProductEditorContent({ ctx, productId }: { ctx: AdminShellContext; productId: string }) {
  const [product, setProduct] = useState<AdminProductDetail | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Copy form state
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [bestFor, setBestFor] = useState('')
  const [originRegion, setOriginRegion] = useState('')
  const [hsnCode, setHsnCode] = useState('')
  const [sortOrder, setSortOrder] = useState('0')

  // Image upload state
  const [imgFile, setImgFile] = useState<File | null>(null)
  const [imgAlt, setImgAlt] = useState('')

  // Variant creation state
  const [sku, setSku] = useState('')
  const [sizeLabel, setSizeLabel] = useState('500 ml')
  const [priceRupees, setPriceRupees] = useState('')
  const [mrpRupees, setMrpRupees] = useState('')
  const [initialStock, setInitialStock] = useState('25')

  // Stock adjustment per variant
  const [stockDeltaMap, setStockDeltaMap] = useState<Record<string, string>>({})
  const [stockReasonMap, setStockReasonMap] = useState<Record<string, string>>({})
  const [stockNoteMap, setStockNoteMap] = useState<Record<string, string>>({})

  // Batch creation state
  const [batchNo, setBatchNo] = useState('')
  const [pressedOn, setPressedOn] = useState('')
  const [bestBefore, setBestBefore] = useState('')
  const [labTestedOn, setLabTestedOn] = useState('')
  const [labPdfFile, setLabPdfFile] = useState<File | null>(null)

  const syncFromProduct = useCallback((p: AdminProductDetail) => {
    setProduct(p)
    setName(p.name)
    setSlug(p.slug)
    setDescription(p.description)
    setBestFor(p.bestFor)
    setOriginRegion(p.originRegion)
    setHsnCode(p.hsnCode ?? '')
    setSortOrder(String(p.sortOrder))
  }, [])

  const load = useCallback(async () => {
    try {
      const p = await adminApi.getProduct(productId)
      syncFromProduct(p)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load product')
    }
  }, [productId, syncFromProduct])

  useEffect(() => {
    void load()
  }, [load])

  const canPublishProd = hasPerm(ctx.profile, ADMIN_PERMISSIONS.PRODUCTS_PUBLISH)
  const canVariants = hasPerm(ctx.profile, ADMIN_PERMISSIONS.VARIANTS_WRITE)
  const canPublishBatch = hasPerm(ctx.profile, ADMIN_PERMISSIONS.BATCHES_PUBLISH)
  const canAdjustStock = hasPerm(ctx.profile, ADMIN_PERMISSIONS.INVENTORY_ADJUST)

  async function handleSaveCopy(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      const updated = await adminApi.updateProduct(productId, {
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        description: description.trim(),
        bestFor: bestFor.trim(),
        originRegion: originRegion.trim(),
        hsnCode: hsnCode.trim() || null,
        sortOrder: Number(sortOrder) || 0,
      })
      syncFromProduct(updated)
      setStatus('Product details saved.')
      pushAdminAlert({ kind: 'success', title: 'Product saved' })
    } catch (err) {
      notifyAdminError(err, 'Save failed', setError)
    } finally {
      setBusy(false)
    }
  }

  async function handleTogglePublish(nextActive: boolean) {
    if (nextActive && product && !product.activationCheck.allowed) {
      setError(`Cannot publish yet: ${product.activationCheck.reasons.join('; ')}`)
      pushAdminAlert({
        kind: 'error',
        title: 'Product is missing launch requirements',
        items: product.activationCheck.reasons,
      })
      return
    }
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      const updated = await adminApi.publishProduct(productId, nextActive)
      syncFromProduct(updated)
      const msg = nextActive ? 'Product published to storefront.' : 'Product moved back to draft.'
      setStatus(msg)
      pushAdminAlert({ kind: 'success', title: msg })
    } catch (err) {
      notifyAdminError(err, 'Publish failed', setError)
    } finally {
      setBusy(false)
    }
  }

  async function handleUploadImage(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    const check = validateFields([
      {
        key: 'imgFile',
        label: 'Image File',
        error: imgFile ? null : 'Please choose a JPEG, PNG, or WebP image file',
      },
      {
        key: 'imgAlt',
        label: 'Image Alt Text',
        error: imgAlt.trim().length >= 3 ? null : 'Enter descriptive alt text (at least 3 chars)',
      },
    ])
    if (!check.ok || !imgFile) return
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      const promoted = await uploadAssetViaQuarantine({
        file: imgFile,
        kind: 'IMAGE',
        altText: imgAlt.trim(),
      })
      const updated = await adminApi.addProductImage(productId, {
        assetId: promoted.id,
        url: promoted.publicUrl,
        alt: imgAlt.trim(),
        sortOrder: product?.images.length ?? 0,
      })
      syncFromProduct(updated)
      setImgFile(null)
      setImgAlt('')
      setStatus('Image verified (EXIF stripped, WebP generated) and attached.')
      pushAdminAlert({ kind: 'success', title: 'Image uploaded & attached' })
    } catch (err) {
      notifyAdminError(err, 'Image upload failed', setError)
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteImage(imageId: string) {
    setError(null)
    setStatus(null)
    try {
      const updated = await adminApi.deleteProductImage(productId, imageId)
      syncFromProduct(updated)
      setStatus('Image removed.')
      pushAdminAlert({ kind: 'success', title: 'Image removed' })
    } catch (err) {
      notifyAdminError(err, 'Unable to remove image', setError)
    }
  }

  async function handleCreateVariant(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      const pricePaise = Math.round(Number(priceRupees) * 100)
      const mrpPaise = Math.round(Number(mrpRupees) * 100)
      const updated = await adminApi.createVariant(productId, {
        sku: sku.trim().toUpperCase(),
        sizeLabel: sizeLabel.trim(),
        pricePaise,
        mrpPaise,
        initialStock: Number(initialStock) || 0,
        lowStockThreshold: 5,
        isActive: true,
      })
      syncFromProduct(updated)
      setSku('')
      setPriceRupees('')
      setMrpRupees('')
      setStatus('Variant added.')
      pushAdminAlert({ kind: 'success', title: 'Variant added' })
    } catch (err) {
      notifyAdminError(err, 'Variant save failed', setError)
    } finally {
      setBusy(false)
    }
  }

  async function handleAdjustStock(variantId: string) {
    setError(null)
    setStatus(null)
    const rawDelta = (stockDeltaMap[variantId] ?? '').trim()
    const delta = Number(rawDelta)
    const reason = stockReasonMap[variantId] || 'RESTOCK'
    const note = (stockNoteMap[variantId] ?? '').trim()
    const check = validateFields([
      {
        key: `delta-${variantId}`,
        label: 'Stock Delta (+/- units)',
        error:
          rawDelta !== '' && Number.isInteger(delta) && delta !== 0
            ? null
            : 'Enter a non-zero whole number (e.g. 10 or -2)',
      },
      {
        key: `note-${variantId}`,
        label: 'Stock Adjustment Note',
        error: note.length >= 3 ? null : 'Enter a short reason note (at least 3 characters)',
      },
    ])
    if (!check.ok) return
    try {
      const res = await adminApi.adjustStock(variantId, { delta, reason, note })
      setStockDeltaMap((prev) => ({ ...prev, [variantId]: '' }))
      setStockNoteMap((prev) => ({ ...prev, [variantId]: '' }))
      await load()
      const msg = res.needsReview
        ? `Stock updated to ${res.newStock}. Flagged for OWNER review.`
        : `Stock updated to ${res.newStock}.`
      setStatus(msg)
      pushAdminAlert({ kind: 'success', title: msg })
    } catch (err) {
      notifyAdminError(err, 'Stock adjustment rejected', setError)
    }
  }

  async function handleCreateBatchDraft(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    setStatus(null)
    setBusy(true)
    try {
      let labReportAssetId: string | null = null
      if (labPdfFile) {
        const promoted = await uploadAssetViaQuarantine({
          file: labPdfFile,
          kind: 'LAB_PDF',
        })
        labReportAssetId = promoted.id
      }
      const updated = await adminApi.createBatch({
        productId,
        batchNo: batchNo.trim(),
        pressedOn,
        bestBefore,
        ...(labTestedOn ? { labTestedOn } : {}),
        ...(labReportAssetId ? { labReportAssetId } : {}),
      })
      syncFromProduct(updated)
      setBatchNo('')
      setPressedOn('')
      setBestBefore('')
      setLabTestedOn('')
      setLabPdfFile(null)
      const msg = 'Draft batch saved. OWNER can approve & set as current.'
      setStatus(msg)
      pushAdminAlert({ kind: 'success', title: msg })
    } catch (err) {
      notifyAdminError(err, 'Batch creation failed', setError)
    } finally {
      setBusy(false)
    }
  }

  async function handlePublishBatch(batchId: string) {
    setError(null)
    setStatus(null)
    try {
      const updated = await adminApi.publishBatch(batchId, true)
      syncFromProduct(updated)
      const msg = 'Batch published and set as current.'
      setStatus(msg)
      pushAdminAlert({ kind: 'success', title: msg })
    } catch (err) {
      notifyAdminError(err, 'Batch publish failed', setError)
    }
  }

  if (!product) {
    return <p className="text-sage text-sm">{error ?? 'Loading product details…'}</p>
  }

  const copyLockedForStaff = product.isActive && !canPublishProd

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/products"
          className="text-bronze inline-flex items-center gap-1.5 text-xs uppercase"
        >
          <ArrowLeft className="size-4" aria-hidden /> All products
        </Link>

        {canPublishProd ? (
          <div className="flex items-center gap-2">
            {product.isActive ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTogglePublish(false)}
                className="border-forest text-forest hover:bg-forest hover:text-ivory min-h-11 border px-5 text-xs font-semibold tracking-[0.14em] uppercase"
              >
                Move to Draft
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || !product.activationCheck.allowed}
                onClick={() => void handleTogglePublish(true)}
                className="bg-forest text-ivory hover:bg-ink min-h-11 px-6 text-xs font-semibold tracking-[0.16em] uppercase disabled:opacity-45"
              >
                Publish Product Live
              </button>
            )}
          </div>
        ) : null}
      </div>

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

      {/* Activation Readiness */}
      <section className="border-forest/15 bg-champagne/40 border p-4 text-xs">
        <p className="text-forest font-semibold tracking-[0.12em] uppercase">
          Activation Readiness ({product.isActive ? 'Currently Published' : 'Draft'})
        </p>
        {product.activationCheck.allowed ? (
          <p className="text-success mt-1 flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="size-4" aria-hidden /> Ready for production activation (real
            images, active priced stock, and verified current batch).
          </p>
        ) : (
          <ul className="text-error mt-1 list-disc space-y-0.5 pl-5">
            {product.activationCheck.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
      </section>

      {/* Product Copy */}
      <form
        onSubmit={handleSaveCopy}
        className="border-forest/15 bg-ivory grid gap-4 border p-5 sm:grid-cols-2"
      >
        <h2 className="font-serif text-2xl font-medium sm:col-span-2">
          1. Product Story &amp; Classification
        </h2>
        {copyLockedForStaff ? (
          <p className="text-sage text-xs sm:col-span-2">
            Published product copy requires OWNER approval to edit.
          </p>
        ) : null}
        <div className="space-y-1">
          <label
            htmlFor="prod-name"
            className="text-sage block text-[11px] font-semibold uppercase"
          >
            Name
          </label>
          <input
            id="prod-name"
            type="text"
            disabled={copyLockedForStaff}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-sm disabled:opacity-60"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="prod-slug"
            className="text-sage block text-[11px] font-semibold uppercase"
          >
            Slug
          </label>
          <input
            id="prod-slug"
            type="text"
            disabled={copyLockedForStaff}
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-sm disabled:opacity-60"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor="prod-origin"
            className="text-sage block text-[11px] font-semibold uppercase"
          >
            Origin region
          </label>
          <input
            id="prod-origin"
            type="text"
            disabled={copyLockedForStaff}
            value={originRegion}
            onChange={(e) => setOriginRegion(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-sm disabled:opacity-60"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <label
              htmlFor="prod-hsn"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              HSN code
            </label>
            <input
              id="prod-hsn"
              type="text"
              disabled={copyLockedForStaff}
              value={hsnCode}
              onChange={(e) => setHsnCode(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-sm disabled:opacity-60"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="prod-sort"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Sort order
            </label>
            <input
              id="prod-sort"
              type="number"
              disabled={copyLockedForStaff}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-sm disabled:opacity-60"
            />
          </div>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <label
            htmlFor="prod-bestfor"
            className="text-sage block text-[11px] font-semibold uppercase"
          >
            Best for
          </label>
          <input
            id="prod-bestfor"
            type="text"
            disabled={copyLockedForStaff}
            value={bestFor}
            onChange={(e) => setBestFor(e.target.value)}
            className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-sm disabled:opacity-60"
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <label
            htmlFor="prod-desc"
            className="text-sage block text-[11px] font-semibold uppercase"
          >
            Description
          </label>
          <textarea
            id="prod-desc"
            rows={3}
            disabled={copyLockedForStaff}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="border-forest/30 bg-ivory w-full border p-3 text-sm disabled:opacity-60"
          />
        </div>
        {!copyLockedForStaff ? (
          <div className="flex justify-end sm:col-span-2">
            <button
              type="submit"
              disabled={busy}
              className="bg-forest text-ivory hover:bg-ink min-h-11 px-5 text-xs font-semibold tracking-[0.14em] uppercase"
            >
              Save Details
            </button>
          </div>
        ) : null}
      </form>

      {/* Quarantined Image Uploader */}
      <section className="border-forest/15 bg-ivory space-y-4 border p-5">
        <h2 className="font-serif text-2xl font-medium">2. Product Images (EXIF-stripped WebP)</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          {product.images.map((img) => (
            <div
              key={img.id}
              className="border-forest/15 flex flex-col justify-between border p-3 text-xs"
            >
              <div>
                <img src={img.url} alt={img.alt} className="h-36 w-full object-cover" />
                <p className="mt-2 font-medium">{img.alt}</p>
                <p className="text-sage truncate font-mono text-[10px]">{img.url}</p>
              </div>
              {!copyLockedForStaff ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteImage(img.id)}
                  className="text-error mt-2 inline-flex min-h-11 items-center gap-1 text-[11px] font-semibold uppercase"
                >
                  <Trash2 className="size-3.5" aria-hidden /> Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>

        {!copyLockedForStaff ? (
          <form
            onSubmit={handleUploadImage}
            className="border-forest/15 bg-champagne/30 grid gap-3 border p-4 sm:grid-cols-3"
          >
            <div className="space-y-1">
              <label
                htmlFor="img-file"
                className="text-sage block text-[11px] font-semibold uppercase"
              >
                Photo (JPG/PNG/WebP, max 5 MB)
              </label>
              <input
                id="img-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                required
                onChange={(e) => setImgFile(e.target.files?.[0] ?? null)}
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="img-alt"
                className="text-sage block text-[11px] font-semibold uppercase"
              >
                Required alt text
              </label>
              <input
                id="img-alt"
                type="text"
                required
                minLength={3}
                value={imgAlt}
                onChange={(e) => setImgAlt(e.target.value)}
                placeholder="1 L amber glass bottle on granite counter"
                className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-xs"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={busy || !imgFile}
                className="bg-forest text-ivory hover:bg-ink inline-flex min-h-11 w-full items-center justify-center gap-1.5 px-4 text-xs font-semibold tracking-[0.14em] uppercase disabled:opacity-45"
              >
                <Upload className="size-3.5" aria-hidden /> Upload &amp; Strip EXIF
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {/* Variants & Stock */}
      <section className="border-forest/15 bg-ivory space-y-4 border p-5">
        <h2 className="font-serif text-2xl font-medium">
          3. Sizes, Pricing &amp; Stock Adjustments
        </h2>
        <div className="space-y-3">
          {product.variants.map((v) => (
            <div key={v.id} className="border-forest/15 space-y-3 border p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-serif text-lg font-medium">{v.sizeLabel}</span>{' '}
                  <span className="text-sage font-mono">({v.sku})</span>
                </div>
                <div className="font-mono">
                  Price: <strong>{formatPaiseToInr(v.pricePaise)}</strong> · MRP:{' '}
                  {formatPaiseToInr(v.mrpPaise)} · Stock: <strong>{v.stock}</strong> (Reserved:{' '}
                  {v.reserved}, Available: <strong>{v.available}</strong>)
                </div>
              </div>

              {canAdjustStock ? (
                <div className="grid gap-2 sm:grid-cols-4">
                  <input
                    type="number"
                    placeholder="Delta (+20 or -5)"
                    aria-label={`Stock delta for ${v.sku}`}
                    value={stockDeltaMap[v.id] ?? ''}
                    onChange={(e) =>
                      setStockDeltaMap((prev) => ({ ...prev, [v.id]: e.target.value }))
                    }
                    className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
                  />
                  <select
                    aria-label={`Reason for ${v.sku}`}
                    value={stockReasonMap[v.id] ?? 'RESTOCK'}
                    onChange={(e) =>
                      setStockReasonMap((prev) => ({ ...prev, [v.id]: e.target.value }))
                    }
                    className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
                  >
                    <option value="RESTOCK">RESTOCK</option>
                    <option value="ADJUSTMENT">ADJUSTMENT (Count)</option>
                    <option value="WRITEOFF">WRITEOFF (Damage/Loss)</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Mandatory reason note"
                    aria-label={`Reason note for ${v.sku}`}
                    value={stockNoteMap[v.id] ?? ''}
                    onChange={(e) =>
                      setStockNoteMap((prev) => ({ ...prev, [v.id]: e.target.value }))
                    }
                    className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAdjustStock(v.id)}
                    className="border-forest text-forest hover:bg-forest hover:text-ivory min-h-11 border px-4 text-xs font-semibold uppercase"
                  >
                    Record Movement
                  </button>
                </div>
              ) : null}
            </div>
          ))}
        </div>

        {canVariants ? (
          <form
            onSubmit={handleCreateVariant}
            className="border-forest/15 bg-champagne/30 grid gap-3 border p-4 sm:grid-cols-6"
          >
            <input
              type="text"
              required
              placeholder="SKU (e.g. GND-1L)"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
            />
            <input
              type="text"
              required
              placeholder="Size (1 L)"
              value={sizeLabel}
              onChange={(e) => setSizeLabel(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 border px-3 text-xs"
            />
            <input
              type="number"
              required
              step="1"
              min="1"
              placeholder="Price (₹)"
              value={priceRupees}
              onChange={(e) => setPriceRupees(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
            />
            <input
              type="number"
              required
              step="1"
              min="1"
              placeholder="MRP (₹)"
              value={mrpRupees}
              onChange={(e) => setMrpRupees(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
            />
            <input
              type="number"
              required
              min="0"
              placeholder="Opening Stock"
              value={initialStock}
              onChange={(e) => setInitialStock(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 border px-3 font-mono text-xs"
            />
            <button
              type="submit"
              disabled={busy}
              className="bg-forest text-ivory hover:bg-ink min-h-11 px-4 text-xs font-semibold uppercase"
            >
              Add Size
            </button>
          </form>
        ) : null}
      </section>

      {/* Batches & Lab Reports */}
      <section className="border-forest/15 bg-ivory space-y-4 border p-5">
        <h2 className="font-serif text-2xl font-medium">4. Batches &amp; Lab Report PDFs</h2>
        <div className="space-y-2">
          {product.batches.map((b) => (
            <div
              key={b.id}
              className="border-forest/15 flex flex-wrap items-center justify-between gap-3 border p-3 text-xs"
            >
              <div>
                <span className="font-mono font-semibold">{b.batchNo}</span>{' '}
                {b.isCurrent ? (
                  <span className="border-success/40 bg-success-bg text-success ml-1 border px-1.5 py-0.5 text-[10px] font-semibold uppercase">
                    Current
                  </span>
                ) : null}
                <span className="border-forest/20 ml-1 border px-1.5 py-0.5 text-[10px] uppercase">
                  {b.isActive ? 'Published' : 'Draft'}
                </span>
                <p className="text-sage mt-1">
                  Pressed {b.pressedOnDisplay} · Best before {b.bestBeforeDisplay}
                  {b.labReportChecksum ? ` · SHA-256: ${b.labReportChecksum.slice(0, 12)}…` : ''}
                </p>
                {b.labReportUrl ? (
                  <a
                    href={b.labReportUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-bronze underline underline-offset-4"
                  >
                    View Lab Report PDF
                  </a>
                ) : (
                  <span className="text-error">No lab PDF uploaded</span>
                )}
              </div>
              {canPublishBatch && !b.isCurrent ? (
                <button
                  type="button"
                  onClick={() => void handlePublishBatch(b.id)}
                  className="bg-forest text-ivory hover:bg-ink min-h-11 px-4 text-xs font-semibold uppercase"
                >
                  Approve &amp; Set Current
                </button>
              ) : null}
            </div>
          ))}
        </div>

        <form
          onSubmit={handleCreateBatchDraft}
          className="border-forest/15 bg-champagne/30 grid gap-3 border p-4 sm:grid-cols-3"
        >
          <div className="space-y-1">
            <label
              htmlFor="batch-no"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Batch No
            </label>
            <input
              id="batch-no"
              type="text"
              required
              value={batchNo}
              onChange={(e) => setBatchNo(e.target.value)}
              placeholder="BATCH-GND-2611"
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="pressed-on"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Pressed On
            </label>
            <input
              id="pressed-on"
              type="date"
              required
              value={pressedOn}
              onChange={(e) => setPressedOn(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="best-before"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Best Before
            </label>
            <input
              id="best-before"
              type="date"
              required
              value={bestBefore}
              onChange={(e) => setBestBefore(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="lab-tested"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Lab Tested Date (optional)
            </label>
            <input
              id="lab-tested"
              type="date"
              value={labTestedOn}
              onChange={(e) => setLabTestedOn(e.target.value)}
              className="border-forest/30 bg-ivory min-h-11 w-full border px-3 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="lab-pdf"
              className="text-sage block text-[11px] font-semibold uppercase"
            >
              Lab Report PDF (max 10 MB)
            </label>
            <input
              id="lab-pdf"
              type="file"
              accept="application/pdf"
              onChange={(e) => setLabPdfFile(e.target.files?.[0] ?? null)}
              className="text-xs"
            />
          </div>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={busy}
              className="bg-forest text-ivory hover:bg-ink min-h-11 w-full px-4 text-xs font-semibold uppercase"
            >
              Save Draft Batch
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

export default function AdminProductDetailPage() {
  const params = useParams<{ id: string }>()
  return (
    <AdminShell
      title="Edit Product & Inventory"
      subtitle="Product content, EXIF-free photos, SKUs, stock & batches"
    >
      {(ctx) => <ProductEditorContent ctx={ctx} productId={params.id} />}
    </AdminShell>
  )
}
