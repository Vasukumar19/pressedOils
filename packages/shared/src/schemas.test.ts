import { describe, expect, it } from 'vitest'
import {
  ADMIN_PERMISSIONS,
  ADMIN_ROLE,
  adminStrongPasswordSchema,
  adminUploadPresignSchema,
  appendBatchCheckChar,
  batchLookupQuerySchema,
  canActivateProduct,
  canTransitionOrderStatus,
  cancelRequestSchema,
  checkoutRequestSchema,
  computeBatchCheckChar,
  computePublicAvailability,
  createVerifiedReviewSchema,
  detectReviewAutoHoldReasons,
  formatDateIndia,
  formatDefaultReviewerName,
  formatPaiseToInr,
  getIndiaDateYYMMDD,
  hasAdminPermission,
  hasValidBatchCheckChar,
  indianPhoneSchema,
  indianPincodeSchema,
  isPlaceholderUrl,
  isTrustedLabReportUrl,
  ORDER_NUMBER_ALPHABET,
  ORDER_STATUS,
  paiseSchema,
  pincodeLookupResponseSchema,
  productListQuerySchema,
  productionImageUrlSchema,
  publicProductSchema,
  requiresStepUpForPermissions,
  REVIEW_HOLD_REASON,
  saveCustomerAddressSchema,
  shouldShowSampleDataBanner,
  trackLookupRequestSchema,
} from './index'

describe('money and currency helpers', () => {
  it('accepts non-negative integers in paise and rejects floats or negatives', () => {
    expect(paiseSchema.parse(0)).toBe(0)
    expect(paiseSchema.parse(10000)).toBe(10000)
    expect(() => paiseSchema.parse(100.5)).toThrow()
    expect(() => paiseSchema.parse(-1)).toThrow()
  })

  it('formats paise to INR cleanly', () => {
    expect(formatPaiseToInr(10000)).toBe('₹100')
    expect(formatPaiseToInr(90050)).toBe('₹900.50')
    expect(() => formatPaiseToInr(12.5)).toThrow()
  })

  it('formats dates in India timezone (Asia/Kolkata)', () => {
    const formatted = formatDateIndia('2026-01-15T20:00:00.000Z')
    expect(formatted).toContain('16')
    expect(formatted).toContain('Jan')
    expect(formatted).toContain('2026')
  })
})

describe('Indian phone and pincode schemas', () => {
  it('normalizes valid Indian mobile numbers to +91XXXXXXXXXX', () => {
    expect(indianPhoneSchema.parse('9876543210')).toBe('+919876543210')
    expect(indianPhoneSchema.parse('+91 98765-43210')).toBe('+919876543210')
    expect(indianPhoneSchema.parse('09876543210')).toBe('+919876543210')
    expect(() => indianPhoneSchema.parse('1234567890')).toThrow()
  })

  it('validates 6-digit Indian pincodes', () => {
    expect(indianPincodeSchema.parse('600001')).toBe('600001')
    expect(() => indianPincodeSchema.parse('012345')).toThrow()
    expect(() => indianPincodeSchema.parse('60001')).toThrow()
  })
})

describe('public stock visibility (computePublicAvailability)', () => {
  it('hides exact count when stock exceeds lowStockThreshold', () => {
    const avail = computePublicAvailability(50, 5, 5)
    expect(avail).toEqual({ inStock: true, lowStock: false })
    expect('availableStock' in avail).toBe(false)
  })

  it('reveals availableStock only when 1 <= available <= lowStockThreshold', () => {
    expect(computePublicAvailability(10, 5, 5)).toEqual({
      inStock: true,
      lowStock: true,
      availableStock: 5,
    })
    expect(computePublicAvailability(3, 0, 5)).toEqual({
      inStock: true,
      lowStock: true,
      availableStock: 3,
    })
  })

  it('returns sold out with no number when available is zero or clamped', () => {
    const zero = computePublicAvailability(5, 5, 5)
    expect(zero).toEqual({ inStock: false, lowStock: false })
    expect('availableStock' in zero).toBe(false)

    const clamped = computePublicAvailability(2, 5, 5)
    expect(clamped).toEqual({ inStock: false, lowStock: false })
  })
})

