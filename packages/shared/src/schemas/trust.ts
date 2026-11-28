import { z } from 'zod'
import { REVIEW_CONSTANTS } from '../constants'
import {
  BATCH_STATUS,
  DPDP_REVIEW_ACTION,
  REVIEW_HIDE_REASON,
  REVIEW_HOLD_REASON,
  REVIEW_STATUS,
} from '../enums'
import { dateOnlySchema, imageUrlSchema, slugSchema } from './common'

export const batchStatusSchema = z.enum([
  BATCH_STATUS.ACTIVE,
  BATCH_STATUS.SUPERSEDED,
  BATCH_STATUS.RECALLED,
])

export const reviewStatusSchema = z.enum([
  REVIEW_STATUS.PUBLISHED,
  REVIEW_STATUS.HELD,
  REVIEW_STATUS.HIDDEN,
])

export const reviewHideReasonSchema = z.enum([
  REVIEW_HIDE_REASON.ABUSE,
  REVIEW_HIDE_REASON.SPAM,
  REVIEW_HIDE_REASON.PERSONAL_DATA,
  REVIEW_HIDE_REASON.OFF_TOPIC,
])

export const reviewHoldReasonSchema = z.enum([
  REVIEW_HOLD_REASON.LINK_DETECTED,
  REVIEW_HOLD_REASON.CONTACT_DETAILS,
  REVIEW_HOLD_REASON.PROFANITY,
])

export const dpdpReviewActionSchema = z.enum([
  DPDP_REVIEW_ACTION.DELETE,
  DPDP_REVIEW_ACTION.ANONYMISE,
])

export const batchLookupQuerySchema = z
  .object({
    batchNo: z
      .string()
      .trim()
      .min(2, 'Enter a batch number')
      .max(64)
      .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,62}[A-Za-z0-9]$/, 'Enter a valid batch number format'),
  })
  .strict()

export type BatchLookupQueryDto = z.infer<typeof batchLookupQuerySchema>

export const publicBatchLookupResponseSchema = z
  .object({
    found: z.literal(true),
    batchNo: z.string(),
    status: batchStatusSchema,
    isCurrent: z.boolean(),
    pastBestBefore: z.boolean(),
    recallNotice: z.string().nullable(),
    pressedOn: dateOnlySchema,
    bestBefore: dateOnlySchema,
    pressedOnDisplay: z.string(),
    bestBeforeDisplay: z.string(),
    labReportUrl: imageUrlSchema.nullable(),
    labTestedOn: dateOnlySchema.nullable(),
    labTestedOnDisplay: z.string().nullable(),
    labReportChecksum: z.string().nullable(),
    variantSizeLabel: z.string().nullable(),
    currentBatchNo: z.string().nullable(),
    product: z.object({
      id: z.string().uuid(),
      slug: slugSchema,
      name: z.string(),
      originRegion: z.string(),
    }),
  })
  .strict()

export type PublicBatchLookupResponseDto = z.infer<typeof publicBatchLookupResponseSchema>

export const productReviewSummarySchema = z
  .object({
    averageRating: z.number().min(0).max(5),
    reviewCount: z.number().int().nonnegative(),
    ratingCounts: z.object({
      1: z.number().int().nonnegative(),
      2: z.number().int().nonnegative(),
      3: z.number().int().nonnegative(),
      4: z.number().int().nonnegative(),
      5: z.number().int().nonnegative(),
    }),
  })
  .strict()

export type ProductReviewSummaryDto = z.infer<typeof productReviewSummarySchema>

export const publicReviewItemSchema = z
  .object({
    id: z.string().uuid(),
    rating: z.number().int().min(1).max(5),
    body: z.string(),
    authorDisplay: z.string(),
    verifiedCity: z.string().nullable(),
    sizeLabel: z.string(),
    isIncentivised: z.boolean(),
    editedAt: z.string().nullable(),
    ownerReply: z.string().nullable(),
    ownerReplyAt: z.string().nullable(),
    ownerReplyEditedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .strict()

export type PublicReviewItemDto = z.infer<typeof publicReviewItemSchema>

export const publicProductReviewsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(24).default(10),
  })
  .strict()

export const publicProductReviewsResponseSchema = z
  .object({
    summary: productReviewSummarySchema,
    items: z.array(publicReviewItemSchema),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    total: z.number().int().nonnegative(),
    policySummary: z.string(),
  })
  .strict()

export type PublicProductReviewsResponseDto = z.infer<typeof publicProductReviewsResponseSchema>

export const createVerifiedReviewSchema = z
  .object({
    orderNumber: z.string().trim().min(4).max(64),
    productId: z.string().uuid(),
    rating: z.number().int().min(REVIEW_CONSTANTS.MIN_RATING).max(REVIEW_CONSTANTS.MAX_RATING),
    body: z
      .string()
      .trim()
      .min(
        REVIEW_CONSTANTS.MIN_BODY_LENGTH,
        `Please share at least ${REVIEW_CONSTANTS.MIN_BODY_LENGTH} characters about your experience`,
      )
      .max(
        REVIEW_CONSTANTS.MAX_BODY_LENGTH,
        `Review must be ${REVIEW_CONSTANTS.MAX_BODY_LENGTH} characters or less`,
      ),
    authorDisplay: z
      .string()
      .trim()
      .min(REVIEW_CONSTANTS.MIN_AUTHOR_LENGTH)
      .max(REVIEW_CONSTANTS.MAX_AUTHOR_LENGTH)
      .optional(),
    showCity: z.boolean().default(false),
  })
  .strict()

export type CreateVerifiedReviewDto = z.infer<typeof createVerifiedReviewSchema>

export const updateVerifiedReviewSchema = z
  .object({
    rating: z
      .number()
      .int()
      .min(REVIEW_CONSTANTS.MIN_RATING)
      .max(REVIEW_CONSTANTS.MAX_RATING)
      .optional(),
    body: z
      .string()
      .trim()
      .min(REVIEW_CONSTANTS.MIN_BODY_LENGTH)
      .max(REVIEW_CONSTANTS.MAX_BODY_LENGTH)
      .optional(),
    authorDisplay: z
      .string()
      .trim()
      .min(REVIEW_CONSTANTS.MIN_AUTHOR_LENGTH)
      .max(REVIEW_CONSTANTS.MAX_AUTHOR_LENGTH)
      .optional(),
    showCity: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Provide at least one field to update')

export type UpdateVerifiedReviewDto = z.infer<typeof updateVerifiedReviewSchema>

export const adminReviewFlagSchema = z
  .object({
    reason: z.string().trim().min(5, 'Enter a concise flag reason').max(300),
  })
  .strict()

export const adminReviewHideSchema = z
  .object({
    reasonCode: reviewHideReasonSchema,
    note: z.string().trim().min(5, 'Enter a short moderation audit note').max(300),
  })
  .strict()

export const adminReviewReplySchema = z
  .object({
    reply: z.string().trim().min(2).max(REVIEW_CONSTANTS.MAX_REPLY_LENGTH),
  })
  .strict()

export const adminBatchRecallSchema = z
  .object({
    reason: z.string().trim().min(5, 'Enter the recall reason for public lookup notice').max(400),
  })
  .strict()

export const adminReviewsQuerySchema = z
  .object({
    status: reviewStatusSchema.optional(),
    flaggedOnly: z.coerce.boolean().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
