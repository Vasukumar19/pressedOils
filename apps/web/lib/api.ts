import {
  type AccountOverviewResponseDto,
  accountOverviewResponseSchema,
  type AuthOtpVerifyResponseDto,
  authOtpVerifyResponseSchema,
  type CancelRequestDto,
  type CancelRequestResponseDto,
  cancelRequestResponseSchema,
  type CartValidateRequest,
  cartValidateResponseSchema,
  type CartValidateResponseDto,
  type CheckoutFailRequest,
  checkoutFailResponseSchema,
  type CheckoutFailResponseDto,
  type CheckoutRequest,
  checkoutResponseSchema,
  type CheckoutResponseDto,
  type CheckoutVerifyRequest,
  checkoutVerifyResponseSchema,
  type CheckoutVerifyResponseDto,
  type CreateVerifiedReviewDto,
  type CustomerAddressDto,
  customerAddressSchema,
  type CustomerProfileDto,
  customerProfileSchema,
  DEFAULT_MAX_QTY_PER_VARIANT,
  type DpdpDeleteResponseDto,
  dpdpDeleteResponseSchema,
  type DpdpExportResponseDto,
  dpdpExportResponseSchema,
  type DpdpReviewAction,
  type OrderDetailResponseDto,
  orderDetailResponseSchema,
  type OtpSendRequestDto,
  otpSendResponseSchema,
  type OtpSendResponseDto,
  type OtpVerifyRequestDto,
  otpVerifyResponseSchema,
  type OtpVerifyResponseDto,
  type PickupCodeReissueRequestDto,
  type PickupCodeReissueResponseDto,
  pickupCodeReissueResponseSchema,
  pincodeLookupResponseSchema,
  type PincodeLookupResponseDto,
  productListQuerySchema,
  type ProductListQuery,
  publicAvailabilityResponseSchema,
  type PublicAvailabilityResponseDto,
  publicBatchLookupResponseSchema,
  type PublicBatchLookupResponseDto,
  publicProductListResponseSchema,
  type PublicProductListResponseDto,
  publicProductReviewsResponseSchema,
  type PublicProductReviewsResponseDto,
  publicProductSchema,
  type PublicProductDto,
  publicSettingsResponseSchema,
  type PublicSettingsResponseDto,
  type SaveCustomerAddressDto,
  type TrackLookupRequestDto,
  type TrackLookupResponseDto,
  trackLookupResponseSchema,
  type UpdateCustomerProfileDto,
  type UpdateVerifiedReviewDto,
} from '@pressedoils/shared'
import { getPublicApiBaseUrl, getServerApiBaseUrl } from './env'

export const WEB_CACHE_TAGS = {
  PRODUCTS: 'products',
  SETTINGS: 'settings',
  product: (slug: string) => `product:${slug}`,
} as const

const FETCH_TIMEOUT_MS = 5000

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly url: string,
    public readonly code?: string,
    public readonly captchaRequired?: boolean,
  ) {
    super(message)
    this.name = 'ApiRequestError'
  }
}

function buildProductsQueryString(query: ProductListQuery): string {
  const params = new URLSearchParams()
  if (query.inStockOnly !== undefined) params.set('inStockOnly', String(query.inStockOnly))
  if (query.size !== undefined) params.set('size', query.size)
  if (query.minPricePaise !== undefined) params.set('minPricePaise', String(query.minPricePaise))
  if (query.maxPricePaise !== undefined) params.set('maxPricePaise', String(query.maxPricePaise))
  params.set('sort', query.sort)
  params.set('page', String(query.page))
  params.set('pageSize', String(query.pageSize))
  return params.toString()
}

/**
 * Fetches active catalog products on the server with tag-based ISR + short timeout.
 * Intentionally throws on transport/API errors so Next.js ISR preserves the last
 * healthy cached page instead of caching an error screen.
 */
