import {
  type AdminPermission,
  type AdminProfileDto,
  type AdminUploadPresignDto,
  type OwnerUpdateSettingsDto,
  type PublicSettingsResponseDto,
} from '@pressedoils/shared'
import { parseApiErrorDetails, pushAdminAlert } from './form-validation'

export class AdminApiError extends Error {
  readonly status: number
  readonly code?: string
  readonly stepUpRequired: boolean
  readonly reasons?: string[]
  readonly fieldErrors?: Record<string, string>
  readonly items?: string[]

  constructor(
    message: string,
    status: number,
    options?: {
      code?: string
      stepUpRequired?: boolean
      reasons?: string[]
      fieldErrors?: Record<string, string>
      items?: string[]
    },
  ) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
    this.code = options?.code
    this.stepUpRequired = Boolean(options?.stepUpRequired || options?.code === 'STEP_UP_REQUIRED')
    this.reasons = options?.reasons
    this.fieldErrors = options?.fieldErrors
    this.items = options?.items
  }
}

export async function adminFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const clean = path.replace(/^\/+/, '')
  const url = `/api/admin-proxy/${clean}`
  const headers = new Headers(init.headers)
  if (!headers.has('Accept')) headers.set('Accept', 'application/json')
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers,
    cache: 'no-store',
  })

  if (!res.ok) {
    let baseMessage = `Request failed (${res.status})`
    let code: string | undefined
    let reasons: string[] | undefined
    let fieldErrors: Record<string, string> | undefined
    let items: string[] = []
    try {
      const errJson = (await res.json()) as {
        message?: unknown
        code?: string
        reasons?: string[]
        details?: unknown
      }
      if (typeof errJson.message === 'string') {
        baseMessage = errJson.message
      } else if (Array.isArray(errJson.message)) {
        baseMessage = errJson.message.join(', ')
      }
      code = errJson.code
      reasons = errJson.reasons
      const parsed = parseApiErrorDetails({ details: errJson.details, reasons: errJson.reasons })
      if (Object.keys(parsed.fieldErrors).length > 0) {
        fieldErrors = parsed.fieldErrors
      }
      items = parsed.items
    } catch {
      // ignore non-json error bodies
    }

    const stepUpRequired = code === 'STEP_UP_REQUIRED'
    const fullMessage = items.length > 0 ? `${baseMessage}: ${items.join('; ')}` : baseMessage

    if (!stepUpRequired && !(res.status === 401 && clean === 'auth/me')) {
      pushAdminAlert({
        kind: 'error',
        title: items.length > 0 ? baseMessage : 'Action could not be completed',
        message: items.length > 0 ? undefined : baseMessage,
        items: items.length > 0 ? items : undefined,
      })
    }

    throw new AdminApiError(fullMessage, res.status, {
      code,
      stepUpRequired,
      reasons,
      fieldErrors,
      items: items.length > 0 ? items : undefined,
    })
  }

  const ct = res.headers.get('content-type') ?? ''
  if (ct.includes('text/csv')) {
    return (await res.text()) as unknown as T
  }
  if (res.status === 204) {
    return undefined as T
  }
  return (await res.json()) as T
}

export interface AdminOverviewDto {
  openFulfilmentCount: number
  pendingAttentionCount: number
  cancellationRequestsCount: number
  flaggedMovementsCount: number
  placeholderProductsCount: number
  lowStockCount: number
  lowStock: Array<{
    variantId: string
    productId: string
    productName: string
    sku: string
    sizeLabel: string
    stock: number
    reserved: number
    available: number
    threshold: number
  }>
  flaggedMovementsPreview: Array<{
    id: string
    sku: string
    delta: number
    reason: string
    createdAt: string
  }>
  revenueSummary: {
    capturedOrdersCount: number
    grossCapturedPaise: number
    refundedPaise: number
  } | null
}

export interface AdminProductListItem {
  id: string
  slug: string
  name: string
  originRegion: string
  hsnCode: string | null
  isActive: boolean
  sortOrder: number
  brand: string
  imageCount: number
  primaryImageUrl: string | null
  hasPlaceholderImage: boolean
  variantsCount: number
  totalAvailableUnits: number
  lowStockCount: number
  currentBatchNo: string | null
  currentBatchPublished: boolean
  activationCheck: { allowed: boolean; reasons: string[] }
  updatedAt: string
}