describe('list query and response strict contract validation', () => {
  it('parses boolean query strings properly and rejects unknown query params', () => {
    expect(productListQuerySchema.parse({ inStockOnly: 'false' }).inStockOnly).toBe(false)
    expect(productListQuerySchema.parse({ inStockOnly: 'true' }).inStockOnly).toBe(true)
    expect(() => productListQuerySchema.parse({ inStockOnly: 'yes' })).toThrow()
    expect(() => productListQuerySchema.parse({ unknownParam: 'x' })).toThrow()
  })

  it('rejects minPricePaise > maxPricePaise and pageSize > 24', () => {
    expect(() =>
      productListQuerySchema.parse({ minPricePaise: '50000', maxPricePaise: '10000' }),
    ).toThrow()
    expect(() => productListQuerySchema.parse({ pageSize: '50' })).toThrow()
  })

  it('rejects leaking internal fields in publicProductSchema and pincodeLookupResponseSchema', () => {
    expect(() =>
      publicProductSchema.parse({
        id: '550e8400-e29b-41d4-a716-446655440000',
        slug: 'groundnut-oil',
        name: 'Groundnut Oil',
        description: 'Cold pressed',
        bestFor: 'Cooking',
        originRegion: 'Pollachi',
        sortOrder: 1,
        brand: '[YOUR BRAND]',
        images: [],
        variants: [],
        currentBatch: null,
        leakedCostPaise: 5000,
      }),
    ).toThrow()

    expect(
      pincodeLookupResponseSchema.parse({
        pincode: '600001',
        serviceable: false,
        city: null,
        state: null,
        deliveryDays: null,
        codAllowed: false,
        shippingPaise: null,
      }).serviceable,
    ).toBe(false)
  })
})

describe('placeholder guards and environment banner', () => {
  it('detects /placeholders/ URLs across relative and absolute forms', () => {
    expect(isPlaceholderUrl('/placeholders/groundnut.svg')).toBe(true)
    expect(isPlaceholderUrl('https://cdn.example.com/placeholders/x.png')).toBe(true)
    expect(isPlaceholderUrl('https://cdn.example.com/products/groundnut.webp')).toBe(false)
  })

  it('blocks /placeholders/ in productionImageUrlSchema', () => {
    expect(() => productionImageUrlSchema.parse('/placeholders/groundnut.svg')).toThrow()
    expect(productionImageUrlSchema.parse('https://cdn.example.com/products/groundnut.webp')).toBe(
      'https://cdn.example.com/products/groundnut.webp',
    )
  })

  it('never shows sample data banner in production even if flag is true', () => {
    expect(
      shouldShowSampleDataBanner({ APP_ENV: 'development', SHOW_SAMPLE_DATA_BANNER: 'true' }),
    ).toBe(true)
    expect(
      shouldShowSampleDataBanner({ APP_ENV: 'staging', SHOW_SAMPLE_DATA_BANNER: 'true' }),
    ).toBe(true)
    expect(
      shouldShowSampleDataBanner({ APP_ENV: 'production', SHOW_SAMPLE_DATA_BANNER: 'true' }),
    ).toBe(false)
    expect(
      shouldShowSampleDataBanner({ VERCEL_ENV: 'production', SHOW_SAMPLE_DATA_BANNER: 'true' }),
    ).toBe(false)
    expect(
      shouldShowSampleDataBanner({ IS_PRODUCTION_DB: 'true', SHOW_SAMPLE_DATA_BANNER: 'true' }),
    ).toBe(false)
  })
})

