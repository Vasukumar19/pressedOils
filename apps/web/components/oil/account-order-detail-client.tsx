'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { REVIEW_CONSTANTS, type OrderDetailResponseDto } from '@pressedoils/shared'
import { ArrowLeft, Star } from 'lucide-react'
import {
  createVerifiedReview,
  fetchAccountOrderDetail,
  fetchAccountOrderReviews,
  updateVerifiedReview,
  type CustomerOrderReviewItem,
  type CustomerOrderReviewsResponse,
} from '@/lib/api'
import { OrderReceiptView } from './order-receipt-view'

export function AccountOrderDetailClient({ orderNumber }: { orderNumber: string }) {
  const [order, setOrder] = useState<OrderDetailResponseDto | null>(null)
  const [reviewsData, setReviewsData] = useState<CustomerOrderReviewsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const [activeProductId, setActiveProductId] = useState<string | null>(null)
  const [editingReviewId, setEditingReviewId] = useState<string | null>(null)
  const [rating, setRating] = useState(5)
  const [body, setBody] = useState('')
  const [authorDisplay, setAuthorDisplay] = useState('')
  const [showCity, setShowCity] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [reviewSuccess, setReviewSuccess] = useState<string | null>(null)
  const [submittingReview, setSubmittingReview] = useState(false)

  const loadOrder = useCallback(async () => {
    setLoading(true)
    setErrorMessage(null)
    try {
      const [data, rev] = await Promise.all([
        fetchAccountOrderDetail(orderNumber),
        fetchAccountOrderReviews(orderNumber).catch(() => null),
      ])
      setOrder(data)
      setReviewsData(rev)
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Please sign in with the mobile number used for this order.',
      )
    } finally {
      setLoading(false)
    }
  }, [orderNumber])

  useEffect(() => {
    void loadOrder()
  }, [loadOrder])

  function openCreateForm(item: CustomerOrderReviewItem) {
    setActiveProductId(item.productId)
    setEditingReviewId(null)
    setRating(5)
    setBody('')
    setAuthorDisplay(reviewsData?.defaultAuthorDisplay ?? 'Verified Customer')
    setShowCity(false)
    setReviewError(null)
    setReviewSuccess(null)
  }

  function openEditForm(item: CustomerOrderReviewItem) {
    if (!item.existingReview) return
    setActiveProductId(item.productId)
    setEditingReviewId(item.existingReview.id)
    setRating(item.existingReview.rating)
    setBody(item.existingReview.body)
    setAuthorDisplay(item.existingReview.authorDisplay)
    setShowCity(!!item.existingReview.verifiedCity)
    setReviewError(null)
    setReviewSuccess(null)
  }

  async function handleReviewSubmit(e: FormEvent, productId: string) {
    e.preventDefault()
    if (submittingReview) return
    setReviewError(null)
    setReviewSuccess(null)
    setSubmittingReview(true)
    try {
      if (editingReviewId) {
        const res = await updateVerifiedReview(editingReviewId, {
          rating,
          body: body.trim(),
          authorDisplay: authorDisplay.trim(),
          showCity,
        })
        setReviewSuccess(
          res.status === 'HELD'
            ? 'Your updated review is pending moderation before appearing publicly.'
            : 'Your review has been updated.',
        )
      } else {
        const res = await createVerifiedReview({
          orderNumber,
          productId,
          rating,
          body: body.trim(),
          authorDisplay: authorDisplay.trim(),
          showCity,
        })
        setReviewSuccess(
          res.status === 'HELD'
            ? 'Thank you! Your review is pending moderation before appearing publicly.'
            : 'Thank you! Your verified buyer review is now live.',
        )
      }
      setActiveProductId(null)
      setEditingReviewId(null)
      const updated = await fetchAccountOrderReviews(orderNumber)
      setReviewsData(updated)
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to save review.')
    } finally {
      setSubmittingReview(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-5 pt-28 pb-20 md:px-10">
      <Link
        href="/account"
        className="text-sage hover:text-forest inline-flex min-h-11 items-center gap-2 text-xs font-semibold tracking-[0.18em] uppercase transition-colors print:hidden"
      >
        <ArrowLeft className="size-4" aria-hidden />
        Back to account
      </Link>

      {loading ? <p className="mt-6 text-sm">Loading order summary…</p> : null}
      {errorMessage ? (
        <div className="border-error/40 bg-error-bg text-error mt-6 space-y-3 border p-5 text-sm">
          <p>{errorMessage}</p>
          <Link
            href={`/account?next=${encodeURIComponent(`/account/orders/${orderNumber}`)}`}
            className="bg-forest text-ivory inline-flex min-h-11 items-center px-5 text-xs font-semibold tracking-[0.16em] uppercase"
          >
            Sign in with mobile OTP
          </Link>
        </div>
      ) : null}

      {order ? (
        <div className="mt-4 space-y-8">
          <OrderReceiptView order={order} mode="account" onOrderUpdated={() => void loadOrder()} />

          {reviewsData && reviewsData.items.length > 0 ? (
            <section
              aria-labelledby="order-reviews-heading"
              className="border-forest/15 bg-champagne/40 space-y-4 border p-5 sm:p-7 print:hidden"
            >
              <h2
                id="order-reviews-heading"
                className="text-forest font-serif text-2xl font-medium"
              >
                Verified buyer reviews
              </h2>
              {reviewSuccess ? (
                <p className="border-success/30 bg-success-bg text-success border px-4 py-2.5 text-xs">
                  {reviewSuccess}
                </p>
              ) : null}
              {reviewError ? (
                <p
                  role="alert"
                  className="border-error/40 bg-error-bg text-error border px-4 py-2.5 text-xs"
                >
                  {reviewError}
                </p>
              ) : null}

              <div className="space-y-4">
                {reviewsData.items.map((item) => (
                  <div key={item.productId} className="border-forest/15 bg-ivory border p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-forest font-medium">{item.productName}</p>
                        <p className="text-sage font-mono text-xs">{item.sizeLabel}</p>
                      </div>
                      {item.eligibleToCreate && activeProductId !== item.productId ? (
                        <button
                          type="button"
                          onClick={() => openCreateForm(item)}
                          className="bg-forest text-ivory hover:bg-ink inline-flex min-h-10 items-center px-4 text-xs font-semibold tracking-[0.14em] uppercase"
                        >
                          Write a review
                        </button>
                      ) : item.existingReview &&
                        item.existingReview.canEdit &&
                        item.existingReview.status !== 'HIDDEN' &&
                        activeProductId !== item.productId ? (
                        <button
                          type="button"
                          onClick={() => openEditForm(item)}
                          className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-10 items-center border px-4 text-xs font-semibold tracking-[0.14em] uppercase"
                        >
                          Edit review
                        </button>
                      ) : null}
                    </div>

                    {item.reasonIfIneligible ? (
                      <p className="text-sage mt-2 text-xs">{item.reasonIfIneligible}</p>
                    ) : null}

                    {item.existingReview && activeProductId !== item.productId ? (
                      <div className="border-forest/10 mt-3 border-t pt-3 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-0.5">
                            {[1, 2, 3, 4, 5].map((v) => (
                              <Star
                                key={v}
                                className={`size-3.5 ${
                                  v <= item.existingReview!.rating
                                    ? 'fill-gold text-gold'
                                    : 'text-forest/20'
                                }`}
                                aria-hidden
                              />
                            ))}
                          </span>
                          {item.existingReview.status === 'HELD' ? (
                            <span className="bg-champagne text-bronze px-2 py-0.5 font-mono text-[10px] uppercase">
                              Pending moderation
                            </span>
                          ) : item.existingReview.status === 'HIDDEN' ? (
                            <span className="bg-error-bg text-error px-2 py-0.5 font-mono text-[10px] uppercase">
                              Hidden by moderation
                            </span>
                          ) : null}
                        </div>
                        <p className="text-ink/90 mt-2">{item.existingReview.body}</p>
                        <p className="text-sage mt-1 font-mono text-[11px]">
                          {item.existingReview.authorDisplay}
                          {item.existingReview.verifiedCity
                            ? ` · ${item.existingReview.verifiedCity}`
                            : ''}
                        </p>
                      </div>
                    ) : null}

                    {activeProductId === item.productId ? (
                      <form
                        onSubmit={(e) => void handleReviewSubmit(e, item.productId)}
                        className="border-forest/15 mt-4 space-y-3 border-t pt-4"
                      >
                        <div>
                          <span className="text-sage block font-mono text-[11px] uppercase">
                            Rating
                          </span>
                          <div className="mt-1 flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((value) => (
                              <button
                                key={value}
                                type="button"
                                onClick={() => setRating(value)}
                                aria-label={`${value} stars`}
                                className="p-1"
                              >
                                <Star
                                  className={`size-5 ${
                                    value <= rating ? 'fill-gold text-gold' : 'text-forest/25'
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor={`review-body-${item.productId}`}
                            className="text-sage block font-mono text-[11px] uppercase"
                          >
                            Your review ({REVIEW_CONSTANTS.MIN_BODY_LENGTH}–
                            {REVIEW_CONSTANTS.MAX_BODY_LENGTH} chars)
                          </label>
                          <textarea
                            id={`review-body-${item.productId}`}
                            rows={3}
                            required
                            minLength={REVIEW_CONSTANTS.MIN_BODY_LENGTH}
                            maxLength={REVIEW_CONSTANTS.MAX_BODY_LENGTH}
                            value={body}
                            onChange={(e) => setBody(e.target.value)}
                            placeholder="Share how this oil performed in your kitchen…"
                            className="border-forest/30 bg-ivory mt-1 w-full border p-2.5 text-sm"
                          />
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label
                              htmlFor={`review-author-${item.productId}`}
                              className="text-sage block font-mono text-[11px] uppercase"
                            >
                              Display name
                            </label>
                            <input
                              id={`review-author-${item.productId}`}
                              value={authorDisplay}
                              onChange={(e) => setAuthorDisplay(e.target.value)}
                              minLength={REVIEW_CONSTANTS.MIN_AUTHOR_LENGTH}
                              maxLength={REVIEW_CONSTANTS.MAX_AUTHOR_LENGTH}
                              className="border-forest/30 bg-ivory mt-1 w-full border px-3 py-2 text-sm"
                            />
                          </div>
                          {reviewsData.orderCity ? (
                            <label className="flex cursor-pointer items-center gap-2 self-end pb-2 text-xs">
                              <input
                                type="checkbox"
                                checked={showCity}
                                onChange={(e) => setShowCity(e.target.checked)}
                              />
                              <span>Show my city ({reviewsData.orderCity})</span>
                            </label>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <button
                            type="submit"
                            disabled={submittingReview}
                            className="bg-forest text-ivory hover:bg-ink inline-flex min-h-10 items-center px-5 text-xs font-semibold tracking-[0.14em] uppercase disabled:opacity-60"
                          >
                            {submittingReview
                              ? 'Saving…'
                              : editingReviewId
                                ? 'Save changes'
                                : 'Publish review'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setActiveProductId(null)
                              setEditingReviewId(null)
                            }}
                            className="border-forest/30 text-sage inline-flex min-h-10 items-center border px-4 text-xs uppercase"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : null}
                  </div>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
