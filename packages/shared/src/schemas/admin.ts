import { z } from 'zod'
import { ADMIN_PERMISSIONS } from '../admin-permissions'
import { UPLOAD_CONSTANTS, validateStrongAdminPassword } from '../constants'
import {
  ADMIN_ROLE,
  COUPON_TYPE,
  FULFILMENT_METHOD,
  PAYMENT_METHOD,
  STOCK_MOVEMENT_REASON,
} from '../enums'
import {
  booleanQueryParamSchema,
  dateOnlySchema,
  imageUrlSchema,
  indianPincodeSchema,
  paiseSchema,
  slugSchema,
  skuSchema,
} from './common'

export const adminPermissionSchema = z.enum([
  ADMIN_PERMISSIONS.OVERVIEW_READ,
  ADMIN_PERMISSIONS.PRODUCTS_DRAFT_WRITE,
  ADMIN_PERMISSIONS.PRODUCTS_PUBLISH,
  ADMIN_PERMISSIONS.VARIANTS_WRITE,
  ADMIN_PERMISSIONS.BATCHES_DRAFT_WRITE,
  ADMIN_PERMISSIONS.BATCHES_PUBLISH,
  ADMIN_PERMISSIONS.INVENTORY_ADJUST,
  ADMIN_PERMISSIONS.INVENTORY_REVIEW,
  ADMIN_PERMISSIONS.UPLOADS_WRITE,
  ADMIN_PERMISSIONS.ORDERS_READ,
  ADMIN_PERMISSIONS.ORDERS_FULFIL,
  ADMIN_PERMISSIONS.ORDERS_REQUEST_CANCEL,
  ADMIN_PERMISSIONS.ORDERS_CANCEL,
  ADMIN_PERMISSIONS.ORDERS_REFUND,
  ADMIN_PERMISSIONS.COUPONS_MANAGE,
  ADMIN_PERMISSIONS.PINCODES_MANAGE,
  ADMIN_PERMISSIONS.SETTINGS_MANAGE,
  ADMIN_PERMISSIONS.REPORTS_REVENUE_READ,
  ADMIN_PERMISSIONS.CUSTOMERS_EXPORT,
  ADMIN_PERMISSIONS.ADMINS_MANAGE,
  ADMIN_PERMISSIONS.AUDIT_LOGS_READ,
  ADMIN_PERMISSIONS.ALERTS_MANAGE,
  ADMIN_PERMISSIONS.REVIEWS_FLAG,
  ADMIN_PERMISSIONS.REVIEWS_MODERATE,
])

export const adminRoleSchema = z.enum([ADMIN_ROLE.OWNER, ADMIN_ROLE.STAFF])

export const adminStrongPasswordSchema = z.string().superRefine((val, ctx) => {
  const err = validateStrongAdminPassword(val)
  if (err) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err,
    })
  }
})

export const adminSetupTokenCheckSchema = z
  .object({
    token: z.string().trim().min(20).max(256),
  })
  .strict()

export const adminSetupBeginSchema = z
  .object({
    token: z.string().trim().min(20).max(256),
    password: adminStrongPasswordSchema,
  })
  .strict()

export const adminSetupCompleteSchema = z
  .object({
    token: z.string().trim().min(20).max(256),
    password: adminStrongPasswordSchema,
    totpCode: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Enter the 6-digit authenticator code'),
  })
  .strict()

export const adminLoginSchema = z
  .object({
    email: z.string().trim().email().max(160),
    password: z.string().min(1).max(200),
    totpOrBackupCode: z
      .string()
      .trim()
      .min(6)
      .max(32)
      .regex(/^[A-Za-z0-9-]+$/, 'Enter a 6-digit TOTP code or backup recovery code'),
  })
  .strict()

export const adminStepUpSchema = z
  .object({
    totpOrBackupCode: z
      .string()
      .trim()
      .min(6)
      .max(32)
      .regex(/^[A-Za-z0-9-]+$/, 'Enter a valid 6-digit authenticator or backup code'),
  })
  .strict()

export const adminInviteStaffSchema = z
  .object({
    email: z.string().trim().email().max(160),
    role: z.literal(ADMIN_ROLE.STAFF).default(ADMIN_ROLE.STAFF),
  })
  .strict()

export const adminProfileDtoSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string().email(),
    role: adminRoleSchema,
    permissions: z.array(adminPermissionSchema),
    stepUpValidUntil: z.string().nullable(),
    lastLoginAt: z.string().nullable(),
    totpEnabled: z.boolean(),
  })
  .strict()

export type AdminProfileDto = z.infer<typeof adminProfileDtoSchema>