describe('product activation guard', () => {
  const validProd = {
    images: [{ url: 'https://cdn.example.com/products/groundnut.webp' }],
    variants: [{ isActive: true, pricePaise: 25000, stock: 20 }],
    batches: [{ isActive: true, isCurrent: true }],
  }

  it('allows activating a complete product with real CDN image, price, stock, and current batch', () => {
    expect(canActivateProduct(validProd)).toEqual({ allowed: true, reasons: [] })
  })

  it('refuses activation if image points to /placeholders/', () => {
    const result = canActivateProduct({
      ...validProd,
      images: [{ url: '/placeholders/groundnut.svg' }],
    })
    expect(result.allowed).toBe(false)
    expect(result.reasons[0]).toContain('/placeholders/')
  })

  it('refuses activation when missing price > 0, stock, or active current batch', () => {
    const result = canActivateProduct({
      images: [],
      variants: [{ isActive: true, pricePaise: 0, stock: 0 }],
      batches: [],
    })
    expect(result.allowed).toBe(false)
    expect(result.reasons).toHaveLength(3)
  })

  it('requires a trusted HTTPS CDN lab report URL when requireLabReportForActivation is enabled', () => {
    const missingReport = canActivateProduct(validProd, {
      requireLabReportForActivation: true,
      allowedReportDomains: ['cdn.example.com'],
    })
    expect(missingReport.allowed).toBe(false)
    expect(missingReport.reasons[0]).toContain('lab report')

    const untrustedDomain = canActivateProduct(
      {
        ...validProd,
        batches: [
          {
            isActive: true,
            isCurrent: true,
            labReportUrl: 'https://evil.example.org/report.pdf',
          },
        ],
      },
      {
        requireLabReportForActivation: true,
        allowedReportDomains: ['cdn.example.com'],
      },
    )
    expect(untrustedDomain.allowed).toBe(false)

    const validReport = canActivateProduct(
      {
        ...validProd,
        batches: [
          {
            isActive: true,
            isCurrent: true,
            labReportUrl: 'https://cdn.example.com/reports/batch-01.pdf',
          },
        ],
      },
      {
        requireLabReportForActivation: true,
        allowedReportDomains: ['cdn.example.com'],
      },
    )
    expect(validReport.allowed).toBe(true)

    expect(isTrustedLabReportUrl('http://cdn.example.com/a.pdf', ['cdn.example.com'])).toBe(false)
    expect(isTrustedLabReportUrl('/placeholders/a.pdf', ['cdn.example.com'])).toBe(false)
    expect(isTrustedLabReportUrl('https://cdn.example.com/a.pdf', ['cdn.example.com'])).toBe(true)
  })
})