export async function fetchPublicProducts(
  query: Partial<ProductListQuery> = {},
): Promise<PublicProductListResponseDto> {
  const validated = productListQuerySchema.parse(query)
  const qs = buildProductsQueryString(validated)
  const url = `${getServerApiBaseUrl()}/products?${qs}`

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 30, tags: [WEB_CACHE_TAGS.PRODUCTS] },
  })

  if (!res.ok) {
    throw new ApiRequestError(`Failed to load products (${res.status})`, res.status, url)
  }

  const json: unknown = await res.json()
  return publicProductListResponseSchema.parse(json)
}

/**
 * Fetches a single product by slug on the server.
 * Returns null only for HTTP 404 so the page renders a true HTTP 404 via notFound().
 * Throws on any other error so ISR stale cache behavior stays intact.
 */
export async function fetchPublicProductBySlug(slug: string): Promise<PublicProductDto | null> {
  const safeSlug = encodeURIComponent(slug.trim())
  const url = `${getServerApiBaseUrl()}/products/${safeSlug}`

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: {
      revalidate: 60,
      tags: [WEB_CACHE_TAGS.PRODUCTS, WEB_CACHE_TAGS.product(slug.trim())],
    },
  })

  if (res.status === 404) {
    return null
  }

  if (!res.ok) {
    throw new ApiRequestError(`Failed to load product "${slug}" (${res.status})`, res.status, url)
  }

  const json: unknown = await res.json()
  return publicProductSchema.parse(json)
}

/**
 * Fetches public storefront settings (brand name, shipping thresholds, legal details, limits).
 * Throws on failure so stale cached settings stay intact during transient API blips.
 */
export async function fetchPublicSettings(): Promise<PublicSettingsResponseDto> {
  const url = `${getServerApiBaseUrl()}/settings`

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    next: { revalidate: 60, tags: [WEB_CACHE_TAGS.SETTINGS] },
  })

  if (!res.ok) {
    throw new ApiRequestError(`Failed to load settings (${res.status})`, res.status, url)
  }

  const json: unknown = await res.json()
  return publicSettingsResponseSchema.parse(json)
}

/**
 * Live availability fetch for client components (page load, window focus, post-add).
 * Uses `cache: 'no-store'` and respects the API's 50-UUID per-request limit.
 */
export async function fetchLiveAvailability(
  variantIds: readonly string[],
  signal?: AbortSignal,
): Promise<PublicAvailabilityResponseDto> {
  const uniqueIds = Array.from(new Set(variantIds.map((id) => id.trim()).filter(Boolean)))
  if (uniqueIds.length === 0) {
    return { items: [], maxOrderQtyPerVariant: DEFAULT_MAX_QTY_PER_VARIANT }
  }

  const chunks: string[][] = []
  for (let i = 0; i < uniqueIds.length; i += 50) {
    chunks.push(uniqueIds.slice(i, i + 50))
  }

  const responses = await Promise.all(
    chunks.map(async (chunk) => {
      const url = `${getPublicApiBaseUrl()}/products/availability?variantIds=${encodeURIComponent(
        chunk.join(','),
      )}`
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
      })
      if (!res.ok) {
        throw new ApiRequestError(`Failed to check availability (${res.status})`, res.status, url)
      }
      const json: unknown = await res.json()
      return publicAvailabilityResponseSchema.parse(json)
    }),
  )

  return {
    items: responses.flatMap((r) => r.items),
    maxOrderQtyPerVariant: responses[0]?.maxOrderQtyPerVariant ?? DEFAULT_MAX_QTY_PER_VARIANT,
  }
}

export async function lookupServiceablePincode(
  pincode: string,
  signal?: AbortSignal,
): Promise<PincodeLookupResponseDto> {
  const url = `${getPublicApiBaseUrl()}/pincode/${encodeURIComponent(pincode.trim())}`
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new ApiRequestError(`Failed to check pincode (${res.status})`, res.status, url)
  }
  const json: unknown = await res.json()
  return pincodeLookupResponseSchema.parse(json)
}