export const adminSessionRecordSchema = z
  .object({
    id: z.string().uuid(),
    adminId: z.string().uuid(),
    adminEmail: z.string().email(),
    adminRole: adminRoleSchema,
    expiresAt: z.string(),
    absoluteExpiresAt: z.string(),
    lastSeenAt: z.string(),
    stepUpVerifiedAt: z.string().nullable(),
    userAgent: z.string().nullable(),
    ipHash: z.string().nullable(),
    createdAt: z.string(),
    isCurrent: z.boolean(),
  })
  .strict()

export const adminUserListItemSchema = z
  .object({
    id: z.string().uuid(),
    email: z.string().email(),
    role: adminRoleSchema,
    isActive: z.boolean(),
    mustSetPassword: z.boolean(),
    totpEnabled: z.boolean(),
    failedLoginAttempts: z.number().int().nonnegative(),
    lockedUntil: z.string().nullable(),
    lastLoginAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict()

// ---------------------------------------------------------------------------
// Uploads (Quarantine -> Magic byte + Sharp/PDF verify -> Promote)
// ---------------------------------------------------------------------------

export const adminUploadPresignSchema = z
  .object({
    kind: z.enum(['IMAGE', 'LAB_PDF']),
    filename: z.string().trim().min(1).max(180),
    contentType: z.string().trim().min(3).max(120),
    sizeBytes: z.number().int().positive(),
    altText: z.string().trim().max(240).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.kind === 'IMAGE') {
      if (!(UPLOAD_CONSTANTS.ALLOWED_IMAGE_MIMES as readonly string[]).includes(val.contentType)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['contentType'],
          message: 'Allowed image types are image/jpeg, image/png, and image/webp',
        })
      }
      if (val.sizeBytes > UPLOAD_CONSTANTS.DEFAULT_MAX_IMAGE_BYTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sizeBytes'],
          message: 'Image exceeds 5 MB upload limit',
        })
      }
      if (!val.altText || val.altText.trim().length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['altText'],
          message: 'Descriptive alt text (min 3 characters) is required for product images',
        })
      }
    } else {
      if (!(UPLOAD_CONSTANTS.ALLOWED_PDF_MIMES as readonly string[]).includes(val.contentType)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['contentType'],
          message: 'Lab report must be application/pdf',
        })
      }
      if (val.sizeBytes > UPLOAD_CONSTANTS.DEFAULT_MAX_PDF_BYTES) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sizeBytes'],
          message: 'PDF exceeds 10 MB upload limit',
        })
      }
    }
  })

export type AdminUploadPresignDto = z.infer<typeof adminUploadPresignSchema>

// ---------------------------------------------------------------------------
// Catalog, Variants, Images, Batches & Stock Adjustments
// ---------------------------------------------------------------------------

export const adminCreateProductSchema = z
  .object({
    slug: slugSchema,
    name: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(4000),
    bestFor: z.string().trim().min(3).max(400),
    originRegion: z.string().trim().min(2).max(160),
    hsnCode: z.string().trim().min(4).max(16).nullable().optional(),
    brand: z.string().trim().min(2).max(120).optional(),
    sortOrder: z.number().int().min(0).max(1000).default(0),
  })
  .strict()

export const adminUpdateProductSchema = adminCreateProductSchema.partial()

export const adminSaveProductImageSchema = z
  .object({
    assetId: z.string().uuid().optional(),
    url: imageUrlSchema,
    alt: z.string().trim().min(3).max(240),
    sortOrder: z.number().int().min(0).max(100).default(0),
  })
  .strict()

export const adminSaveVariantSchema = z
  .object({
    sku: skuSchema,
    sizeLabel: z.string().trim().min(1).max(40),
    pricePaise: paiseSchema.positive('Variant selling price must be > 0 paise'),
    mrpPaise: paiseSchema.positive('Variant MRP must be > 0 paise'),
    initialStock: z.number().int().nonnegative().default(0),
    lowStockThreshold: z.number().int().min(0).max(1000).default(5),
    isActive: z.boolean().default(true),
  })
  .strict()
  .refine((v) => v.mrpPaise >= v.pricePaise, {
    message: 'MRP must be greater than or equal to selling price',
    path: ['mrpPaise'],
  })

export const adminUpdateVariantSchema = z
  .object({
    sku: skuSchema.optional(),
    sizeLabel: z.string().trim().min(1).max(40).optional(),
    pricePaise: paiseSchema.positive().optional(),
    mrpPaise: paiseSchema.positive().optional(),
    lowStockThreshold: z.number().int().min(0).max(1000).optional(),
    isActive: z.boolean().optional(),
  })
  .strict()