describe('order status transitions and checkout validation', () => {
  it('allows valid status transitions and blocks invalid transitions', () => {
    expect(canTransitionOrderStatus(ORDER_STATUS.PENDING_PAYMENT, ORDER_STATUS.PAID)).toBe(true)
    expect(canTransitionOrderStatus(ORDER_STATUS.PAID, ORDER_STATUS.CONFIRMED)).toBe(true)
    expect(canTransitionOrderStatus(ORDER_STATUS.COD_PENDING, ORDER_STATUS.CONFIRMED)).toBe(true)
    expect(canTransitionOrderStatus(ORDER_STATUS.PACKED, ORDER_STATUS.SHIPPED, 'DELIVERY')).toBe(
      true,
    )
    expect(
      canTransitionOrderStatus(ORDER_STATUS.PACKED, ORDER_STATUS.READY_FOR_PICKUP, 'STORE_PICKUP'),
    ).toBe(true)
    expect(
      canTransitionOrderStatus(ORDER_STATUS.PACKED, ORDER_STATUS.SHIPPED, 'STORE_PICKUP'),
    ).toBe(false)
    expect(
      canTransitionOrderStatus(ORDER_STATUS.PACKED, ORDER_STATUS.READY_FOR_PICKUP, 'DELIVERY'),
    ).toBe(false)
    expect(canTransitionOrderStatus(ORDER_STATUS.PENDING_PAYMENT, ORDER_STATUS.DELIVERED)).toBe(
      false,
    )
    expect(canTransitionOrderStatus(ORDER_STATUS.CANCELLED, ORDER_STATUS.PAID)).toBe(false)
    expect(canTransitionOrderStatus(ORDER_STATUS.CANCELLED, ORDER_STATUS.CANCELLED)).toBe(false)
    expect(canTransitionOrderStatus(ORDER_STATUS.REFUNDED, ORDER_STATUS.CONFIRMED)).toBe(false)
    expect(canTransitionOrderStatus(ORDER_STATUS.PICKED_UP, ORDER_STATUS.CANCELLED)).toBe(false)
    expect(canTransitionOrderStatus(ORDER_STATUS.DELIVERED, ORDER_STATUS.CANCELLED)).toBe(false)
  })

  it('requires DPDP privacy consent on checkout and caps variant qty at 10', () => {
    const base = {
      contact: { name: 'Asha', phone: '9876543210', email: 'asha@example.com' },
      address: {
        name: 'Asha',
        phone: '9876543210',
        line1: '12 Gandhi Road',
        city: 'Chennai',
        state: 'Tamil Nadu',
        pincode: '600001',
      },
      items: [{ variantId: '550e8400-e29b-41d4-a716-446655440000', qty: 2 }],
      paymentMethod: 'ONLINE',
      dpdpConsent: true,
    }
    expect(checkoutRequestSchema.parse(base).contact.phone).toBe('+919876543210')
    expect(checkoutRequestSchema.parse(base).marketingConsent).toBe(false)
    expect(
      checkoutRequestSchema.parse({
        contact: { name: 'Asha', phone: '9876543210' },
        fulfilmentMethod: 'STORE_PICKUP',
        items: [{ variantId: '550e8400-e29b-41d4-a716-446655440000', qty: 1 }],
        paymentMethod: 'ONLINE',
        dpdpConsent: true,
      }).fulfilmentMethod,
    ).toBe('STORE_PICKUP')
    expect(() =>
      checkoutRequestSchema.parse({
        contact: { name: 'Asha', phone: '9876543210' },
        fulfilmentMethod: 'DELIVERY',
        items: [{ variantId: '550e8400-e29b-41d4-a716-446655440000', qty: 1 }],
        paymentMethod: 'ONLINE',
        dpdpConsent: true,
      }),
    ).toThrow()
    expect(() => checkoutRequestSchema.parse({ ...base, dpdpConsent: false })).toThrow()
    expect(() =>
      checkoutRequestSchema.parse({
        ...base,
        items: [{ variantId: '550e8400-e29b-41d4-a716-446655440000', qty: 11 }],
      }),
    ).toThrow()
  })

  it('uses an unambiguous 32-char order number alphabet without 0/O/1/I and formats YYMMDD in IST', () => {
    expect(ORDER_NUMBER_ALPHABET).toHaveLength(32)
    expect(ORDER_NUMBER_ALPHABET).not.toMatch(/[01IO]/)
    // 20:00 UTC on Nov 25 is 01:30 IST on Nov 26
    expect(getIndiaDateYYMMDD(new Date('2026-11-25T20:00:00.000Z'))).toBe('261126')
  })

  it('parses optional phoneVerificationToken on checkoutRequestSchema for COD flows', () => {
    const withToken = checkoutRequestSchema.parse({
      contact: { name: 'Asha', phone: '9876543210' },
      fulfilmentMethod: 'STORE_PICKUP',
      items: [{ variantId: '550e8400-e29b-41d4-a716-446655440000', qty: 1 }],
      paymentMethod: 'COD',
      phoneVerificationToken: 'tok_verified_phone_123456',
      dpdpConsent: true,
    })
    expect(withToken.phoneVerificationToken).toBe('tok_verified_phone_123456')
  })

  it('validates Phase 8 track lookup, customer addresses, cancel request, and DPDP schemas', () => {
    expect(() => trackLookupRequestSchema.parse({ orderNumber: 'ORD-261125-ABCDE' })).toThrow()

    const track = trackLookupRequestSchema.parse({
      orderNumber: 'ord-261125-abcde',
      phone: '9876543210',
    })
    expect(track.orderNumber).toBe('ORD-261125-ABCDE')
    expect(track.phone).toBe('+919876543210')

    const addr = saveCustomerAddressSchema.parse({
      name: 'Meera Nair',
      phone: '9876543210',
      line1: '42 Cathedral Road',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600001',
      isDefault: true,
    })
    expect(addr.phone).toBe('+919876543210')
    expect(addr.isDefault).toBe(true)

    expect(() => cancelRequestSchema.parse({ reason: 'No' })).toThrow()
    expect(cancelRequestSchema.parse({ reason: 'Ordered wrong bottle size' }).reason).toBe(
      'Ordered wrong bottle size',
    )
  })

  it('enforces Phase 9 RBAC permission map, strong passwords, and upload presign caps', () => {
    expect(hasAdminPermission(ADMIN_ROLE.OWNER, ADMIN_PERMISSIONS.ORDERS_CANCEL)).toBe(true)
    expect(hasAdminPermission(ADMIN_ROLE.STAFF, ADMIN_PERMISSIONS.ORDERS_FULFIL)).toBe(true)
    expect(hasAdminPermission(ADMIN_ROLE.STAFF, ADMIN_PERMISSIONS.ORDERS_CANCEL)).toBe(false)
    expect(hasAdminPermission(ADMIN_ROLE.STAFF, ADMIN_PERMISSIONS.PRODUCTS_PUBLISH)).toBe(false)
    expect(hasAdminPermission(ADMIN_ROLE.STAFF, ADMIN_PERMISSIONS.BATCHES_PUBLISH)).toBe(false)
    expect(requiresStepUpForPermissions([ADMIN_PERMISSIONS.ORDERS_REFUND])).toBe(true)
    expect(requiresStepUpForPermissions([ADMIN_PERMISSIONS.ORDERS_FULFIL])).toBe(false)

    expect(() => adminStrongPasswordSchema.parse('Short1!')).toThrow()
    expect(() => adminStrongPasswordSchema.parse('Pressedoils123')).toThrow()
    expect(adminStrongPasswordSchema.parse('ColdPress#Mill94')).toBe('ColdPress#Mill94')

    expect(() =>
      adminUploadPresignSchema.parse({
        kind: 'IMAGE',
        filename: 'bottle.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
      }),
    ).toThrow()
    expect(() =>
      adminUploadPresignSchema.parse({
        kind: 'LAB_PDF',
        filename: 'lab.pdf',
        contentType: 'application/pdf',
        sizeBytes: 20 * 1024 * 1024,
      }),
    ).toThrow()
    expect(
      adminUploadPresignSchema.parse({
        kind: 'IMAGE',
        filename: 'groundnut.webp',
        contentType: 'image/webp',
        sizeBytes: 100_000,
        altText: 'Cold pressed groundnut oil glass bottle',
      }).kind,
    ).toBe('IMAGE')
  })
})

