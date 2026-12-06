import { describe, expect, it, vi } from 'vitest'
import {
  formatFieldLabel,
  parseApiErrorDetails,
  subscribeAdminAlerts,
  validateFields,
  type AdminAlertPayload,
} from '../lib/form-validation'

describe('admin form-validation helpers', () => {
  it('formats known and camelCase field labels for humans', () => {
    expect(formatFieldLabel('actionReason')).toBe('Reason')
    expect(formatFieldLabel('bestBefore')).toBe('Best Before Date')
    expect(formatFieldLabel('minOrderPaise')).toBe('Min Order Paise')
    expect(formatFieldLabel('pickup_code')).toBe('Pickup code')
  })

  it('parses NestJS Zod fieldErrors, flat details, and activation reasons', () => {
    const parsed = parseApiErrorDetails({
      details: {
        fieldErrors: {
          reason: ['String must contain at least 3 character(s)'],
          pickupCode: ['Expected 6 digits'],
        },
        formErrors: ['Order cannot be cancelled after shipment'],
      },
      reasons: ['Upload at least 1 real product image'],
    })

    expect(parsed.fieldErrors).toEqual({
      reason: 'String must contain at least 3 character(s)',
      pickupCode: 'Expected 6 digits',
    })
    expect(parsed.items).toEqual([
      'Upload at least 1 real product image',
      'Reason: String must contain at least 3 character(s)',
      'Pickup Code: Expected 6 digits',
      'Order cannot be cancelled after shipment',
    ])
  })

  it('validates fields, highlights/focuses the first invalid element, and emits an alert', () => {
    const received: AdminAlertPayload[] = []
    const unsub = subscribeAdminAlerts((a) => received.push(a))

    const el = {
      dataset: {} as Record<string, string>,
      attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attrs[k] = v
      },
      removeAttribute(k: string) {
        delete this.attrs[k]
      },
      scrollIntoView: vi.fn(),
      focus: vi.fn(),
    }

    try {
      const result = validateFields([
        {
          key: 'actionReason',
          label: 'Reason',
          error: 'Enter a reason (at least 3 characters)',
          element: el as unknown as HTMLElement,
        },
        {
          key: 'refundRupees',
          label: 'Refund Amount',
          error: null,
        },
      ])

      expect(result.ok).toBe(false)
      expect(result.fieldErrors).toEqual({
        actionReason: 'Enter a reason (at least 3 characters)',
      })
      expect(el.dataset.invalid).toBe('true')
      expect(el.attrs['aria-invalid']).toBe('true')
      expect(el.scrollIntoView).toHaveBeenCalledOnce()
      expect(el.focus).toHaveBeenCalledOnce()
      expect(received).toHaveLength(1)
      expect(received[0]).toMatchObject({
        kind: 'error',
        title: 'Please fill in the missing details',
        items: ['Reason: Enter a reason (at least 3 characters)'],
      })
    } finally {
      unsub()
    }
  })

  it('clears invalid markers when all fields pass validation', () => {
    const el = {
      dataset: { invalid: 'true' } as Record<string, string>,
      attrs: { 'aria-invalid': 'true' } as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attrs[k] = v
      },
      removeAttribute(k: string) {
        delete this.attrs[k]
      },
      scrollIntoView: vi.fn(),
      focus: vi.fn(),
    }

    const result = validateFields([
      {
        key: 'actionReason',
        label: 'Reason',
        error: null,
        element: el as unknown as HTMLElement,
      },
    ])

    expect(result.ok).toBe(true)
    expect(el.dataset.invalid).toBeUndefined()
    expect(el.attrs['aria-invalid']).toBeUndefined()
  })
})