export const adminCreateBatchSchema = z
  .object({
    productId: z.string().uuid(),
    variantId: z.string().uuid().nullable().optional(),
    batchNo: z.string().trim().min(2).max(64),
    pressedOn: dateOnlySchema,
    bestBefore: dateOnlySchema,
    labTestedOn: dateOnlySchema.nullable().optional(),
    labReportAssetId: z.string().uuid().nullable().optional(),
    labReportUrl: imageUrlSchema.nullable().optional(),
    labReportKey: z.string().trim().min(1).max(500).nullable().optional(),
    labReportChecksum: z.string().trim().min(16).max(128).nullable().optional(),
    draftNote: z.string().trim().max(500).nullable().optional(),
  })
  .strict()

export const adminUpdateBatchSchema = adminCreateBatchSchema.omit({ productId: true }).partial()

export const adminStockAdjustmentSchema = z
  .object({
    delta: z
      .number()
      .int()
      .refine((v) => v !== 0, 'Adjustment delta cannot be 0'),
    reason: z.enum([
      STOCK_MOVEMENT_REASON.RESTOCK,
      STOCK_MOVEMENT_REASON.ADJUSTMENT,
      STOCK_MOVEMENT_REASON.WRITEOFF,
      STOCK_MOVEMENT_REASON.RETURN_RESTOCK,
      STOCK_MOVEMENT_REASON.RETURN_WRITEOFF,
    ]),
    note: z.string().trim().min(3, 'Enter a concise reason note (min 3 characters)').max(300),
  })
  .strict()

// ---------------------------------------------------------------------------
// Orders, Coupons, Pincodes, Pickup Stores & Audit Logs
// ---------------------------------------------------------------------------

export const adminOrdersQuerySchema = z
  .object({
    status: z.string().trim().max(40).optional(),
    fulfilmentMethod: z
      .enum([FULFILMENT_METHOD.DELIVERY, FULFILMENT_METHOD.STORE_PICKUP])
      .optional(),
    needsAttention: booleanQueryParamSchema.optional(),
    cancellationRequested: booleanQueryParamSchema.optional(),
    search: z.string().trim().max(80).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()

const adminCouponBaseSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(3)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/),
    type: z.enum([COUPON_TYPE.PERCENT, COUPON_TYPE.FLAT]),
    value: z.number().int().positive(),
    minOrderPaise: paiseSchema.default(0),
    maxDiscountPaise: paiseSchema.positive().nullable().optional(),
    expiresAt: z.string().datetime().nullable().optional(),
    usageLimit: z.number().int().positive().nullable().optional(),
    isActive: z.boolean().default(true),
  })
  .strict()

export const adminSaveCouponSchema = adminCouponBaseSchema.refine(
  (v) => (v.type === COUPON_TYPE.PERCENT ? v.value <= 80 : true),
  {
    message: 'Percentage discount cannot exceed 80%',
    path: ['value'],
  },
)

export const adminUpdateCouponSchema = adminCouponBaseSchema.partial()

export const adminSavePincodeSchema = z
  .object({
    pincode: indianPincodeSchema,
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    deliveryDays: z.number().int().min(1).max(30),
    codAllowed: z.boolean().default(true),
    shippingPaise: paiseSchema,
    isActive: z.boolean().default(true),
  })
  .strict()

export const adminSavePickupLocationSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    address: z.string().trim().min(8).max(400),
    hours: z.string().trim().min(4).max(200),
    prepTimeMinutes: z.number().int().min(5).max(1440).default(30),
    isActive: z.boolean().default(false),
  })
  .strict()

export const adminAuditLogsQuerySchema = z
  .object({
    entity: z.string().trim().max(60).optional(),
    action: z.string().trim().max(80).optional(),
    adminId: z.string().uuid().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict()

export const adminOrderListItemSchema = z
  .object({
    id: z.string().uuid(),
    orderNumber: z.string(),
    orderStatus: z.string(),
    paymentMethod: z.enum([PAYMENT_METHOD.ONLINE, PAYMENT_METHOD.COD]),
    paymentStatus: z.string(),
    fulfilmentMethod: z.enum([FULFILMENT_METHOD.DELIVERY, FULFILMENT_METHOD.STORE_PICKUP]),
    needsAttention: z.boolean(),
    cancellationRequested: z.boolean(),
    customerName: z.string(),
    maskedPhone: z.string(),
    itemCount: z.number().int().positive(),
    totalPaise: paiseSchema.nullable(),
    createdAt: z.string(),
  })
  .strict()

export const adminStaffCancelRequestSchema = z
  .object({
    reason: z.string().trim().min(5).max(300),
  })
  .strict()