export async function validateCartOnServer(
  payload: CartValidateRequest,
  options: { sessionToken?: string; signal?: AbortSignal } = {},
): Promise<{ data: CartValidateResponseDto; nextSessionToken: string | null }> {
  const url = `${getPublicApiBaseUrl()}/cart/validate`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })

  const nextSessionToken = res.headers.get('x-cart-session')

  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Unable to validate bag (${res.status})`),
      res.status,
      url,
    )
  }

  const json: unknown = await res.json()
  return {
    data: cartValidateResponseSchema.parse(json),
    nextSessionToken,
  }
}

function formatWebFieldLabel(key: string): string {
  const map: Record<string, string> = {
    name: 'Full name',
    phone: 'Mobile number',
    email: 'Email',
    line1: 'Street address',
    city: 'City',
    state: 'State',
    pincode: 'Pincode',
    dpdpConsent: 'Policy consent',
    orderNumber: 'Order number',
    body: 'Review text',
    authorDisplay: 'Display name',
  }
  return map[key] ?? key.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
}

async function readApiErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const errBody = (await res.json()) as {
      message?: unknown
      details?: unknown
    }
    let base = ''
    if (typeof errBody?.message === 'string' && errBody.message.trim()) {
      base = errBody.message.trim()
    } else if (Array.isArray(errBody?.message)) {
      base = errBody.message.filter((v): v is string => typeof v === 'string').join(', ')
    }

    const detailItems: string[] = []
    if (
      errBody?.details &&
      typeof errBody.details === 'object' &&
      !Array.isArray(errBody.details)
    ) {
      const detailsObj = errBody.details as Record<string, unknown>
      const fieldMap =
        detailsObj.fieldErrors &&
        typeof detailsObj.fieldErrors === 'object' &&
        !Array.isArray(detailsObj.fieldErrors)
          ? (detailsObj.fieldErrors as Record<string, unknown>)
          : detailsObj

      for (const [k, v] of Object.entries(fieldMap)) {
        if (k === 'formErrors') continue
        if (Array.isArray(v)) {
          const first = v.find((m): m is string => typeof m === 'string' && m.trim().length > 0)
          if (first) detailItems.push(`${formatWebFieldLabel(k)}: ${first}`)
        } else if (typeof v === 'string' && v.trim()) {
          detailItems.push(`${formatWebFieldLabel(k)}: ${v}`)
        }
      }
      if (Array.isArray(detailsObj.formErrors)) {
        for (const m of detailsObj.formErrors) {
          if (typeof m === 'string' && m.trim()) detailItems.push(m.trim())
        }
      }
    }

    if (detailItems.length > 0) {
      return base ? `${base} — ${detailItems.join('; ')}` : detailItems.join('; ')
    }
    if (base) return base
  } catch {
    // Ignore parse error and fall back to status text
  }
  return fallback
}

export async function createCheckoutOrder(
  payload: CheckoutRequest,
  options: { idempotencyKey: string; sessionToken?: string; signal?: AbortSignal },
): Promise<{ data: CheckoutResponseDto; nextSessionToken: string | null }> {
  const url = '/api/checkout'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Idempotency-Key': options.idempotencyKey,
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(15_000),
  })

  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Checkout could not be completed (${res.status})`),
      res.status,
      url,
    )
  }

  const json: unknown = await res.json()
  return {
    data: checkoutResponseSchema.parse(json),
    nextSessionToken,
  }
}

export async function verifyCheckoutPayment(
  payload: CheckoutVerifyRequest,
  signal?: AbortSignal,
): Promise<CheckoutVerifyResponseDto> {
  const url = `${getPublicApiBaseUrl()}/checkout/verify`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(15_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Payment verification failed (${res.status})`),
      res.status,
      url,
    )
  }
  const json: unknown = await res.json()
  return checkoutVerifyResponseSchema.parse(json)
}

export async function failCheckoutPayment(
  payload: CheckoutFailRequest,
  signal?: AbortSignal,
): Promise<CheckoutFailResponseDto> {
  const url = `${getPublicApiBaseUrl()}/checkout/fail`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Unable to cancel payment session (${res.status})`),
      res.status,
      url,
    )
  }
  const json: unknown = await res.json()
  return checkoutFailResponseSchema.parse(json)
}

