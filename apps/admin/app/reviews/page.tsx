'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ADMIN_PERMISSIONS, REVIEW_HIDE_REASON, type ReviewHideReason } from '@pressedoils/shared'
import { X } from 'lucide-react'
import { AdminShell, type AdminShellContext } from '@/components/admin/admin-shell'
import { adminApi, hasPerm } from '@/lib/admin-api'
import { notifyAdminError, pushAdminAlert, validateFields } from '@/lib/form-validation'

type ReviewFilter = 'HELD' | 'FLAGGED' | 'HIDDEN' | 'ALL'

interface AdminReviewRow {
  id: string
  productId: string
  productName: string
  productSlug: string
  orderNumber: string
  rating: number
  body: string
  authorDisplay: string
  verifiedCity: string | null
  sizeLabel: string
  status: 'PUBLISHED' | 'HELD' | 'HIDDEN'
  holdReasons: string[]
  hideReasonCode: string | null
  hideNote: string | null
  hiddenAt: string | null
  hiddenByEmail: string | null
  flaggedAt: string | null
  flagReason: string | null
  flaggedByEmail: string | null
  isIncentivised: boolean
  editedAt: string | null
  ownerReply: string | null
  ownerReplyAt: string | null
  ownerReplyEditedAt: string | null
  createdAt: string
}

