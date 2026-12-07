export type AdminAlertKind = 'error' | 'success' | 'info'

export interface AdminAlertPayload {
  id?: string
  kind: AdminAlertKind
  title: string
  message?: string
  items?: string[]
  durationMs?: number
}

type AlertListener = (alert: AdminAlertPayload) => void

const listeners = new Set<AlertListener>()

export function subscribeAdminAlerts(listener: AlertListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function pushAdminAlert(alert: AdminAlertPayload): void {
  for (const listener of listeners) {
    listener(alert)
  }
}

const FIELD_LABEL_OVERRIDES: Record<string, string> = {
  actionReason: 'Reason',
  bestBefore: 'Best Before Date',
  code: 'Code',
  deliveryDays: 'Delivery Days',
  description: 'Description',
  email: 'Email',
  fallbackIdReference: 'Photo-ID Reference',
  hsnCode: 'HSN Code',
  imgAlt: 'Image Alt Text',
  imgFile: 'Image File',
  mrpRupees: 'MRP',
  name: 'Name',
  note: 'Note',
  originRegion: 'Origin Region',
  pickupCode: 'Pickup Code',
  pincode: 'Pincode',
  pressedOn: 'Pressed On Date',
  priceRupees: 'Selling Price',
  reason: 'Reason',
  refundRupees: 'Refund Amount',
  shippingRupees: 'Shipping Fee',
  sizeLabel: 'Bottle Size',
  sku: 'SKU',
  slug: 'Slug',
  totpOrBackupCode: 'Authenticator / Backup Code',
  trackingUrl: 'Tracking URL',
}

export function formatFieldLabel(raw: string): string {
  if (FIELD_LABEL_OVERRIDES[raw]) {
    return FIELD_LABEL_OVERRIDES[raw]
  }
  const spaced = raw
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
  if (!spaced) return 'Field'
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

export interface ParsedApiErrorDetails {
  fieldErrors: Record<string, string>
  items: string[]
  summarySuffix: string
}

function collectMapErrors(
  record: Record<string, unknown>,
  fieldErrors: Record<string, string>,
  items: string[],
) {
  for (const [key, value] of Object.entries(record)) {
    if (Array.isArray(value)) {
      const first = value.find(
        (item): item is string => typeof item === 'string' && item.trim().length > 0,
      )
      if (first) {
        fieldErrors[key] = first
        items.push(`${formatFieldLabel(key)}: ${first}`)
      }
    } else if (typeof value === 'string' && value.trim().length > 0) {
      fieldErrors[key] = value
      items.push(`${formatFieldLabel(key)}: ${value}`)
    }
  }
}

export function parseApiErrorDetails(input: {
  details?: unknown
  reasons?: unknown
}): ParsedApiErrorDetails {
  const fieldErrors: Record<string, string> = {}
  const items: string[] = []

  if (Array.isArray(input.reasons)) {
    for (const r of input.reasons) {
      if (typeof r === 'string' && r.trim()) {
        items.push(r.trim())
      }
    }
  }

  if (input.details && typeof input.details === 'object' && !Array.isArray(input.details)) {
    const detailsObj = input.details as Record<string, unknown>
    if (
      detailsObj.fieldErrors &&
      typeof detailsObj.fieldErrors === 'object' &&
      !Array.isArray(detailsObj.fieldErrors)
    ) {
      collectMapErrors(detailsObj.fieldErrors as Record<string, unknown>, fieldErrors, items)
    } else {
      collectMapErrors(detailsObj, fieldErrors, items)
    }
    if (Array.isArray(detailsObj.formErrors)) {
      for (const msg of detailsObj.formErrors) {
        if (typeof msg === 'string' && msg.trim()) {
          items.push(msg.trim())
        }
      }
    }
  }

  return {
    fieldErrors,
    items,
    summarySuffix: items.length > 0 ? items.join(' · ') : '',
  }
}

export interface FieldValidationCheck {
  key: string
  label: string
  error: string | null
  element?: HTMLElement | null
}

export interface FieldValidationResult {
  ok: boolean
  fieldErrors: Record<string, string>
  items: string[]
}

export function validateFields(
  checks: FieldValidationCheck[],
  alertTitle = 'Please fill in the missing details',
): FieldValidationResult {
  const fieldErrors: Record<string, string> = {}
  const items: string[] = []
  let firstElement: HTMLElement | null = null

  for (const check of checks) {
    if (check.error) {
      fieldErrors[check.key] = check.error
      items.push(`${check.label}: ${check.error}`)
      if (check.element) {
        check.element.dataset.invalid = 'true'
        check.element.setAttribute('aria-invalid', 'true')
        if (!firstElement) {
          firstElement = check.element
        }
      }
    } else if (check.element) {
      delete check.element.dataset.invalid
      check.element.removeAttribute('aria-invalid')
    }
  }

  if (items.length > 0) {
    if (firstElement) {
      firstElement.scrollIntoView({ behavior: 'smooth', block: 'center' })
      firstElement.focus({ preventScroll: true })
    }
    pushAdminAlert({
      kind: 'error',
      title: alertTitle,
      items,
    })
    return { ok: false, fieldErrors, items }
  }

  return { ok: true, fieldErrors: {}, items: [] }
}

export function resolveControlLabel(
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
): string {
  const aria = control.getAttribute('aria-label')?.trim()
  if (aria) return aria

  if (control.id) {
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(control.id)}"]`)
    const text = label?.textContent?.replace(/\*/g, '').trim()
    if (text) return text
  }

  const parentLabel = control.closest('label')
  if (parentLabel) {
    const clone = parentLabel.cloneNode(true) as HTMLElement
    clone.querySelectorAll('input,select,textarea').forEach((node) => node.remove())
    const text = clone.textContent?.replace(/\*/g, '').trim()
    if (text) return text
  }

  const placeholder = control.getAttribute('placeholder')?.trim()
  if (placeholder) return placeholder

  const name = control.getAttribute('name')?.trim()
  if (name) return formatFieldLabel(name)

  return 'Required field'
}

/**
 * Surfaces caught API/action errors both inline (when a top banner setter is provided)
 * and as a floating viewport alert so scrolled users never miss a failure.
 */
export function notifyAdminError(
  err: unknown,
  fallback: string,
  setError?: (msg: string) => void,
): string {
  const msg = err instanceof Error ? err.message : fallback
  setError?.(msg)
  pushAdminAlert({ kind: 'error', title: msg })
  return msg
}