export interface AdminProductDetail {
  id: string
  slug: string
  name: string
  description: string
  bestFor: string
  originRegion: string
  hsnCode: string | null
  brand: string
  isActive: boolean
  sortOrder: number
  activationCheck: { allowed: boolean; reasons: string[] }
  images: Array<{
    id: string
    assetId: string | null
    url: string
    alt: string
    sortOrder: number
  }>
  variants: Array<{
    id: string
    sku: string
    sizeLabel: string
    pricePaise: number
    mrpPaise: number
    stock: number
    reserved: number
    available: number
    lowStockThreshold: number
    isActive: boolean
  }>
  batches: Array<{
    id: string
    productId: string
    variantId: string | null
    batchNo: string
    pressedOn: string
    bestBefore: string
    pressedOnDisplay: string
    bestBeforeDisplay: string
    labReportAssetId: string | null
    labReportUrl: string | null
    labReportChecksum: string | null
    labTestedOn: string | null
    draftNote: string | null
    isCurrent: boolean
    isActive: boolean
    publishedAt: string | null
    lockedAt: string | null
  }>
  recentMovements: Array<{
    id: string
    variantId: string
    sku: string
    sizeLabel: string
    delta: number
    reason: string
    actor: string
    needsReview: boolean
    reviewedAt: string | null
    createdAt: string
  }>
}

export interface FinalisedUploadDto {
  id: string
  kind: 'IMAGE' | 'LAB_PDF'
  status: string
  publicUrl: string
  publicKey: string
  responsiveUrls: Record<string, string> | null
  sha256Hex: string
  altText: string | null
  width: number | null
  height: number | null
  sanitizedFilename: string
}

