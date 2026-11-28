import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { type Prisma, ReviewHideReason, ReviewStatus } from '@prisma/client'
import {
  ALERT_SEVERITY,
  BATCH_STATUS,
  type BatchLookupQueryDto,
  type CreateVerifiedReviewDto,
  detectReviewAutoHoldReasons,
  formatDateIndia,
  formatDefaultReviewerName,
  isProductionRuntime,
  isTrustedLabReportUrl,
  publicBatchLookupResponseSchema,
  type PublicBatchLookupResponseDto,
  publicProductReviewsResponseSchema,
  type PublicProductReviewsResponseDto,
  REVIEW_CONSTANTS,
  REVIEW_STATUS,
  type UpdateVerifiedReviewDto,
} from '@pressedoils/shared'
import { env } from '../env'
import { PrismaService } from '../prisma/prisma.service'
import { ProductCacheService } from '../products/products.cache'
import { OpsAlertService } from '../queue/ops-alert.service'
import { ResilientThrottlerStorage } from '../redis/resilient-throttler.storage'

const REVIEW_POLICY_SUMMARY =
  'Only customers with a verified delivered or picked-up order can submit a review. Genuine reviews publish immediately unless automatically held for links, contact details, or profanity. Negative ratings are never hidden; moderation hides only abuse, spam, personal data, or off-topic posts.'

