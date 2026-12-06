'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react'
import {
  resolveControlLabel,
  subscribeAdminAlerts,
  type AdminAlertPayload,
} from '@/lib/form-validation'

interface ActiveAlert extends Required<Pick<AdminAlertPayload, 'id' | 'kind' | 'title'>> {
  message?: string
  items?: string[]
}

export function AdminAlertProvider({ children }: { children: ReactNode }) {
  const [alerts, setAlerts] = useState<ActiveAlert[]>([])
  const timersRef = useRef<Map<string, number>>(new Map())

  const dismiss = useCallback((id: string) => {
    const t = timersRef.current.get(id)
    if (t) {
      window.clearTimeout(t)
      timersRef.current.delete(id)
    }
    setAlerts((prev) => prev.filter((a) => a.id !== id))
  }, [])

  const enqueue = useCallback(
    (payload: AdminAlertPayload) => {
      const id = payload.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const next: ActiveAlert = {
        id,
        kind: payload.kind,
        title: payload.title,
        message: payload.message,
        items: payload.items,
      }
      setAlerts((prev) => {
        const deduped = prev.filter(
          (item) => !(item.title === next.title && item.message === next.message),
        )
        return [...deduped.slice(-2), next]
      })
      const duration = payload.durationMs ?? (payload.kind === 'error' ? 9000 : 4000)
      if (duration > 0) {
        const timer = window.setTimeout(() => dismiss(id), duration)
        timersRef.current.set(id, timer)
      }
    },
    [dismiss],
  )

  useEffect(() => {
    const unsub = subscribeAdminAlerts(enqueue)
    const activeTimers = timersRef.current
    return () => {
      unsub()
      for (const t of activeTimers.values()) {
        window.clearTimeout(t)
      }
      activeTimers.clear()
    }
  }, [enqueue])

  // Global form validation catch: collects ALL invalid fields in a submitted <form>,
  // highlights them, scrolls/focuses the first missed field, and shows one clear alert.
  useEffect(() => {
    let pendingControls: Array<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement> = []
    let flushScheduled = false

    const flushInvalid = () => {
      flushScheduled = false
      const controls = pendingControls
      pendingControls = []
      if (controls.length === 0) return

      const items: string[] = []
      const first = controls[0]

      for (const ctrl of controls) {
        ctrl.dataset.invalid = 'true'
        ctrl.setAttribute('aria-invalid', 'true')
        const label = resolveControlLabel(ctrl)
        const reason = ctrl.validity.valueMissing
          ? 'Required'
          : ctrl.validationMessage || 'Invalid value'
        items.push(`${label}: ${reason}`)
      }

      if (first) {
        first.scrollIntoView({ behavior: 'smooth', block: 'center' })
        first.focus({ preventScroll: true })
      }

      enqueue({
        kind: 'error',
        title:
          items.length === 1
            ? 'Missing or invalid field'
            : `${items.length} fields need your attention`,
        items,
      })
    }

    const onInvalid = (event: Event) => {
      const target = event.target
      if (!(
        target instanceof HTMLInputElement ||
        target instanceof HTMLSelectElement ||
        target instanceof HTMLTextAreaElement
      )) {
        return
      }
      event.preventDefault()
      pendingControls.push(target)
      if (!flushScheduled) {
        flushScheduled = true
        queueMicrotask(flushInvalid)
      }
    }

    const clearInvalid = (event: Event) => {
      const target = event.target
      if (target instanceof HTMLElement && target.dataset.invalid === 'true') {
        delete target.dataset.invalid
        target.removeAttribute('aria-invalid')
      }
    }

    document.addEventListener('invalid', onInvalid, true)
    document.addEventListener('input', clearInvalid, true)
    document.addEventListener('change', clearInvalid, true)
    return () => {
      document.removeEventListener('invalid', onInvalid, true)
      document.removeEventListener('input', clearInvalid, true)
      document.removeEventListener('change', clearInvalid, true)
    }
  }, [enqueue])

  return (
    <>
      {children}
      {alerts.length > 0 ? (
        <div
          aria-live="assertive"
          className="pointer-events-none fixed top-4 right-4 z-[80] flex w-[calc(100%-2rem)] max-w-md flex-col gap-2"
        >
          {alerts.map((alert) => {
            const isError = alert.kind === 'error'
            const isSuccess = alert.kind === 'success'
            const tone = isError
              ? 'border-error bg-error-bg text-error shadow-lg'
              : isSuccess
                ? 'border-success bg-success-bg text-success shadow-lg'
                : 'border-forest/30 bg-champagne text-forest shadow-lg'
            return (
              <div
                key={alert.id}
                role={isError ? 'alert' : 'status'}
                className={`pointer-events-auto border p-3.5 text-xs ${tone}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    {isError ? (
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    ) : isSuccess ? (
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
                    ) : (
                      <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                    )}
                    <div className="space-y-1">
                      <p className="font-semibold tracking-[0.04em] uppercase">{alert.title}</p>
                      {alert.message ? (
                        <p className="leading-relaxed font-normal">{alert.message}</p>
                      ) : null}
                      {alert.items && alert.items.length > 0 ? (
                        <ul className="list-disc space-y-0.5 pl-4 leading-relaxed font-normal">
                          {alert.items.map((item, idx) => (
                            <li key={`${alert.id}-${idx}`}>{item}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismiss(alert.id)}
                    aria-label="Dismiss notification"
                    className="shrink-0 p-1 opacity-75 hover:opacity-100"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </>
  )
}