export async function mockCompleteCheckoutPayment(
  orderId: string,
  signal?: AbortSignal,
): Promise<CheckoutVerifyResponseDto> {
  const url = `${getPublicApiBaseUrl()}/checkout/mock-complete`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ orderId }),
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(15_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Mock payment failed (${res.status})`),
      res.status,
      url,
    )
  }
  const json: unknown = await res.json()
  return checkoutVerifyResponseSchema.parse(json)
}

export async function sendOtpCode(
  payload: OtpSendRequestDto,
  options: { sessionToken?: string; signal?: AbortSignal } = {},
): Promise<{ data: OtpSendResponseDto; nextSessionToken: string | null }> {
  const url = '/api/auth/otp/send'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(12_000),
  })

  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    let message = `Unable to send verification OTP (${res.status})`
    let code: string | undefined
    let captchaRequired: boolean | undefined
    try {
      const errBody = (await res.json()) as {
        message?: string
        code?: string
        captchaRequired?: boolean
      }
      if (typeof errBody?.message === 'string' && errBody.message.trim()) {
        message = errBody.message
      }
      code = errBody?.code
      captchaRequired = errBody?.captchaRequired
    } catch {
      // Ignore parse failure
    }
    throw new ApiRequestError(message, res.status, url, code, captchaRequired)
  }

  const json: unknown = await res.json()
  return {
    data: otpSendResponseSchema.parse(json),
    nextSessionToken,
  }
}

export async function verifyOtpCode(
  payload: OtpVerifyRequestDto,
  options: { sessionToken?: string; signal?: AbortSignal } = {},
): Promise<{ data: OtpVerifyResponseDto; nextSessionToken: string | null }> {
  const url = `${getPublicApiBaseUrl()}/otp/verify`
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(12_000),
  })

  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Unable to verify OTP (${res.status})`),
      res.status,
      url,
    )
  }

  const json: unknown = await res.json()
  return {
    data: otpVerifyResponseSchema.parse(json),
    nextSessionToken,
  }
}

export async function verifyAuthOtp(
  payload: OtpVerifyRequestDto,
  options: { sessionToken?: string; signal?: AbortSignal } = {},
): Promise<{ data: AuthOtpVerifyResponseDto; nextSessionToken: string | null }> {
  const url = '/api/auth/otp/verify'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(12_000),
  })

  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Unable to verify OTP (${res.status})`),
      res.status,
      url,
    )
  }

  const json: unknown = await res.json()
  return {
    data: authOtpVerifyResponseSchema.parse(json),
    nextSessionToken,
  }
}

export async function logoutAccount(allDevices = false): Promise<void> {
  const url = allDevices ? '/api/auth/logout-all' : '/api/auth/logout'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(await readApiErrorMessage(res, 'Sign out failed'), res.status, url)
  }
}

export async function fetchAccountOverview(): Promise<AccountOverviewResponseDto | null> {
  const url = '/api/account/me'
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (res.status === 401) {
    return null
  }
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Failed to load account (${res.status})`),
      res.status,
      url,
    )
  }
  const json: unknown = await res.json()
  return accountOverviewResponseSchema.parse(json)
}

export async function updateAccountProfile(
  payload: UpdateCustomerProfileDto,
): Promise<CustomerProfileDto> {
  const url = '/api/account/profile'
  const res = await fetch(url, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Failed to update profile (${res.status})`),
      res.status,
      url,
    )
  }
  return customerProfileSchema.parse(await res.json())
}

export async function createSavedAddress(
  payload: SaveCustomerAddressDto,
): Promise<CustomerAddressDto> {
  const url = '/api/account/addresses'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Failed to save address (${res.status})`),
      res.status,
      url,
    )
  }
  return customerAddressSchema.parse(await res.json())
}

