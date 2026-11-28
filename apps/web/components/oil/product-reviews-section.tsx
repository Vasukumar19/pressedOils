'use client'

import { useState } from 'react'
import type { PublicProductReviewsResponseDto } from '@pressedoils/shared'
import { CheckCircle2, Star } from 'lucide-react'
import { fetchProductReviews } from '@/lib/api'

function StarRating({ rating }: { rating: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((value) => (
        <Star
          key={value}
          className={`size-4 ${value <= rating ? 'fill-gold text-gold' : 'text-forest/20'}`}
          aria-hidden
        />
      ))}
    </span>
  )
}

export function ProductReviewsSection({
  slug,
  productName,
  initialReviews,
}: {
  slug: string
  productName: string
  initialReviews: PublicProductReviewsResponseDto
}) {
  const [items, setItems] = useState(initialReviews.items)
  const [page, setPage] = useState(initialReviews.page)
  const [total, setTotal] = useState(initialReviews.total)
  const [loadingMore, setLoadingMore] = useState(false)
  const { summary, pageSize, policySummary } = initialReviews

  async function handleLoadMore() {
    if (loadingMore) return
    setLoadingMore(true)
    try {
      const next = await fetchProductReviews(slug, page + 1, pageSize)
      setItems((prev) => [...prev, ...next.items])
      setPage(next.page)
      setTotal(next.total)
    } catch {
      // Keep current list intact on transient error
    } finally {
      setLoadingMore(false)
    }
  }

  return (
    <section
      id="reviews"
      aria-labelledby="verified-reviews-heading"
      className="border-forest/15 mt-16 border-t pt-12 md:mt-20 md:pt-16"
    >
      <div className="flex flex-col justify-between gap-6 md:flex-row md:items-end">
        <div>
          <p className="text-sage font-mono text-xs tracking-[0.22em] uppercase">
            Verified Buyer Reviews
          </p>
          <h2
            id="verified-reviews-heading"
            className="text-forest mt-3 font-serif text-3xl md:text-4xl"
          >
            What cooks say about {productName}
          </h2>
        </div>

        {summary.reviewCount > 0 ? (
          <div className="border-forest/20 bg-champagne/40 flex items-center gap-4 border px-5 py-3">
            <div>
              <p className="text-forest font-serif text-3xl leading-none">
                {summary.averageRating.toFixed(1)}
              </p>
              <p className="text-sage mt-1 font-mono text-[11px] tracking-[0.12em] uppercase">
                {summary.reviewCount} {summary.reviewCount === 1 ? 'review' : 'reviews'}
              </p>
            </div>
            <StarRating rating={Math.round(summary.averageRating)} />
          </div>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="border-forest/15 bg-champagne/30 mt-8 border p-6 text-sm">
          <p className="text-forest font-medium">No verified buyer reviews yet.</p>
          <p className="text-sage mt-1">
            Be the first to review {productName} from your order history once delivered.
          </p>
        </div>
      ) : (
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          {items.map((review) => (
            <article
              key={review.id}
              className="border-forest/15 flex flex-col justify-between border bg-[#fbf8ef] p-6"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StarRating rating={review.rating} />
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="border-success/30 bg-success-bg text-success inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.14em] uppercase">
                      <CheckCircle2 className="size-3" aria-hidden />
                      Verified Buyer
                    </span>
                    {review.isIncentivised ? (
                      <span className="border-forest/20 text-sage border px-2 py-0.5 font-mono text-[10px] uppercase">
                        Incentivised
                      </span>
                    ) : null}
                    {review.editedAt ? (
                      <span className="text-sage font-mono text-[10px] uppercase">Edited</span>
                    ) : null}
                  </div>
                </div>

                <p className="text-ink mt-4 text-sm leading-relaxed">{review.body}</p>

                {review.ownerReply ? (
                  <div className="border-forest/20 bg-champagne/50 mt-4 border-l-2 p-3.5 text-xs">
                    <p className="text-forest font-mono text-[10px] font-semibold tracking-[0.16em] uppercase">
                      Response from the mill
                    </p>
                    <p className="text-ink/90 mt-1.5 leading-relaxed">{review.ownerReply}</p>
                  </div>
                ) : null}
              </div>

              <footer className="border-forest/10 text-sage mt-5 flex flex-wrap items-center justify-between gap-2 border-t pt-3 font-mono text-[11px]">
                <span>
                  {review.authorDisplay}
                  {review.verifiedCity ? ` · ${review.verifiedCity}` : ''}
                </span>
                <span>
                  {review.sizeLabel} ·{' '}
                  {new Date(review.createdAt).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </span>
              </footer>
            </article>
          ))}
        </div>
      )}

      {items.length < total ? (
        <div className="mt-8">
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void handleLoadMore()}
            className="border-forest text-forest hover:bg-forest hover:text-ivory inline-flex min-h-11 items-center border px-6 text-xs font-semibold tracking-[0.18em] uppercase transition-colors disabled:opacity-60"
          >
            {loadingMore ? 'Loading…' : `Load more reviews (${total - items.length} remaining)`}
          </button>
        </div>
      ) : null}

      <p className="text-sage mt-8 max-w-3xl text-xs leading-relaxed">{policySummary}</p>
    </section>
  )
}
