'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  BATCH_STATUS,
  type PublicBatchLookupResponseDto,
  type PublicProductDto,
  type PublicSettingsResponseDto,
} from '@pressedoils/shared'
import { AnimatePresence, motion } from 'motion/react'
import { AlertTriangle, ExternalLink, Search, ShieldCheck } from 'lucide-react'
import { ApiRequestError, fetchBatchLookup } from '@/lib/api'
import { isTrustedLabReportUrl } from '@pressedoils/shared'
import { Eyebrow, MaskLines, Ph } from './primitives'

interface BatchLookupProps {
  products?: PublicProductDto[]
  settings?: PublicSettingsResponseDto
  isProduction?: boolean
  allowedReportDomains?: readonly string[]
}

export function BatchLookup({
  products = [],
  settings,
  isProduction = false,
  allowedReportDomains = [],
}: BatchLookupProps) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<PublicBatchLookupResponseDto | null>(null)
  const [notFoundMessage, setNotFoundMessage] = useState<string | null>(null)

  const performLookup = useCallback(async (batchNo: string, syncUrl = true) => {
    const trimmed = batchNo.trim()
    if (!trimmed) {
      setError('Enter a batch number to look up pressing details.')
      setSubmitted(null)
      setResult(null)
      setNotFoundMessage(null)
      return
    }
    setError('')
    setSubmitted(trimmed)
    setLoading(true)
    setNotFoundMessage(null)

    if (syncUrl && typeof window !== 'undefined') {
      const nextUrl = new URL(window.location.href)
      nextUrl.searchParams.set('batch', trimmed)
      window.history.replaceState(null, '', `${nextUrl.pathname}${nextUrl.search}#batch`)
    }

    try {
      const data = await fetchBatchLookup(trimmed)
      if (!data) {
        setResult(null)
        setNotFoundMessage("We couldn't find that batch")
      } else {
        setResult(data)
      }
    } catch (err) {
      setResult(null)
      if (err instanceof ApiRequestError && err.status === 400) {
        setNotFoundMessage("We couldn't find that batch")
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to look up batch right now. Please try again shortly.',
        )
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const batchParam = new URLSearchParams(window.location.search).get('batch')
    if (batchParam && batchParam.trim()) {
      setValue(batchParam.trim())
      void performLookup(batchParam.trim(), false)
    }
  }, [performLookup])

  function onSubmit(event: React.FormEvent) {
    event.preventDefault()
    void performLookup(value, true)
  }

  const canShowReport =
    !!result?.labReportUrl &&
    (!isProduction || isTrustedLabReportUrl(result.labReportUrl, allowedReportDomains))

  const fssaiLabel = settings?.fssaiNumber ? `FSSAI ${settings.fssaiNumber}` : 'FSSAI [NO.]'

  return (
    <section id="batch" className="bg-ivory py-24 md:py-36">
      <div className="mx-auto grid max-w-[1400px] gap-14 px-5 md:px-10 lg:grid-cols-12 lg:gap-10">
        <div className="lg:col-span-6">
          <Eyebrow>A familiar aroma. An open book.</Eyebrow>
          <h2 className="text-forest mt-8 text-[clamp(2.75rem,6.5vw,5.75rem)] leading-[0.98]">
            <MaskLines lines={['Look up', <em key="b">your batch</em>]} />
          </h2>
          <p data-reveal className="text-sage mt-8 max-w-md text-lg leading-relaxed">
            From the seed to the report. Nothing behind a label.
          </p>
        </div>

        <div data-reveal className="lg:col-span-6 lg:pl-10">
          <form
            onSubmit={onSubmit}
            noValidate
            className="border-forest/25 relative border bg-[#fbf8ef] p-6 md:p-9"
          >
            <span
              aria-hidden
              className="border-gold absolute -top-px -left-px size-4 border-t-2 border-l-2"
            />
            <span
              aria-hidden
              className="border-gold absolute -top-px -right-px size-4 border-t-2 border-r-2"
            />
            <span
              aria-hidden
              className="border-gold absolute -bottom-px -left-px size-4 border-b-2 border-l-2"
            />
            <span
              aria-hidden
              className="border-gold absolute -right-px -bottom-px size-4 border-r-2 border-b-2"
            />

            <label
              htmlFor="batch-number"
              className="text-sage font-mono text-xs tracking-[0.24em] uppercase"
            >
              Batch number
            </label>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row">
              <input
                id="batch-number"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={
                  products[0]?.currentBatch?.batchNo
                    ? `e.g. ${products[0].currentBatch.batchNo}`
                    : 'Enter batch number'
                }
                autoComplete="off"
                aria-invalid={!!error}
                aria-describedby={error ? 'batch-error' : undefined}
                className="border-forest/30 bg-ivory text-forest placeholder:text-sage/70 focus-visible:border-forest min-h-12 flex-1 border px-4 font-mono text-sm"
              />
              <button
                type="submit"
                disabled={loading}
                className="bg-forest text-ivory hover:bg-ink inline-flex min-h-12 items-center justify-center gap-2 px-7 text-[12px] font-semibold tracking-[0.2em] uppercase transition-colors disabled:opacity-60"
              >
                <Search className="size-4" aria-hidden />
                {loading ? 'Looking up…' : 'View batch'}
              </button>
            </div>
            {error && (
              <p id="batch-error" role="alert" className="text-error mt-3 text-sm">
                {error}
              </p>
            )}

            <AnimatePresence initial={false}>
              {submitted && !loading && (
                <motion.div
                  key={submitted}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                  aria-live="polite"
                >
                  <div className="border-forest/20 mt-7 border-t pt-6">
                    {result ? (
                      <>
                        {result.status === BATCH_STATUS.RECALLED ? (
                          <div
                            role="alert"
                            className="border-error/40 bg-error-bg text-error mb-5 space-y-1.5 border p-4 text-sm"
                          >
                            <p className="flex items-center gap-2 font-mono text-xs font-semibold tracking-[0.18em] uppercase">
                              <AlertTriangle className="size-4" aria-hidden />
                              Recalled Batch Notice
                            </p>
                            <p>{result.recallNotice}</p>
                          </div>
                        ) : result.status === BATCH_STATUS.SUPERSEDED ? (
                          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                            <p className="border-forest/25 bg-champagne text-forest inline-block border px-2.5 py-1 font-mono text-xs font-semibold tracking-[0.2em] uppercase">
                              Previous batch
                            </p>
                            {result.currentBatchNo ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setValue(result.currentBatchNo!)
                                  void performLookup(result.currentBatchNo!, true)
                                }}
                                className="text-forest hover:text-bronze font-mono text-xs underline underline-offset-4"
                              >
                                View current batch ({result.currentBatchNo})
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <p className="bg-gold text-forest mb-5 inline-block px-2.5 py-1 font-mono text-xs font-semibold tracking-[0.2em] uppercase">
                            Active Batch Record
                          </p>
                        )}

                        {result.pastBestBefore ? (
                          <p className="border-forest/20 bg-champagne/60 text-sage mb-4 border px-3 py-2 text-xs">
                            Note: This batch is past its best-before date (
                            {result.bestBeforeDisplay}).
                          </p>
                        ) : null}

                        <dl className="divide-forest/15 divide-y font-mono text-[13px]">
                          <div className="flex justify-between gap-6 py-3">
                            <dt className="text-sage">Batch number</dt>
                            <dd className="text-forest text-right break-all">{result.batchNo}</dd>
                          </div>
                          <div className="flex justify-between gap-6 py-3">
                            <dt className="text-sage">Oil</dt>
                            <dd className="text-forest text-right">
                              <Link
                                href={`/products/${result.product.slug}`}
                                className="link-underline pb-0.5"
                              >
                                {result.product.name}
                              </Link>
                              {result.variantSizeLabel ? ` (${result.variantSizeLabel})` : ''}
                            </dd>
                          </div>
                          <div className="flex justify-between gap-6 py-3">
                            <dt className="text-sage">Pressed on</dt>
                            <dd className="text-forest text-right">{result.pressedOnDisplay}</dd>
                          </div>
                          <div className="flex justify-between gap-6 py-3">
                            <dt className="text-sage">Best before</dt>
                            <dd className="text-forest text-right">{result.bestBeforeDisplay}</dd>
                          </div>
                          {canShowReport && result.labReportUrl ? (
                            <>
                              <div className="flex justify-between gap-6 py-3">
                                <dt className="text-sage">Lab report</dt>
                                <dd className="text-right">
                                  <a
                                    href={result.labReportUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-forest hover:text-bronze inline-flex items-center gap-1.5 underline underline-offset-4"
                                  >
                                    View PDF
                                    <ExternalLink className="size-3.5" aria-hidden />
                                  </a>
                                </dd>
                              </div>
                              {result.labReportChecksum ? (
                                <div className="flex justify-between gap-6 py-3">
                                  <dt className="text-sage">Report SHA-256</dt>
                                  <dd className="text-forest inline-flex items-center gap-1 text-right">
                                    <ShieldCheck className="text-success size-3.5" aria-hidden />
                                    <span>{result.labReportChecksum.slice(0, 12)}…</span>
                                  </dd>
                                </div>
                              ) : null}
                            </>
                          ) : (
                            <div className="flex justify-between gap-6 py-3">
                              <dt className="text-sage">Lab report</dt>
                              <dd className="text-sage text-right">Lab report pending upload</dd>
                            </div>
                          )}
                        </dl>
                      </>
                    ) : notFoundMessage ? (
                      <p className="text-sage text-sm">{notFoundMessage}</p>
                    ) : null}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <p className="border-forest/15 text-sage mt-6 border-t pt-4 font-mono text-xs tracking-[0.12em] uppercase">
              <Ph>{`${fssaiLabel} · Batch traceability on every bottle`}</Ph>
            </p>
          </form>
        </div>
      </div>
    </section>
  )
}