@Injectable()
export class TrustService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly productCacheService: ProductCacheService,
    private readonly opsAlertService: OpsAlertService,
    private readonly throttlerStorage: ResilientThrottlerStorage,
  ) {}

  private isProdRuntime(): boolean {
    return isProductionRuntime({
      APP_ENV: env.APP_ENV,
      IS_PRODUCTION_DB: env.IS_PRODUCTION_DB,
    })
  }

  private getAllowedCdnDomains(): string[] {
    const hosts = [...env.CDN_ALLOWED_HOSTS]
    if (env.ASSET_CDN_ORIGIN) {
      try {
        hosts.push(new URL(env.ASSET_CDN_ORIGIN).hostname.toLowerCase())
      } catch {
        // ignore invalid URL
      }
    }
    if (!this.isProdRuntime()) {
      hosts.push('localhost')
    }
    return Array.from(new Set(hosts))
  }

  private sanitizePublicLabUrl(rawUrl: string | null): string | null {
    if (!rawUrl) return null
    if (!this.isProdRuntime()) {
      if (rawUrl.startsWith(`http://localhost:${env.PORT}/api/assets/public/`)) {
        return rawUrl
      }
    }
    return isTrustedLabReportUrl(rawUrl, this.getAllowedCdnDomains()) ? rawUrl : null
  }

  async lookupBatchPublic(
    query: BatchLookupQueryDto,
    ip: string,
  ): Promise<PublicBatchLookupResponseDto> {
    const rate = await this.throttlerStorage.increment(
      `batch-lookup:ip:${ip}`,
      60_000,
      45,
      60_000,
      'batch-lookup-1m',
    )
    if (rate.totalHits > 45 || rate.isBlocked) {
      throw new HttpException(
        'Too many batch lookup requests. Please wait a minute and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const batchNo = query.batchNo.trim()
    const batch = await this.prisma.batch.findFirst({
      where: {
        batch_no: { equals: batchNo, mode: 'insensitive' },
        is_active: true,
        product: { is_active: true },
      },
      include: {
        product: {
          select: {
            id: true,
            slug: true,
            name: true,
            origin_region: true,
            batches: {
              where: { is_active: true, is_current: true },
              take: 1,
              select: { batch_no: true },
            },
          },
        },
        variant: {
          select: { size_label: true },
        },
      },
    })

    if (!batch) {
      throw new NotFoundException("We couldn't find that batch")
    }

    const todayUtc = new Date()
    todayUtc.setUTCHours(0, 0, 0, 0)
    const pastBestBefore = batch.best_before.getTime() < todayUtc.getTime()
    const effectiveStatus =
      batch.status === BATCH_STATUS.RECALLED
        ? BATCH_STATUS.RECALLED
        : batch.is_current
          ? BATCH_STATUS.ACTIVE
          : BATCH_STATUS.SUPERSEDED

    if (effectiveStatus === BATCH_STATUS.RECALLED) {
      await this.opsAlertService.alertCritical({
        alertKey: `batch-recalled-lookup-${batch.id}`,
        severity: ALERT_SEVERITY.WARNING,
        message: `A customer looked up RECALLED batch "${batch.batch_no}" (${batch.product.name}).`,
        details: { batchId: batch.id, batchNo: batch.batch_no, productId: batch.product_id },
      })
    }

    const labReportUrl = this.sanitizePublicLabUrl(batch.lab_report_url)
    const currentBatchNo = batch.product.batches[0]?.batch_no ?? null

    return publicBatchLookupResponseSchema.parse({
      found: true,
      batchNo: batch.batch_no,
      status: effectiveStatus,
      isCurrent: batch.is_current && effectiveStatus === BATCH_STATUS.ACTIVE,
      pastBestBefore,
      recallNotice:
        effectiveStatus === BATCH_STATUS.RECALLED
          ? (batch.recall_reason ??
            'This batch has been recalled as a precaution. Please do not consume it and contact customer support.')
          : null,
      pressedOn: batch.pressed_on.toISOString().slice(0, 10),
      bestBefore: batch.best_before.toISOString().slice(0, 10),
      pressedOnDisplay: formatDateIndia(batch.pressed_on),
      bestBeforeDisplay: formatDateIndia(batch.best_before),
      labReportUrl,
      labTestedOn:
        labReportUrl && batch.lab_tested_on ? batch.lab_tested_on.toISOString().slice(0, 10) : null,
      labTestedOnDisplay:
        labReportUrl && batch.lab_tested_on ? formatDateIndia(batch.lab_tested_on) : null,
      labReportChecksum: labReportUrl ? batch.lab_report_checksum : null,
      variantSizeLabel: batch.variant?.size_label ?? null,
      currentBatchNo:
        effectiveStatus === BATCH_STATUS.SUPERSEDED && currentBatchNo !== batch.batch_no
          ? currentBatchNo
          : null,
      product: {
        id: batch.product.id,
        slug: batch.product.slug,
        name: batch.product.name,
        originRegion: batch.product.origin_region,
      },
    })
  }

  async recomputeProductRatingAggregate(
    db: Prisma.TransactionClient | PrismaService,
    productId: string,
  ) {
    const published = await db.review.findMany({
      where: { product_id: productId, status: ReviewStatus.PUBLISHED },
      select: { rating: true },
    })

    const count = published.length
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    let sum = 0
    for (const r of published) {
      sum += r.rating
      if (r.rating >= 1 && r.rating <= 5) {
        counts[r.rating as 1 | 2 | 3 | 4 | 5] += 1
      }
    }
    const averageRatingBps = count > 0 ? Math.round((sum / count) * 100) : 0

    await db.productRatingAggregate.upsert({
      where: { product_id: productId },
      create: {
        product_id: productId,
        review_count: count,
        rating_sum: sum,
        average_rating_bps: averageRatingBps,
        rating_1_count: counts[1],
        rating_2_count: counts[2],
        rating_3_count: counts[3],
        rating_4_count: counts[4],
        rating_5_count: counts[5],
      },
      update: {
        review_count: count,
        rating_sum: sum,
        average_rating_bps: averageRatingBps,
        rating_1_count: counts[1],
        rating_2_count: counts[2],
        rating_3_count: counts[3],
        rating_4_count: counts[4],
        rating_5_count: counts[5],
      },
    })

    return {
      reviewCount: count,
      averageRating: count > 0 ? Number((averageRatingBps / 100).toFixed(2)) : 0,
      ratingCounts: counts,
    }
  }

  async getPublicProductReviews(
    slug: string,
    page = 1,
    pageSize = 10,
  ): Promise<PublicProductReviewsResponseDto> {
    const product = await this.prisma.product.findFirst({
      where: { slug, is_active: true },
      include: { rating_aggregate: true },
    })
    if (!product) {
      throw new NotFoundException(`Product "${slug}" not found`)
    }

    const skip = (page - 1) * pageSize
    const [total, rows] = await Promise.all([
      this.prisma.review.count({
        where: { product_id: product.id, status: ReviewStatus.PUBLISHED },
      }),
      this.prisma.review.findMany({
        where: { product_id: product.id, status: ReviewStatus.PUBLISHED },
        orderBy: { created_at: 'desc' },
        skip,
        take: pageSize,
      }),
    ])

    const agg = product.rating_aggregate
    return publicProductReviewsResponseSchema.parse({
      summary: {
        averageRating:
          agg && agg.review_count > 0 ? Number((agg.average_rating_bps / 100).toFixed(2)) : 0,
        reviewCount: agg?.review_count ?? 0,
        ratingCounts: {
          1: agg?.rating_1_count ?? 0,
          2: agg?.rating_2_count ?? 0,
          3: agg?.rating_3_count ?? 0,
          4: agg?.rating_4_count ?? 0,
          5: agg?.rating_5_count ?? 0,
        },
      },
      items: rows.map((r) => ({
        id: r.id,
        rating: r.rating,
        body: r.body,
        authorDisplay: r.author_display,
        verifiedCity: r.verified_city,
        sizeLabel: r.size_label,
        isIncentivised: r.is_incentivised,
        editedAt: r.edited_at ? r.edited_at.toISOString() : null,
        ownerReply: r.owner_reply,
        ownerReplyAt: r.owner_reply_at ? r.owner_reply_at.toISOString() : null,
        ownerReplyEditedAt: r.owner_reply_edited_at ? r.owner_reply_edited_at.toISOString() : null,
        createdAt: r.created_at.toISOString(),
      })),
      page,
      pageSize,
      total,
      policySummary: REVIEW_POLICY_SUMMARY,
    })
  }

  private async getOrderFulfilledTimestamp(order: {
    id: string
    order_status: string
    picked_up_at: Date | null
    updated_at: Date
    created_at: Date
  }): Promise<Date> {
    if (order.order_status === 'PICKED_UP' && order.picked_up_at) {
      return order.picked_up_at
    }
    const deliveryEvent = await this.prisma.orderEvent.findFirst({
      where: {
        order_id: order.id,
        status: { in: ['DELIVERED', 'PICKED_UP'] },
      },
      orderBy: { created_at: 'desc' },
      select: { created_at: true },
    })
    return deliveryEvent?.created_at ?? order.updated_at ?? order.created_at
  }

  async getCustomerOrderReviews(customerId: string, orderNumber: string) {
    const order = await this.prisma.order.findFirst({
      where: { order_number: orderNumber, customer_id: customerId },
      include: {
        items: {
          include: {
            variant: {
              select: {
                product_id: true,
                size_label: true,
                product: { select: { id: true, name: true, slug: true } },
              },
            },
          },
        },
      },
    })
    if (!order) {
      throw new NotFoundException('Order not found')
    }

    const customer = await this.prisma.customer.findUnique({
      where: { id: customerId },
      select: { name: true },
    })

    const isFulfilled = order.order_status === 'DELIVERED' || order.order_status === 'PICKED_UP'
    const fulfilledAt = await this.getOrderFulfilledTimestamp(order)
    const withinWindow =
      isFulfilled &&
      Date.now() - fulfilledAt.getTime() <=
        REVIEW_CONSTANTS.ELIGIBLE_DAYS_AFTER_DELIVERY * 86_400_000

    const productIds = Array.from(new Set(order.items.map((i) => i.variant.product_id)))
    const existingReviews = await this.prisma.review.findMany({
      where: { customer_id: customerId, product_id: { in: productIds } },
    })
    const byProduct = new Map(existingReviews.map((r) => [r.product_id, r]))

    const snap = (order.address_snapshot ?? {}) as Record<string, unknown>
    const orderCity = typeof snap.city === 'string' && snap.city.trim() ? snap.city.trim() : null

    const seenProducts = new Set<string>()
    const items = []
    for (const item of order.items) {
      if (seenProducts.has(item.variant.product_id)) continue
      seenProducts.add(item.variant.product_id)
      const existing = byProduct.get(item.variant.product_id) ?? null
      const canEdit = existing
        ? Date.now() - existing.created_at.getTime() <=
          REVIEW_CONSTANTS.EDIT_WINDOW_DAYS * 86_400_000
        : false

      items.push({
        productId: item.variant.product.id,
        productName: item.variant.product.name,
        productSlug: item.variant.product.slug,
        sizeLabel: item.size_snapshot,
        eligibleToCreate: !existing && withinWindow,
        reasonIfIneligible: existing
          ? null
          : !isFulfilled
            ? 'Reviews unlock after your order is delivered or picked up.'
            : !withinWindow
              ? `Reviews must be submitted within ${REVIEW_CONSTANTS.ELIGIBLE_DAYS_AFTER_DELIVERY} days of delivery.`
              : null,
        existingReview: existing
          ? {
              id: existing.id,
              rating: existing.rating,
              body: existing.body,
              authorDisplay: existing.author_display,
              verifiedCity: existing.verified_city,
              status: existing.status,
              holdReasons: existing.hold_reasons,
              editedAt: existing.edited_at ? existing.edited_at.toISOString() : null,
              canEdit,
              createdAt: existing.created_at.toISOString(),
            }
          : null,
      })
    }

    return {
      orderNumber: order.order_number,
      defaultAuthorDisplay: formatDefaultReviewerName(customer?.name ?? 'Verified Customer'),
      orderCity,
      items,
    }
  }

  async createVerifiedReview(customerId: string, dto: CreateVerifiedReviewDto, ip: string) {
    const custRate = await this.throttlerStorage.increment(
      `review-create:cust:${customerId}`,
      3_600_000,
      5,
      3_600_000,
      'review-submit-cust-1h',
    )
    const ipRate = await this.throttlerStorage.increment(
      `review-create:ip:${ip}`,
      3_600_000,
      15,
      3_600_000,
      'review-submit-ip-1h',
    )
    if (custRate.totalHits > 5 || custRate.isBlocked || ipRate.totalHits > 15 || ipRate.isBlocked) {
      throw new HttpException(
        'Too many review submissions. Please wait before submitting again.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const [customer, order] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: customerId } }),
      this.prisma.order.findFirst({
        where: { order_number: dto.orderNumber, customer_id: customerId },
        include: {
          items: {
            include: {
              variant: { select: { product_id: true, product: { select: { slug: true } } } },
            },
          },
        },
      }),
    ])

    if (!customer || customer.deleted_at) {
      throw new ForbiddenException('Active customer account required to review')
    }
    if (!order) {
      throw new ForbiddenException('Only verified buyers of this order can submit a review')
    }
    if (order.order_status !== 'DELIVERED' && order.order_status !== 'PICKED_UP') {
      throw new ForbiddenException('Reviews are unlocked once your order is delivered or picked up')
    }

    const matchingItem = order.items.find((i) => i.variant.product_id === dto.productId)
    if (!matchingItem) {
      throw new ForbiddenException('Selected product does not belong to this verified order')
    }

    const fulfilledAt = await this.getOrderFulfilledTimestamp(order)
    if (
      Date.now() - fulfilledAt.getTime() >
      REVIEW_CONSTANTS.ELIGIBLE_DAYS_AFTER_DELIVERY * 86_400_000
    ) {
      throw new ForbiddenException(
        `Reviews can be submitted within ${REVIEW_CONSTANTS.ELIGIBLE_DAYS_AFTER_DELIVERY} days of delivery`,
      )
    }

    const existing = await this.prisma.review.findUnique({
      where: {
        customer_id_product_id: {
          customer_id: customerId,
          product_id: dto.productId,
        },
      },
    })
    if (existing) {
      throw new ConflictException('You have already submitted a review for this product')
    }

    const authorDisplay = (dto.authorDisplay ?? formatDefaultReviewerName(customer.name)).trim()
    const snap = (order.address_snapshot ?? {}) as Record<string, unknown>
    const verifiedCity =
      dto.showCity && typeof snap.city === 'string' && snap.city.trim()
        ? snap.city.trim().slice(0, 80)
        : null

    const holdReasons = detectReviewAutoHoldReasons(dto.body, authorDisplay)
    const status = holdReasons.length > 0 ? ReviewStatus.HELD : ReviewStatus.PUBLISHED

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.review.create({
        data: {
          product_id: dto.productId,
          customer_id: customerId,
          order_id: order.id,
          order_item_id: matchingItem.id,
          rating: dto.rating,
          body: dto.body.trim(),
          author_display: authorDisplay,
          verified_city: verifiedCity,
          size_label: matchingItem.size_snapshot,
          status,
          hold_reasons: holdReasons,
        },
      })
      await this.recomputeProductRatingAggregate(tx, dto.productId)
      return row
    })

    if (status === ReviewStatus.HELD) {
      await this.opsAlertService.alertCritical({
        alertKey: `review-auto-held-${created.id}`,
        severity: ALERT_SEVERITY.WARNING,
        message: `Verified buyer review auto-held for moderation (${holdReasons.join(', ')}).`,
        details: { reviewId: created.id, productId: dto.productId, holdReasons },
      })
    } else {
      await this.productCacheService.invalidateProductCache(matchingItem.variant.product.slug)
    }

    return {
      id: created.id,
      status: created.status,
      holdReasons: created.hold_reasons,
      rating: created.rating,
      body: created.body,
      authorDisplay: created.author_display,
      verifiedCity: created.verified_city,
      createdAt: created.created_at.toISOString(),
    }
  }

  async updateVerifiedReview(
    customerId: string,
    reviewId: string,
    dto: UpdateVerifiedReviewDto,
    ip: string,
  ) {
    const rate = await this.throttlerStorage.increment(
      `review-edit:ip:${ip}`,
      3_600_000,
      20,
      3_600_000,
      'review-edit-ip-1h',
    )
    if (rate.totalHits > 20 || rate.isBlocked) {
      throw new HttpException('Too many review edit requests', HttpStatus.TOO_MANY_REQUESTS)
    }

    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: {
        order: { select: { address_snapshot: true } },
        product: { select: { slug: true } },
      },
    })
    if (!review || review.customer_id !== customerId) {
      throw new NotFoundException('Review not found')
    }
    if (review.status === ReviewStatus.HIDDEN) {
      throw new ForbiddenException('Hidden reviews cannot be edited')
    }
    if (Date.now() - review.created_at.getTime() > REVIEW_CONSTANTS.EDIT_WINDOW_DAYS * 86_400_000) {
      throw new ForbiddenException(
        `Reviews can only be edited within ${REVIEW_CONSTANTS.EDIT_WINDOW_DAYS} days of submission`,
      )
    }

    const nextBody = (dto.body ?? review.body).trim()
    const nextAuthor = (dto.authorDisplay ?? review.author_display).trim()
    const snap = (review.order.address_snapshot ?? {}) as Record<string, unknown>
    const orderCity =
      typeof snap.city === 'string' && snap.city.trim() ? snap.city.trim().slice(0, 80) : null
    const nextCity =
      dto.showCity === undefined ? review.verified_city : dto.showCity ? orderCity : null

    const holdReasons = detectReviewAutoHoldReasons(nextBody, nextAuthor)
    const nextStatus = holdReasons.length > 0 ? ReviewStatus.HELD : ReviewStatus.PUBLISHED
    const now = new Date()

    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.review.update({
        where: { id: review.id },
        data: {
          rating: dto.rating ?? review.rating,
          body: nextBody,
          author_display: nextAuthor,
          verified_city: nextCity,
          status: nextStatus,
          hold_reasons: holdReasons,
          edited_at: now,
        },
      })
      await this.recomputeProductRatingAggregate(tx, review.product_id)
      return row
    })

    if (nextStatus === ReviewStatus.HELD) {
      await this.opsAlertService.alertCritical({
        alertKey: `review-auto-held-${updated.id}`,
        severity: ALERT_SEVERITY.WARNING,
        message: `Edited review placed on hold (${holdReasons.join(', ')}).`,
        details: { reviewId: updated.id, holdReasons },
      })
    }
    await this.productCacheService.invalidateProductCache(review.product.slug)

    return {
      id: updated.id,
      status: updated.status,
      holdReasons: updated.hold_reasons,
      rating: updated.rating,
      body: updated.body,
      authorDisplay: updated.author_display,
      verifiedCity: updated.verified_city,
      editedAt: updated.edited_at?.toISOString() ?? null,
    }
  }

  // -------------------------------------------------------------------------
  // Admin Review Moderation & Batch Recall
  // -------------------------------------------------------------------------

  async listAdminReviews(query: {
    status?: 'PUBLISHED' | 'HELD' | 'HIDDEN'
    flaggedOnly?: boolean
    page: number
    pageSize: number
  }) {
    const where: Prisma.ReviewWhereInput = {}
    if (query.status) {
      where.status = query.status as ReviewStatus
    }
    if (query.flaggedOnly) {
      where.flagged_at = { not: null }
    }

    const skip = (query.page - 1) * query.pageSize
    const [total, rows] = await Promise.all([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        orderBy: [{ created_at: 'desc' }],
        skip,
        take: query.pageSize,
        include: {
          product: { select: { id: true, name: true, slug: true } },
          order: { select: { order_number: true } },
          flagged_by_admin: { select: { email: true } },
          hidden_by_admin: { select: { email: true } },
        },
      }),
    ])

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((r) => ({
        id: r.id,
        productId: r.product.id,
        productName: r.product.name,
        productSlug: r.product.slug,
        orderNumber: r.order.order_number,
        rating: r.rating,
        body: r.body,
        authorDisplay: r.author_display,
        verifiedCity: r.verified_city,
        sizeLabel: r.size_label,
        status: r.status,
        holdReasons: r.hold_reasons,
        hideReasonCode: r.hide_reason_code,
        hideNote: r.hide_note,
        hiddenAt: r.hidden_at ? r.hidden_at.toISOString() : null,
        hiddenByEmail: r.hidden_by_admin?.email ?? null,
        flaggedAt: r.flagged_at ? r.flagged_at.toISOString() : null,
        flagReason: r.flag_reason,
        flaggedByEmail: r.flagged_by_admin?.email ?? null,
        isIncentivised: r.is_incentivised,
        editedAt: r.edited_at ? r.edited_at.toISOString() : null,
        ownerReply: r.owner_reply,
        ownerReplyAt: r.owner_reply_at ? r.owner_reply_at.toISOString() : null,
        ownerReplyEditedAt: r.owner_reply_edited_at ? r.owner_reply_edited_at.toISOString() : null,
        createdAt: r.created_at.toISOString(),
      })),
    }
  }

  async flagReview(adminId: string, reviewId: string, reason: string) {
    const review = await this.prisma.review.findUnique({ where: { id: reviewId } })
    if (!review) throw new NotFoundException('Review not found')

    const now = new Date()
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: reviewId },
        data: {
          flagged_at: now,
          flag_reason: reason.trim(),
          flagged_by_admin_id: adminId,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: adminId,
          action: 'FLAG_REVIEW',
          entity: 'Review',
          entity_id: reviewId,
          after: { reason: reason.trim() },
        },
      })
    })

    await this.opsAlertService.alertCritical({
      alertKey: `review-flagged-${reviewId}`,
      severity: ALERT_SEVERITY.WARNING,
      message: `Staff flagged review ${reviewId} for Owner review: ${reason.trim()}`,
      details: { reviewId, reason: reason.trim() },
    })

    return { flagged: true, flaggedAt: now.toISOString() }
  }

  async approveReview(ownerAdminId: string, reviewId: string) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: { product: { select: { slug: true } } },
    })
    if (!review) throw new NotFoundException('Review not found')

    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: reviewId },
        data: {
          status: ReviewStatus.PUBLISHED,
          hold_reasons: [],
          hide_reason_code: null,
          hide_note: null,
          hidden_at: null,
          hidden_by_admin_id: null,
          flagged_at: null,
          flag_reason: null,
        },
      })
      await this.recomputeProductRatingAggregate(tx, review.product_id)
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'APPROVE_REVIEW',
          entity: 'Review',
          entity_id: reviewId,
          before: { status: review.status, hideReasonCode: review.hide_reason_code },
          after: { status: REVIEW_STATUS.PUBLISHED },
        },
      })
    })

    await this.productCacheService.invalidateProductCache(review.product.slug)
    return { status: REVIEW_STATUS.PUBLISHED }
  }

  async hideReview(
    ownerAdminId: string,
    reviewId: string,
    reasonCode: 'ABUSE' | 'SPAM' | 'PERSONAL_DATA' | 'OFF_TOPIC',
    note: string,
  ) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: { product: { select: { slug: true } } },
    })
    if (!review) throw new NotFoundException('Review not found')

    const now = new Date()
    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: reviewId },
        data: {
          status: ReviewStatus.HIDDEN,
          hide_reason_code: reasonCode as ReviewHideReason,
          hide_note: note.trim(),
          hidden_at: now,
          hidden_by_admin_id: ownerAdminId,
          flagged_at: null,
        },
      })
      await this.recomputeProductRatingAggregate(tx, review.product_id)
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'HIDE_REVIEW',
          entity: 'Review',
          entity_id: reviewId,
          before: { status: review.status },
          after: { status: REVIEW_STATUS.HIDDEN, reasonCode, note: note.trim() },
        },
      })
    })

    await this.productCacheService.invalidateProductCache(review.product.slug)
    return { status: REVIEW_STATUS.HIDDEN, reasonCode }
  }

  async replyToReview(ownerAdminId: string, reviewId: string, replyText: string) {
    const review = await this.prisma.review.findUnique({
      where: { id: reviewId },
      include: { product: { select: { slug: true } } },
    })
    if (!review) throw new NotFoundException('Review not found')
    if (review.status !== ReviewStatus.PUBLISHED) {
      throw new BadRequestException('Publish/restore review before posting a public brand reply')
    }

    const cleanReply = replyText.trim()
    // Ensure owner replies never accidentally mention customer contact details
    const contactMatches = detectReviewAutoHoldReasons(cleanReply).filter(
      (r) => r === 'CONTACT_DETAILS',
    )
    if (contactMatches.length > 0) {
      throw new BadRequestException(
        'Public replies cannot contain personal phone numbers or email addresses.',
      )
    }

    const now = new Date()
    const priorHistory = Array.isArray(review.owner_reply_history)
      ? (review.owner_reply_history as Array<Record<string, unknown>>)
      : []
    const nextHistory = review.owner_reply
      ? [
          ...priorHistory,
          {
            reply: review.owner_reply,
            repliedAt: review.owner_reply_at?.toISOString() ?? null,
            editedOutAt: now.toISOString(),
            adminId: review.owner_reply_by_admin_id,
          },
        ]
      : priorHistory

    await this.prisma.$transaction(async (tx) => {
      await tx.review.update({
        where: { id: reviewId },
        data: {
          owner_reply: cleanReply,
          owner_reply_at: review.owner_reply_at ?? now,
          owner_reply_edited_at: review.owner_reply ? now : null,
          owner_reply_by_admin_id: ownerAdminId,
          owner_reply_history: nextHistory as Prisma.InputJsonValue,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: review.owner_reply ? 'EDIT_REVIEW_REPLY' : 'CREATE_REVIEW_REPLY',
          entity: 'Review',
          entity_id: reviewId,
          before: review.owner_reply ? { ownerReply: review.owner_reply } : undefined,
          after: { ownerReply: cleanReply },
        },
      })
    })

    await this.productCacheService.invalidateProductCache(review.product.slug)
    return {
      ownerReply: cleanReply,
      ownerReplyAt: (review.owner_reply_at ?? now).toISOString(),
      ownerReplyEditedAt: review.owner_reply ? now.toISOString() : null,
    }
  }

  async recallBatch(ownerAdminId: string, batchId: string, reason: string) {
    const batch = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: { product: { select: { id: true, name: true, slug: true } } },
    })
    if (!batch) throw new NotFoundException('Batch not found')

    const cleanReason = reason.trim()
    const now = new Date()

    await this.prisma.$transaction(async (tx) => {
      await tx.batch.update({
        where: { id: batchId },
        data: {
          status: BATCH_STATUS.RECALLED,
          is_current: false,
          recall_reason: cleanReason,
          recalled_at: now,
          recalled_by_admin_id: ownerAdminId,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'RECALL_BATCH',
          entity: 'Batch',
          entity_id: batchId,
          before: { status: batch.status, isCurrent: batch.is_current },
          after: { status: BATCH_STATUS.RECALLED, isCurrent: false, recallReason: cleanReason },
        },
      })
    })

    await this.opsAlertService.alertCritical({
      alertKey: `batch-recalled-${batch.id}`,
      severity: ALERT_SEVERITY.CRITICAL,
      message: `Batch ${batch.batch_no} (${batch.product.name}) marked RECALLED: ${cleanReason}`,
      details: { batchId: batch.id, batchNo: batch.batch_no, productId: batch.product.id },
    })
    await this.productCacheService.invalidateProductCache(batch.product.slug)

    return {
      batchId: batch.id,
      status: BATCH_STATUS.RECALLED,
      recalledAt: now.toISOString(),
      recallReason: cleanReason,
    }
  }
}