export async function uploadAssetViaQuarantine(input: {
  file: File
  kind: 'IMAGE' | 'LAB_PDF'
  altText?: string
}): Promise<FinalisedUploadDto> {
  const payload: AdminUploadPresignDto = {
    kind: input.kind,
    filename: input.file.name,
    contentType: input.file.type || (input.kind === 'LAB_PDF' ? 'application/pdf' : 'image/jpeg'),
    sizeBytes: input.file.size,
    ...(input.kind === 'IMAGE' ? { altText: input.altText } : {}),
  }

  const presign = await adminFetch<{
    assetId: string
    method: 'PUT'
    uploadUrl: string
    headers: Record<string, string>
    storageProvider: 's3' | 'local'
  }>('uploads/presign', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

  const targetUrl =
    presign.storageProvider === 'local'
      ? `/api/admin-proxy/uploads/${presign.assetId}/quarantine`
      : presign.uploadUrl

  const uploadRes = await fetch(targetUrl, {
    method: presign.method,
    headers: {
      'Content-Type': payload.contentType,
    },
    body: input.file,
    ...(presign.storageProvider === 'local' ? { credentials: 'same-origin' as const } : {}),
  })

  if (!uploadRes.ok) {
    throw new AdminApiError(`Quarantine upload failed (${uploadRes.status})`, uploadRes.status)
  }

  return adminFetch<FinalisedUploadDto>(`uploads/${presign.assetId}/finalise`, {
    method: 'POST',
  })
}

export function hasPerm(profile: AdminProfileDto | null, perm: AdminPermission): boolean {
  return Boolean(profile && profile.permissions.includes(perm))
}

export const adminApi = {
  getMe: () => adminFetch<AdminProfileDto>('auth/me'),
  login: (body: { email: string; password: string; totpOrBackupCode: string }) =>
    adminFetch<AdminProfileDto>('auth/login', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => adminFetch<{ loggedOut: true }>('auth/logout', { method: 'POST' }),
  stepUp: (totpOrBackupCode: string) =>
    adminFetch<{ stepUpValidUntil: string }>('auth/step-up', {
      method: 'POST',
      body: JSON.stringify({ totpOrBackupCode }),
    }),
  verifySetup: (token: string) =>
    adminFetch<{ email: string; role: string }>('auth/setup/verify', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  beginSetup: (token: string, password: string) =>
    adminFetch<{ email: string; role: string; otpauthUri: string; secretBase32: string }>(
      'auth/setup/begin',
      { method: 'POST', body: JSON.stringify({ token, password }) },
    ),
  completeSetup: (token: string, password: string, totpCode: string) =>
    adminFetch<{ setupComplete: true; email: string; recoveryCodes: string[] }>(
      'auth/setup/complete',
      { method: 'POST', body: JSON.stringify({ token, password, totpCode }) },
    ),
  getOverview: () => adminFetch<AdminOverviewDto>('overview'),
  listProducts: () => adminFetch<AdminProductListItem[]>('products'),
  getProduct: (id: string) => adminFetch<AdminProductDetail>(`products/${id}`),
  createProduct: (body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>('products', { method: 'POST', body: JSON.stringify(body) }),
  updateProduct: (id: string, body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>(`products/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  publishProduct: (id: string, isActive: boolean) =>
    adminFetch<AdminProductDetail>(`products/${id}/publish`, {
      method: 'POST',
      body: JSON.stringify({ isActive }),
    }),
  addProductImage: (productId: string, body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>(`products/${productId}/images`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deleteProductImage: (productId: string, imageId: string) =>
    adminFetch<AdminProductDetail>(`products/${productId}/images/${imageId}`, {
      method: 'DELETE',
    }),
  createVariant: (productId: string, body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>(`products/${productId}/variants`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateVariant: (variantId: string, body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>(`variants/${variantId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  adjustStock: (variantId: string, body: { delta: number; reason: string; note: string }) =>
    adminFetch<{ newStock: number; needsReview: boolean }>(`variants/${variantId}/stock`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  createBatch: (body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>('batches', { method: 'POST', body: JSON.stringify(body) }),
  updateBatch: (batchId: string, body: Record<string, unknown>) =>
    adminFetch<AdminProductDetail>(`batches/${batchId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  publishBatch: (batchId: string, setCurrent = true) =>
    adminFetch<AdminProductDetail>(`batches/${batchId}/publish`, {
      method: 'POST',
      body: JSON.stringify({ setCurrent }),
    }),
  recallBatch: (batchId: string, reason: string) =>
    adminFetch<{ recalled: true; batchId: string; batchNo: string }>(`batches/${batchId}/recall`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  listReviews: (params: URLSearchParams) =>
    adminFetch<{
      total: number
      page: number
      pageSize: number
      items: Array<{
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
      }>
    }>(`reviews?${params.toString()}`),
  flagReview: (id: string, reason: string) =>
    adminFetch<{ flagged: true; flaggedAt: string }>(`reviews/${id}/flag`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  approveReview: (id: string) =>
    adminFetch<{ status: 'PUBLISHED' }>(`reviews/${id}/approve`, { method: 'POST' }),
  hideReview: (
    id: string,
    body: { reasonCode: 'ABUSE' | 'SPAM' | 'PERSONAL_DATA' | 'OFF_TOPIC'; note: string },
  ) =>
    adminFetch<{ status: 'HIDDEN' }>(`reviews/${id}/hide`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  replyToReview: (id: string, reply: string) =>
    adminFetch<{ ownerReply: string; ownerReplyAt: string }>(`reviews/${id}/reply`, {
      method: 'POST',
      body: JSON.stringify({ reply }),
    }),
  listFlaggedReviews: () =>
    adminFetch<
      Array<{
        id: string
        variantId: string
        productName: string
        sku: string
        sizeLabel: string
        delta: number
        reason: string
        actor: string
        reviewedAt: string | null
        reviewedByEmail: string | null
        createdAt: string
      }>
    >('inventory/reviews'),
  acknowledgeReview: (id: string) =>
    adminFetch<{ reviewed: true }>(`inventory/reviews/${id}/acknowledge`, { method: 'POST' }),
  listOrders: (params: URLSearchParams) =>
    adminFetch<{
      total: number
      page: number
      pageSize: number
      items: Array<{
        id: string
        orderNumber: string
        orderStatus: string
        paymentMethod: 'ONLINE' | 'COD'
        paymentStatus: string
        fulfilmentMethod: 'DELIVERY' | 'STORE_PICKUP'
        needsAttention: boolean
        cancellationRequested: boolean
        customerName: string
        maskedPhone: string
        itemCount: number
        totalPaise: number | null
        createdAt: string
      }>
    }>(`orders?${params.toString()}`),
  getOrder: (id: string) => adminFetch<Record<string, unknown>>(`orders/${id}`),
  orderAction: (
    orderId: string,
    action: string,
    body?: Record<string, unknown>,
    idempotencyKey?: string,
  ) =>
    adminFetch<Record<string, unknown>>(`orders/${orderId}/${action}`, {
      method: 'POST',
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      body: JSON.stringify(body ?? {}),
    }),
  listCoupons: () =>
    adminFetch<
      Array<{
        id: string
        code: string
        type: 'PERCENT' | 'FLAT'
        value: number
        minOrderPaise: number
        maxDiscountPaise: number | null
        expiresAt: string | null
        usageLimit: number | null
        usedCount: number
        isActive: boolean
      }>
    >('coupons'),
  createCoupon: (body: Record<string, unknown>) =>
    adminFetch('coupons', { method: 'POST', body: JSON.stringify(body) }),
  updateCoupon: (id: string, body: Record<string, unknown>) =>
    adminFetch(`coupons/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  listPincodes: () =>
    adminFetch<
      Array<{
        pincode: string
        city: string
        state: string
        deliveryDays: number
        codAllowed: boolean
        shippingPaise: number
        isActive: boolean
      }>
    >('pincodes'),
  upsertPincode: (body: Record<string, unknown>) =>
    adminFetch('pincodes', { method: 'PUT', body: JSON.stringify(body) }),
  listPickupLocations: () =>
    adminFetch<
      Array<{
        id: string
        name: string
        address: string
        hours: string
        prepTimeMinutes: number
        isSample: boolean
        isActive: boolean
      }>
    >('pickup-locations'),
  createPickupLocation: (body: Record<string, unknown>) =>
    adminFetch('pickup-locations', { method: 'POST', body: JSON.stringify(body) }),
  updatePickupLocation: (id: string, body: Record<string, unknown>) =>
    adminFetch(`pickup-locations/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  getSettingsSnapshot: () =>
    adminFetch<{
      publicSettings: PublicSettingsResponseDto
      freeShippingStartsAt: string | null
      freeShippingEndsAt: string | null
      holdWindowDays: number
      maxActiveCodOrdersPerPhone: number
      dpdpRetentionDays: number
      gstHsnDefault: string | null
    }>('settings/snapshot'),
  updateSettings: (body: OwnerUpdateSettingsDto) =>
    adminFetch<PublicSettingsResponseDto>('settings', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  listAdmins: () =>
    adminFetch<
      Array<{
        id: string
        email: string
        role: 'OWNER' | 'STAFF'
        isActive: boolean
        mustSetPassword: boolean
        totpEnabled: boolean
        failedLoginAttempts: number
        lockedUntil: string | null
        lastLoginAt: string | null
        createdAt: string
      }>
    >('admins'),
  inviteStaff: (email: string) =>
    adminFetch<{
      adminId: string
      email: string
      role: string
      setupToken: string
      expiresAt: string
      emailSent: boolean
      emailError: string | null
    }>('admins/invite', { method: 'POST', body: JSON.stringify({ email, role: 'STAFF' }) }),
  resetStaff2fa: (id: string) =>
    adminFetch<{
      reset: true
      email: string
      setupToken: string
      expiresAt: string
      emailSent: boolean
      emailError: string | null
    }>(`admins/${id}/reset-2fa`, { method: 'POST' }),
  setAdminActive: (id: string, isActive: boolean) =>
    adminFetch(`admins/${id}/active`, { method: 'PATCH', body: JSON.stringify({ isActive }) }),
  removeStaffAdmin: (id: string) =>
    adminFetch<{ removed: true; id: string; email: string }>(`admins/${id}`, { method: 'DELETE' }),
  listSessions: () =>
    adminFetch<
      Array<{
        id: string
        adminId: string
        adminEmail: string
        adminRole: 'OWNER' | 'STAFF'
        expiresAt: string
        absoluteExpiresAt: string
        lastSeenAt: string
        stepUpVerifiedAt: string | null
        userAgent: string | null
        ipHash: string | null
        createdAt: string
        isCurrent: boolean
      }>
    >('sessions'),
  revokeSession: (id: string) => adminFetch(`sessions/${id}`, { method: 'DELETE' }),
  listAuditLogs: (params: URLSearchParams) =>
    adminFetch<{
      total: number
      page: number
      pageSize: number
      items: Array<{
        id: string
        adminId: string | null
        adminEmail: string | null
        adminRole: string | null
        action: string
        entity: string
        entityId: string
        before: unknown
        after: unknown
        createdAt: string
      }>
    }>(`audit-logs?${params.toString()}`),
  exportCustomersCsv: () => adminFetch<string>('customers/export'),
}