export async function deleteSavedAddress(addressId: string): Promise<void> {
  const url = `/api/account/addresses/${encodeURIComponent(addressId)}`
  const res = await fetch(url, {
    method: 'DELETE',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Failed to remove address (${res.status})`),
      res.status,
      url,
    )
  }
}

export async function fetchAccountOrderDetail(
  orderNumber: string,
): Promise<OrderDetailResponseDto> {
  const url = `/api/account/orders/${encodeURIComponent(orderNumber)}`
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Unable to load order ${orderNumber}`),
      res.status,
      url,
    )
  }
  return orderDetailResponseSchema.parse(await res.json())
}

export async function requestAccountOrderCancellation(
  orderNumber: string,
  payload: CancelRequestDto,
): Promise<CancelRequestResponseDto> {
  const url = `/api/account/orders/${encodeURIComponent(orderNumber)}/cancel-request`
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to submit cancellation request'),
      res.status,
      url,
    )
  }
  return cancelRequestResponseSchema.parse(await res.json())
}

export async function lookupOrderTracking(
  payload: TrackLookupRequestDto,
): Promise<TrackLookupResponseDto> {
  const url = '/api/track/lookup'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) {
    let message = await readApiErrorMessage(
      res,
      'We could not find an active order matching those details.',
    )
    let code: string | undefined
    let captchaRequired: boolean | undefined
    try {
      const cloned = (await res
        .clone()
        .json()
        .catch(() => null)) as {
        message?: string
        code?: string
        captchaRequired?: boolean
      } | null
      if (cloned?.message) message = cloned.message
      code = cloned?.code
      captchaRequired = cloned?.captchaRequired
    } catch {
      // Ignore
    }
    throw new ApiRequestError(message, res.status, url, code, captchaRequired)
  }
  return trackLookupResponseSchema.parse(await res.json())
}

export async function unlockTrackOrderWithOtp(
  payload: { orderNumber: string; phone: string; verificationToken: string },
  options: { sessionToken?: string } = {},
): Promise<{ data: OrderDetailResponseDto; nextSessionToken: string | null }> {
  const url = '/api/track/verify-otp'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to unlock order details'),
      res.status,
      url,
    )
  }
  return { data: orderDetailResponseSchema.parse(await res.json()), nextSessionToken }
}

export async function requestGuestTrackCancellation(
  payload: { orderNumber: string; phone: string; verificationToken: string; reason: string },
  options: { sessionToken?: string } = {},
): Promise<{ data: CancelRequestResponseDto; nextSessionToken: string | null }> {
  const url = '/api/track/cancel-request'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to submit cancellation request'),
      res.status,
      url,
    )
  }
  return { data: cancelRequestResponseSchema.parse(await res.json()), nextSessionToken }
}

export async function reissueStorePickupCode(
  payload: PickupCodeReissueRequestDto,
  options: { sessionToken?: string } = {},
): Promise<{ data: PickupCodeReissueResponseDto; nextSessionToken: string | null }> {
  const url = '/api/orders/pickup-code/reissue'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to send a new pickup code right now'),
      res.status,
      url,
    )
  }
  return { data: pickupCodeReissueResponseSchema.parse(await res.json()), nextSessionToken }
}

export async function exportDpdpCustomerData(
  verificationToken: string,
  options: { sessionToken?: string } = {},
): Promise<{ data: DpdpExportResponseDto; nextSessionToken: string | null }> {
  const url = '/api/account/dpdp/export'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify({ verificationToken }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to export personal data'),
      res.status,
      url,
    )
  }
  return { data: dpdpExportResponseSchema.parse(await res.json()), nextSessionToken }
}