function ReviewsWorkspace({ ctx }: { ctx: AdminShellContext }) {
  const [filter, setFilter] = useState<ReviewFilter>('HELD')
  const [items, setItems] = useState<AdminReviewRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const [flagTarget, setFlagTarget] = useState<AdminReviewRow | null>(null)
  const [flagReason, setFlagReason] = useState('')

  const [hideTarget, setHideTarget] = useState<AdminReviewRow | null>(null)
  const [hideReasonCode, setHideReasonCode] = useState<ReviewHideReason>(REVIEW_HIDE_REASON.ABUSE)
  const [hideNote, setHideNote] = useState('')

  const [replyTarget, setReplyTarget] = useState<AdminReviewRow | null>(null)
  const [replyText, setReplyText] = useState('')

  const canModerate = hasPerm(ctx.profile, ADMIN_PERMISSIONS.REVIEWS_MODERATE)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (filter === 'HELD') params.set('status', 'HELD')
      if (filter === 'HIDDEN') params.set('status', 'HIDDEN')
      if (filter === 'FLAGGED') params.set('flaggedOnly', 'true')
      params.set('page', '1')
      params.set('pageSize', '50')
      const res = await adminApi.listReviews(params)
      setItems(res.items)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reviews')
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!flagTarget && !hideTarget && !replyTarget) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setFlagTarget(null)
        setHideTarget(null)
        setReplyTarget(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [flagTarget, hideTarget, replyTarget])

  async function handleFlag(e: FormEvent) {
    e.preventDefault()
    if (!flagTarget) return
    const check = validateFields([
      {
        key: 'flagReason',
        label: 'Flag Reason',
        error: flagReason.trim().length >= 3 ? null : 'Enter a reason (at least 3 characters)',
      },
    ])
    if (!check.ok) return
    setError(null)
    try {
      await adminApi.flagReview(flagTarget.id, flagReason.trim())
      setNotice(`Flagged review for Owner attention.`)
      pushAdminAlert({ kind: 'success', title: 'Review flagged' })
      setFlagTarget(null)
      setFlagReason('')
      await load()
    } catch (err) {
      notifyAdminError(err, 'Failed to flag review', setError)
    }
  }

  async function handleApprove(reviewId: string) {
    setError(null)
    try {
      await ctx.runWithStepUp(async () => {
        await adminApi.approveReview(reviewId)
        setNotice('Review approved and published.')
        pushAdminAlert({ kind: 'success', title: 'Review approved' })
        await load()
      })
    } catch (err) {
      notifyAdminError(err, 'Failed to approve review', setError)
    }
  }

  async function handleHide(e: FormEvent) {
    e.preventDefault()
    if (!hideTarget) return
    const check = validateFields([
      {
        key: 'hideNote',
        label: 'Moderation Note',
        error:
          hideNote.trim().length >= 3 ? null : 'Enter a moderation note (at least 3 characters)',
      },
    ])
    if (!check.ok) return
    setError(null)
    try {
      await ctx.runWithStepUp(async () => {
        await adminApi.hideReview(hideTarget.id, {
          reasonCode: hideReasonCode,
          note: hideNote.trim(),
        })
        setNotice('Review hidden and aggregate recomputed.')
        pushAdminAlert({ kind: 'success', title: 'Review hidden' })
        setHideTarget(null)
        setHideNote('')
        await load()
      })
    } catch (err) {
      notifyAdminError(err, 'Failed to hide review', setError)
    }
  }

  async function handleReply(e: FormEvent) {
    e.preventDefault()
    if (!replyTarget) return
    const check = validateFields([
      {
        key: 'replyText',
        label: 'Owner Reply',
        error: replyText.trim().length >= 2 ? null : 'Enter a reply (at least 2 characters)',
      },
    ])
    if (!check.ok) return
    setError(null)
    try {
      await ctx.runWithStepUp(async () => {
        await adminApi.replyToReview(replyTarget.id, replyText.trim())
        setNotice('Owner reply saved.')
        pushAdminAlert({ kind: 'success', title: 'Owner reply saved' })
        setReplyTarget(null)
        setReplyText('')
        await load()
      })
    } catch (err) {
      notifyAdminError(err, 'Failed to save reply', setError)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        {(['HELD', 'FLAGGED', 'HIDDEN', 'ALL'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`min-h-10 border px-4 text-xs font-semibold tracking-[0.14em] uppercase ${
              filter === tab
                ? 'border-forest bg-forest text-ivory'
                : 'border-forest/25 text-forest hover:bg-champagne/40 bg-white'
            }`}
          >
            {tab === 'HELD'
              ? 'Auto-held'
              : tab === 'FLAGGED'
                ? 'Staff Flagged'
                : tab === 'HIDDEN'
                  ? 'Hidden'
                  : 'All Reviews'}
          </button>
        ))}
      </div>

      {notice ? (
        <p className="border-success/30 bg-success-bg text-success border px-4 py-2.5 text-sm">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="border-error/40 bg-error-bg text-error border px-4 py-2.5 text-sm">{error}</p>
      ) : null}

      {loading ? (
        <p className="text-sage text-sm">Loading reviews…</p>
      ) : items.length === 0 ? (
        <p className="border-forest/15 text-sage border bg-white p-6 text-sm">
          No reviews match this filter.
        </p>
      ) : (
        <div className="space-y-4">
          {items.map((r) => (
            <div key={r.id} className="border-forest/15 space-y-3 border bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-forest font-medium">
                    {r.productName} · {'★'.repeat(r.rating)}
                    {'☆'.repeat(5 - r.rating)}
                  </p>
                  <p className="text-sage font-mono text-xs">
                    Order {r.orderNumber} · {r.authorDisplay}
                    {r.verifiedCity ? ` (${r.verifiedCity})` : ''} · {r.sizeLabel}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <span className="border-forest/20 bg-champagne/40 text-forest border px-2 py-0.5 font-mono text-[11px] uppercase">
                    {r.status}
                  </span>
                  {r.holdReasons.map((hr) => (
                    <span
                      key={hr}
                      className="border-error/30 bg-error-bg text-error border px-2 py-0.5 font-mono text-[11px]"
                    >
                      {hr}
                    </span>
                  ))}
                  {r.flaggedAt ? (
                    <span className="border-bronze/40 bg-champagne text-bronze border px-2 py-0.5 font-mono text-[11px]">
                      Flagged: {r.flagReason}
                    </span>
                  ) : null}
                </div>
              </div>

              <p className="text-ink text-sm leading-relaxed">{r.body}</p>

              {r.ownerReply ? (
                <div className="border-forest/20 bg-champagne/30 border-l-2 p-3 text-xs">
                  <span className="text-forest font-semibold uppercase">Owner reply: </span>
                  {r.ownerReply}
                </div>
              ) : null}

              {r.hideReasonCode ? (
                <p className="text-sage font-mono text-xs">
                  Hidden ({r.hideReasonCode}): {r.hideNote}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setFlagTarget(r)
                    setFlagReason(r.flagReason ?? '')
                  }}
                  className="border-forest/30 text-forest hover:bg-champagne/40 min-h-9 border px-3 text-xs font-semibold uppercase"
                >
                  Flag for Owner
                </button>

                {canModerate ? (
                  <>
                    {r.status !== 'PUBLISHED' ? (
                      <button
                        type="button"
                        onClick={() => void handleApprove(r.id)}
                        className="bg-forest text-ivory min-h-9 px-3 text-xs font-semibold uppercase"
                      >
                        Approve &amp; Publish
                      </button>
                    ) : null}
                    {r.status !== 'HIDDEN' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setHideTarget(r)
                          setHideReasonCode(REVIEW_HIDE_REASON.ABUSE)
                          setHideNote('')
                        }}
                        className="border-error/40 text-error hover:bg-error-bg min-h-9 border px-3 text-xs font-semibold uppercase"
                      >
                        Hide Review
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setReplyTarget(r)
                        setReplyText(r.ownerReply ?? '')
                      }}
                      className="border-forest/30 text-forest hover:bg-champagne/40 min-h-9 border px-3 text-xs font-semibold uppercase"
                    >
                      {r.ownerReply ? 'Edit Reply' : 'Reply'}
                    </button>
                  </>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      {flagTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="flag-review-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setFlagTarget(null)
          }}
          className="bg-forest/50 fixed inset-0 z-40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleFlag(e)}
            className="border-forest/25 bg-ivory w-full max-w-md space-y-3 border p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 id="flag-review-title" className="text-forest font-serif text-xl font-medium">
                Flag review by {flagTarget.authorDisplay}
              </h3>
              <button
                type="button"
                onClick={() => setFlagTarget(null)}
                aria-label="Close flag dialog"
                className="text-sage hover:text-forest min-h-10 min-w-10 px-2"
              >
                <X className="size-4" />
              </button>
            </div>
            <input
              required
              autoFocus
              minLength={5}
              maxLength={300}
              value={flagReason}
              onChange={(e) => setFlagReason(e.target.value)}
              placeholder="Reason for Owner attention (min 5 chars)"
              className="border-forest/30 min-h-11 w-full border bg-white px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFlagTarget(null)}
                className="border-forest/30 min-h-10 border px-4 text-xs uppercase"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="bg-forest text-ivory min-h-10 px-4 text-xs font-semibold uppercase"
              >
                Submit Flag
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {hideTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="hide-review-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setHideTarget(null)
          }}
          className="bg-forest/50 fixed inset-0 z-40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleHide(e)}
            className="border-error/40 bg-ivory w-full max-w-md space-y-3 border p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 id="hide-review-title" className="text-error font-serif text-xl font-medium">
                Hide review by {hideTarget.authorDisplay}
              </h3>
              <button
                type="button"
                onClick={() => setHideTarget(null)}
                aria-label="Close hide dialog"
                className="text-sage hover:text-forest min-h-10 min-w-10 px-2"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="text-sage text-xs">OWNER-only action (requires 2FA step-up).</p>
            <select
              value={hideReasonCode}
              onChange={(e) => setHideReasonCode(e.target.value as ReviewHideReason)}
              className="border-forest/30 min-h-11 w-full border bg-white px-3 py-2 text-sm"
            >
              <option value={REVIEW_HIDE_REASON.ABUSE}>ABUSE</option>
              <option value={REVIEW_HIDE_REASON.SPAM}>SPAM</option>
              <option value={REVIEW_HIDE_REASON.PERSONAL_DATA}>PERSONAL_DATA</option>
              <option value={REVIEW_HIDE_REASON.OFF_TOPIC}>OFF_TOPIC</option>
            </select>
            <input
              required
              autoFocus
              minLength={5}
              maxLength={300}
              value={hideNote}
              onChange={(e) => setHideNote(e.target.value)}
              placeholder="Audit note explaining why this review violates policy (min 5 chars)"
              className="border-forest/30 min-h-11 w-full border bg-white px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setHideTarget(null)}
                className="border-forest/30 min-h-10 border bg-white px-4 text-xs uppercase"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="bg-error min-h-10 px-4 text-xs font-semibold text-white uppercase"
              >
                Confirm Hide
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {replyTarget ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reply-review-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReplyTarget(null)
          }}
          className="bg-forest/50 fixed inset-0 z-40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={(e) => void handleReply(e)}
            className="border-forest/25 bg-ivory w-full max-w-md space-y-3 border p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 id="reply-review-title" className="text-forest font-serif text-xl font-medium">
                Official Owner reply to {replyTarget.authorDisplay}
              </h3>
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                aria-label="Close reply dialog"
                className="text-sage hover:text-forest min-h-10 min-w-10 px-2"
              >
                <X className="size-4" />
              </button>
            </div>
            <textarea
              required
              autoFocus
              minLength={2}
              maxLength={1000}
              rows={4}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Write an official response (no phone numbers, emails, or external links)"
              className="border-forest/30 w-full border bg-white p-3 text-sm"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className="border-forest/30 min-h-10 border bg-white px-4 text-xs uppercase"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="bg-forest text-ivory min-h-10 px-4 text-xs font-semibold uppercase"
              >
                Save Reply
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}

export default function AdminReviewsPage() {
  return (
    <AdminShell
      title="Review Moderation"
      subtitle="Auto-held reviews, staff flags, and verified-buyer moderation policy"
    >
      {(ctx) => <ReviewsWorkspace ctx={ctx} />}
    </AdminShell>
  )
}