describe('Phase 10 batch check-char & verified review helpers', () => {
  it('computes and validates batch check characters deterministically', () => {
    const withCheck = appendBatchCheckChar('PO-GN-202611')
    expect(withCheck.startsWith('PO-GN-202611-')).toBe(true)
    expect(hasValidBatchCheckChar(withCheck)).toBe(true)
    const lastChar = withCheck.slice(-1)
    const tampered = withCheck.slice(0, -1) + (lastChar === 'A' ? 'B' : 'A')
    expect(hasValidBatchCheckChar(tampered)).toBe(false)
    expect(computeBatchCheckChar('PO-GN-202611')).toHaveLength(1)
  })

  it('formats default reviewer name as First name + last initial', () => {
    expect(formatDefaultReviewerName('Aarav Sharma')).toBe('Aarav S.')
    expect(formatDefaultReviewerName('Meera')).toBe('Meera')
    expect(formatDefaultReviewerName('   ')).toBe('Verified Customer')
  })

  it('detects links, phone numbers, emails, and profanity for auto-hold', () => {
    expect(detectReviewAutoHoldReasons('Fresh aroma and great taste for daily tadka.')).toEqual([])
    expect(detectReviewAutoHoldReasons('Check https://spam.example.com for cheap deals')).toContain(
      REVIEW_HOLD_REASON.LINK_DETECTED,
    )
    expect(detectReviewAutoHoldReasons('Call me at 9876543210 for bulk')).toContain(
      REVIEW_HOLD_REASON.CONTACT_DETAILS,
    )
    expect(detectReviewAutoHoldReasons('Email me at buyer@example.com')).toContain(
      REVIEW_HOLD_REASON.CONTACT_DETAILS,
    )
    expect(detectReviewAutoHoldReasons('This is total shit oil')).toContain(
      REVIEW_HOLD_REASON.PROFANITY,
    )
  })

  it('validates batchLookupQuerySchema and createVerifiedReviewSchema', () => {
    expect(batchLookupQuerySchema.parse({ batchNo: 'PO-GN-202611' }).batchNo).toBe('PO-GN-202611')
    expect(() => batchLookupQuerySchema.parse({ batchNo: '!' })).toThrow()
    expect(() =>
      createVerifiedReviewSchema.parse({
        orderNumber: 'PO-261129-ABC1',
        productId: '00000000-0000-4000-8000-000000000001',
        rating: 6,
        body: 'Great oil for cooking!',
      }),
    ).toThrow()
  })
})