export async function deleteDpdpCustomerAccount(
  verificationToken: string,
  options: { sessionToken?: string; reviewAction?: DpdpReviewAction } = {},
): Promise<{ data: DpdpDeleteResponseDto; nextSessionToken: string | null }> {
  const url = '/api/account/dpdp/delete'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.sessionToken ? { 'X-Cart-Session': options.sessionToken } : {}),
    },
    body: JSON.stringify({
      verificationToken,
      ...(options.reviewAction ? { reviewAction: options.reviewAction } : {}),
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  })
  const nextSessionToken = res.headers.get('x-cart-session')
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to delete account'),
      res.status,
      url,
    )
  }
  return { data: dpdpDeleteResponseSchema.parse(await res.json()), nextSessionToken }
}

export async function fetchBatchLookup(
  batchNo: string,
  signal?: AbortSignal,
): Promise<PublicBatchLookupResponseDto | null> {
  const url = `${getPublicApiBaseUrl()}/batches/lookup?batchNo=${encodeURIComponent(batchNo.trim())}`
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (res.status === 404) {
    return null
  }
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Unable to look up batch (${res.status})`),
      res.status,
      url,
    )
  }
  return publicBatchLookupResponseSchema.parse(await res.json())
}

export async function fetchProductReviews(
  slug: string,
  page = 1,
  pageSize = 10,
): Promise<PublicProductReviewsResponseDto> {
  const safeSlug = encodeURIComponent(slug.trim())
  const base = typeof window === 'undefined' ? getServerApiBaseUrl() : getPublicApiBaseUrl()
  const url = `${base}/products/${safeSlug}/reviews?page=${page}&pageSize=${pageSize}`
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    ...(typeof window === 'undefined'
      ? { next: { revalidate: 30, tags: [WEB_CACHE_TAGS.product(slug.trim())] } }
      : { cache: 'no-store' as const }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, `Failed to load reviews (${res.status})`),
      res.status,
      url,
    )
  }
  return publicProductReviewsResponseSchema.parse(await res.json())
}

export interface CustomerOrderReviewItem {
  productId: string
  productName: string
  productSlug: string
  sizeLabel: string
  eligibleToCreate: boolean
  reasonIfIneligible: string | null
  existingReview: {
    id: string
    rating: number
    body: string
    authorDisplay: string
    verifiedCity: string | null
    status: 'PUBLISHED' | 'HELD' | 'HIDDEN'
    holdReasons: string[]
    editedAt: string | null
    canEdit: boolean
    createdAt: string
  } | null
}

export interface CustomerOrderReviewsResponse {
  orderNumber: string
  defaultAuthorDisplay: string
  orderCity: string | null
  items: CustomerOrderReviewItem[]
}

export async function fetchAccountOrderReviews(
  orderNumber: string,
): Promise<CustomerOrderReviewsResponse> {
  const url = `/api/account/orders/${encodeURIComponent(orderNumber)}/reviews`
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'same-origin',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to load review eligibility'),
      res.status,
      url,
    )
  }
  return (await res.json()) as CustomerOrderReviewsResponse
}

export async function createVerifiedReview(payload: CreateVerifiedReviewDto) {
  const url = '/api/account/reviews'
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to submit review'),
      res.status,
      url,
    )
  }
  return (await res.json()) as {
    id: string
    status: 'PUBLISHED' | 'HELD' | 'HIDDEN'
    holdReasons: string[]
  }
}

export async function updateVerifiedReview(reviewId: string, payload: UpdateVerifiedReviewDto) {
  const url = `/api/account/reviews/${encodeURIComponent(reviewId)}`
  const res = await fetch(url, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  if (!res.ok) {
    throw new ApiRequestError(
      await readApiErrorMessage(res, 'Unable to update review'),
      res.status,
      url,
    )
  }
  return (await res.json()) as {
    id: string
    status: 'PUBLISHED' | 'HELD' | 'HIDDEN'
    holdReasons: string[]
  }
}
