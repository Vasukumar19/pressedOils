import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common'
import { AdminRole as PrismaAdminRole, type Prisma } from '@prisma/client'
import {
  ADMIN_PERMISSIONS,
  ALERT_SEVERITY,
  canActivateProduct,
  computePublicAvailability,
  formatDateIndia,
  hasAdminPermission,
  isTrustedLabReportUrl,
} from '@pressedoils/shared'
import { env } from '../env'
import { PrismaService } from '../prisma/prisma.service'
import { ProductCacheService } from '../products/products.cache'
import { OpsAlertService } from '../queue/ops-alert.service'
import { SettingsService } from '../settings/settings.service'

function toDateOnly(val: string | Date): Date {
  if (val instanceof Date) return val
  return new Date(`${val}T00:00:00.000Z`)
}

@Injectable()
export class AdminCatalogService {
  private readonly logger = new Logger(AdminCatalogService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly productCacheService: ProductCacheService,
    private readonly settingsService: SettingsService,
    private readonly opsAlertService: OpsAlertService,
  ) {}

  async triggerStorefrontRevalidation(slugs: string[] = []): Promise<void> {
    await this.productCacheService.invalidateProductCache()
    const baseUrl = env.STOREFRONT_URL
    const secret = env.REVALIDATE_SECRET
    if (!baseUrl || !secret) return

    try {
      await fetch(`${baseUrl}/api/revalidate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-revalidate-secret': secret,
        },
        body: JSON.stringify({
          tags: ['products'],
          ...(slugs.length > 0 ? { slugs } : {}),
        }),
        signal: AbortSignal.timeout(4000),
      })
    } catch (err) {
      this.logger.warn({
        event: 'STOREFRONT_REVALIDATE_FAILED',
        reason: err instanceof Error ? err.message : 'unknown',
      })
    }
  }

  private getAllowedCdnDomains(): string[] {
    const hosts = [...env.CDN_ALLOWED_HOSTS]
    if (env.ASSET_CDN_ORIGIN) {
      try {
        hosts.push(new URL(env.ASSET_CDN_ORIGIN).hostname.toLowerCase())
      } catch {
        // ignore
      }
    }
    if (!this.settingsService.isProdRuntime()) {
      hosts.push('localhost')
    }
    return Array.from(new Set(hosts))
  }

  private isTrustedLocalOrCdnLabUrl(url: string | null | undefined): boolean {
    if (!url) return false
    if (
      !this.settingsService.isProdRuntime() &&
      url.startsWith(`http://localhost:${env.PORT}/api/assets/public/`)
    ) {
      return true
    }
    return isTrustedLabReportUrl(url, this.getAllowedCdnDomains())
  }

  private evaluateActivation(
    product: {
      images: Array<{ url: string }>
      variants: Array<{ is_active: boolean; price_paise: number; stock: number }>
      batches: Array<{ is_active: boolean; is_current: boolean; lab_report_url: string | null }>
    },
    requireLabReportForActivation: boolean,
  ) {
    const isProd = this.settingsService.isProdRuntime()
    // Strictly validate lab report URLs cleanly against CDN_ALLOWED_HOSTS (or dev local asset server)
    const mappedBatches = product.batches.map((b) => ({
      isActive: b.is_active,
      isCurrent: b.is_current,
      labReportUrl:
        !isProd && b.lab_report_url?.startsWith(`http://localhost:${env.PORT}/api/assets/public/`)
          ? `https://localhost${b.lab_report_url.slice(`http://localhost:${env.PORT}`.length)}`
          : b.lab_report_url,
    }))

    return canActivateProduct(
      {
        images: product.images.map((i) => ({ url: i.url })),
        variants: product.variants.map((v) => ({
          isActive: v.is_active,
          pricePaise: v.price_paise,
          stock: v.stock,
        })),
        batches: mappedBatches,
      },
      {
        allowPlaceholders: false,
        requireLabReportForActivation,
        allowedReportDomains: this.getAllowedCdnDomains(),
      },
    )
  }

  async listProducts() {
    const [rows, settings] = await Promise.all([
      this.prisma.product.findMany({
        orderBy: [{ sort_order: 'asc' }, { created_at: 'asc' }],
        include: {
          images: { orderBy: { sort_order: 'asc' } },
          variants: { orderBy: { price_paise: 'asc' } },
          batches: { orderBy: { created_at: 'desc' } },
        },
      }),
      this.settingsService.getInternalPricingSettings(),
    ])

    return rows.map((p) => {
      const activationCheck = this.evaluateActivation(p, settings.requireLabReportForActivation)
      const currentBatch = p.batches.find((b) => b.is_current) ?? null
      return {
        id: p.id,
        slug: p.slug,
        name: p.name,
        originRegion: p.origin_region,
        hsnCode: p.hsn_code,
        isActive: p.is_active,
        sortOrder: p.sort_order,
        brand: p.brand,
        imageCount: p.images.length,
        primaryImageUrl: p.images[0]?.url ?? null,
        hasPlaceholderImage: p.images.some((i) => i.url.includes('/placeholders/')),
        variantsCount: p.variants.length,
        totalAvailableUnits: p.variants.reduce(
          (sum, v) => sum + Math.max(0, v.stock - v.reserved),
          0,
        ),
        lowStockCount: p.variants.filter((v) => v.stock - v.reserved <= v.low_stock_threshold)
          .length,
        currentBatchNo: currentBatch?.batch_no ?? null,
        currentBatchPublished: Boolean(currentBatch?.is_active),
        activationCheck,
        updatedAt: p.updated_at.toISOString(),
      }
    })
  }

  async getProductDetail(productId: string) {
    const [p, settings, movements] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id: productId },
        include: {
          images: { orderBy: { sort_order: 'asc' } },
          variants: { orderBy: { price_paise: 'asc' } },
          batches: { orderBy: [{ is_current: 'desc' }, { created_at: 'desc' }] },
        },
      }),
      this.settingsService.getInternalPricingSettings(),
      this.prisma.stockMovement.findMany({
        where: { variant: { product_id: productId } },
        orderBy: { created_at: 'desc' },
        take: 40,
        include: { variant: { select: { sku: true, size_label: true } } },
      }),
    ])

    if (!p) throw new NotFoundException('Product not found')

    return {
      id: p.id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      bestFor: p.best_for,
      originRegion: p.origin_region,
      hsnCode: p.hsn_code,
      brand: p.brand,
      isActive: p.is_active,
      sortOrder: p.sort_order,
      activationCheck: this.evaluateActivation(p, settings.requireLabReportForActivation),
      images: p.images.map((i) => ({
        id: i.id,
        assetId: i.asset_id,
        url: i.url,
        responsiveUrls: i.responsive_urls,
        alt: i.alt,
        sortOrder: i.sort_order,
      })),
      variants: p.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        sizeLabel: v.size_label,
        pricePaise: v.price_paise,
        mrpPaise: v.mrp_paise,
        stock: v.stock,
        reserved: v.reserved,
        available: Math.max(0, v.stock - v.reserved),
        lowStockThreshold: v.low_stock_threshold,
        isActive: v.is_active,
        publicAvailability: computePublicAvailability(v.stock, v.reserved, v.low_stock_threshold),
      })),
      batches: p.batches.map((b) => ({
        id: b.id,
        productId: b.product_id,
        variantId: b.variant_id,
        batchNo: b.batch_no,
        pressedOn: b.pressed_on.toISOString().slice(0, 10),
        bestBefore: b.best_before.toISOString().slice(0, 10),
        pressedOnDisplay: formatDateIndia(b.pressed_on),
        bestBeforeDisplay: formatDateIndia(b.best_before),
        labReportAssetId: b.lab_report_asset_id,
        labReportUrl: b.lab_report_url,
        labReportChecksum: b.lab_report_checksum,
        labTestedOn: b.lab_tested_on ? b.lab_tested_on.toISOString().slice(0, 10) : null,
        draftNote: b.draft_note,
        isCurrent: b.is_current,
        isActive: b.is_active,
        publishedAt: b.published_at ? b.published_at.toISOString() : null,
        lockedAt: b.locked_at ? b.locked_at.toISOString() : null,
      })),
      recentMovements: movements.map((m) => ({
        id: m.id,
        variantId: m.variant_id,
        sku: m.variant.sku,
        sizeLabel: m.variant.size_label,
        delta: m.delta,
        reason: m.reason,
        actor: m.actor,
        needsReview: m.needs_review,
        reviewedAt: m.reviewed_at ? m.reviewed_at.toISOString() : null,
        createdAt: m.created_at.toISOString(),
      })),
    }
  }

  async createProduct(
    adminId: string,
    dto: {
      slug: string
      name: string
      description: string
      bestFor: string
      originRegion: string
      hsnCode?: string | null
      brand?: string
      sortOrder?: number
    },
  ) {
    const existingSlug = await this.prisma.product.findUnique({ where: { slug: dto.slug } })
    if (existingSlug) {
      throw new ConflictException(`Product slug "${dto.slug}" already exists`)
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          slug: dto.slug,
          name: dto.name,
          description: dto.description,
          best_for: dto.bestFor,
          origin_region: dto.originRegion,
          hsn_code: dto.hsnCode ?? null,
          brand: dto.brand ?? '[YOUR BRAND]',
          sort_order: dto.sortOrder ?? 0,
          is_active: false, // New products always start as unpublished drafts
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: adminId,
          action: 'CREATE_PRODUCT_DRAFT',
          entity: 'Product',
          entity_id: product.id,
          after: { slug: product.slug, name: product.name, isActive: false },
        },
      })
      return product
    })

    return this.getProductDetail(created.id)
  }

  async updateProductDraft(
    admin: { adminId: string; role: string },
    productId: string,
    dto: {
      slug?: string
      name?: string
      description?: string
      bestFor?: string
      originRegion?: string
      hsnCode?: string | null
      brand?: string
      sortOrder?: number
    },
  ) {
    const existing = await this.prisma.product.findUnique({ where: { id: productId } })
    if (!existing) throw new NotFoundException('Product not found')

    if (
      existing.is_active &&
      !hasAdminPermission(admin.role as PrismaAdminRole, ADMIN_PERMISSIONS.PRODUCTS_PUBLISH)
    ) {
      throw new ForbiddenException(
        'Published product content can only be modified by an OWNER. Deactivate/create a draft or ask the owner to approve changes.',
      )
    }

    if (dto.slug && dto.slug !== existing.slug) {
      const dup = await this.prisma.product.findUnique({ where: { slug: dto.slug } })
      if (dup) throw new ConflictException(`Product slug "${dto.slug}" already exists`)
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.product.update({
        where: { id: productId },
        data: {
          ...(dto.slug !== undefined ? { slug: dto.slug } : {}),
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.description !== undefined ? { description: dto.description } : {}),
          ...(dto.bestFor !== undefined ? { best_for: dto.bestFor } : {}),
          ...(dto.originRegion !== undefined ? { origin_region: dto.originRegion } : {}),
          ...(dto.hsnCode !== undefined ? { hsn_code: dto.hsnCode } : {}),
          ...(dto.brand !== undefined ? { brand: dto.brand } : {}),
          ...(dto.sortOrder !== undefined ? { sort_order: dto.sortOrder } : {}),
        },
      })

      await tx.auditLog.create({
        data: {
          admin_id: admin.adminId,
          action: 'UPDATE_PRODUCT',
          entity: 'Product',
          entity_id: productId,
          before: {
            slug: existing.slug,
            name: existing.name,
            originRegion: existing.origin_region,
            hsnCode: existing.hsn_code,
          },
          after: {
            slug: next.slug,
            name: next.name,
            originRegion: next.origin_region,
            hsnCode: next.hsn_code,
          },
        },
      })
      return next
    })

    if (updated.is_active) {
      await this.triggerStorefrontRevalidation([existing.slug, updated.slug])
    }
    return this.getProductDetail(productId)
  }

  async publishProduct(ownerAdminId: string, productId: string, isActive: boolean) {
    const [product, settings] = await Promise.all([
      this.prisma.product.findUnique({
        where: { id: productId },
        include: { images: true, variants: true, batches: true },
      }),
      this.settingsService.getInternalPricingSettings(),
    ])
    if (!product) throw new NotFoundException('Product not found')

    if (isActive) {
      const check = this.evaluateActivation(product, settings.requireLabReportForActivation)
      if (!check.allowed) {
        throw new BadRequestException({
          message: `Cannot publish product yet: ${check.reasons.join('; ')}`,
          reasons: check.reasons,
        })
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id: productId },
        data: { is_active: isActive },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: isActive ? 'PUBLISH_PRODUCT' : 'UNPUBLISH_PRODUCT',
          entity: 'Product',
          entity_id: productId,
          before: { isActive: product.is_active },
          after: { isActive },
        },
      })
    })

    await this.triggerStorefrontRevalidation([product.slug])
    return this.getProductDetail(productId)
  }

  async addProductImage(
    admin: { adminId: string; role: string },
    productId: string,
    dto: { assetId?: string; url: string; alt: string; sortOrder: number },
  ) {
    const product = await this.prisma.product.findUnique({ where: { id: productId } })
    if (!product) throw new NotFoundException('Product not found')
    if (
      product.is_active &&
      !hasAdminPermission(admin.role as PrismaAdminRole, ADMIN_PERMISSIONS.PRODUCTS_PUBLISH)
    ) {
      throw new ForbiddenException(
        'Staff can edit images on draft products; OWNER approval required for live products',
      )
    }

    let finalUrl = dto.url
    let finalAlt = dto.alt
    let responsiveUrls: Prisma.InputJsonValue | undefined
    if (dto.assetId) {
      const asset = await this.prisma.uploadAsset.findUnique({ where: { id: dto.assetId } })
      if (!asset || asset.status !== 'PROMOTED' || !asset.public_url || asset.kind !== 'IMAGE') {
        throw new BadRequestException('Upload asset must be a promoted verified image')
      }
      finalUrl = asset.public_url
      finalAlt = dto.alt || asset.alt_text || 'Product photograph'
      responsiveUrls = (asset.responsive_urls ?? undefined) as Prisma.InputJsonValue | undefined
    }

    if (this.settingsService.isProdRuntime() && finalUrl.includes('/placeholders/')) {
      throw new BadRequestException('Placeholder image URLs cannot be saved in production')
    }

    await this.prisma.$transaction(async (tx) => {
      const img = await tx.productImage.create({
        data: {
          product_id: productId,
          asset_id: dto.assetId ?? null,
          url: finalUrl,
          responsive_urls: responsiveUrls,
          alt: finalAlt,
          sort_order: dto.sortOrder,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: admin.adminId,
          action: 'ADD_PRODUCT_IMAGE',
          entity: 'ProductImage',
          entity_id: img.id,
          after: { productId, url: finalUrl, sortOrder: dto.sortOrder },
        },
      })
    })

    if (product.is_active) {
      await this.triggerStorefrontRevalidation([product.slug])
    }
    return this.getProductDetail(productId)
  }

  async deleteProductImage(
    admin: { adminId: string; role: string },
    productId: string,
    imageId: string,
  ) {
    const product = await this.prisma.product.findUnique({
      where: { id: productId },
      include: { images: true },
    })
    if (!product) throw new NotFoundException('Product not found')
    if (
      product.is_active &&
      !hasAdminPermission(admin.role as PrismaAdminRole, ADMIN_PERMISSIONS.PRODUCTS_PUBLISH)
    ) {
      throw new ForbiddenException('Only OWNER can modify images on published products')
    }

    const image = product.images.find((i) => i.id === imageId)
    if (!image) throw new NotFoundException('Product image not found')
    if (product.is_active && product.images.length <= 1) {
      throw new BadRequestException(
        'Published product must keep at least one image; upload a replacement first',
      )
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: imageId } })
      await tx.auditLog.create({
        data: {
          admin_id: admin.adminId,
          action: 'DELETE_PRODUCT_IMAGE',
          entity: 'ProductImage',
          entity_id: imageId,
          before: { productId, url: image.url },
        },
      })
    })

    if (product.is_active) {
      await this.triggerStorefrontRevalidation([product.slug])
    }
    return this.getProductDetail(productId)
  }

  async createVariant(
    ownerAdminId: string,
    productId: string,
    dto: {
      sku: string
      sizeLabel: string
      pricePaise: number
      mrpPaise: number
      initialStock: number
      lowStockThreshold: number
      isActive: boolean
    },
  ) {
    const product = await this.prisma.product.findUnique({ where: { id: productId } })
    if (!product) throw new NotFoundException('Product not found')
    const dupSku = await this.prisma.variant.findUnique({ where: { sku: dto.sku } })
    if (dupSku) throw new ConflictException(`SKU "${dto.sku}" already exists`)

    await this.prisma.$transaction(async (tx) => {
      const variant = await tx.variant.create({
        data: {
          product_id: productId,
          sku: dto.sku,
          size_label: dto.sizeLabel,
          price_paise: dto.pricePaise,
          mrp_paise: dto.mrpPaise,
          stock: dto.initialStock,
          reserved: 0,
          low_stock_threshold: dto.lowStockThreshold,
          is_active: dto.isActive,
        },
      })
      if (dto.initialStock > 0) {
        await tx.stockMovement.create({
          data: {
            variant_id: variant.id,
            delta: dto.initialStock,
            reason: 'RESTOCK',
            actor: `admin:${ownerAdminId}`,
            created_by_admin_id: ownerAdminId,
          },
        })
      }
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'CREATE_VARIANT',
          entity: 'Variant',
          entity_id: variant.id,
          after: {
            productId,
            sku: dto.sku,
            pricePaise: dto.pricePaise,
            mrpPaise: dto.mrpPaise,
            initialStock: dto.initialStock,
          },
        },
      })
    })

    if (product.is_active) {
      await this.triggerStorefrontRevalidation([product.slug])
    }
    return this.getProductDetail(productId)
  }

  async updateVariant(
    ownerAdminId: string,
    variantId: string,
    dto: {
      sku?: string
      sizeLabel?: string
      pricePaise?: number
      mrpPaise?: number
      lowStockThreshold?: number
      isActive?: boolean
    },
  ) {
    const existing = await this.prisma.variant.findUnique({
      where: { id: variantId },
      include: { product: { select: { id: true, slug: true, is_active: true } } },
    })
    if (!existing) throw new NotFoundException('Variant not found')

    const nextPrice = dto.pricePaise ?? existing.price_paise
    const nextMrp = dto.mrpPaise ?? existing.mrp_paise
    if (nextMrp < nextPrice) {
      throw new BadRequestException('MRP must be >= selling price')
    }
    if (dto.sku && dto.sku !== existing.sku) {
      const dup = await this.prisma.variant.findUnique({ where: { sku: dto.sku } })
      if (dup) throw new ConflictException(`SKU "${dto.sku}" already exists`)
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.variant.update({
        where: { id: variantId },
        data: {
          ...(dto.sku !== undefined ? { sku: dto.sku } : {}),
          ...(dto.sizeLabel !== undefined ? { size_label: dto.sizeLabel } : {}),
          ...(dto.pricePaise !== undefined ? { price_paise: dto.pricePaise } : {}),
          ...(dto.mrpPaise !== undefined ? { mrp_paise: dto.mrpPaise } : {}),
          ...(dto.lowStockThreshold !== undefined
            ? { low_stock_threshold: dto.lowStockThreshold }
            : {}),
          ...(dto.isActive !== undefined ? { is_active: dto.isActive } : {}),
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'UPDATE_VARIANT',
          entity: 'Variant',
          entity_id: variantId,
          before: {
            sku: existing.sku,
            pricePaise: existing.price_paise,
            mrpPaise: existing.mrp_paise,
            isActive: existing.is_active,
          },
          after: {
            sku: dto.sku ?? existing.sku,
            pricePaise: nextPrice,
            mrpPaise: nextMrp,
            isActive: dto.isActive ?? existing.is_active,
          },
        },
      })
    })

    if (existing.product.is_active) {
      await this.triggerStorefrontRevalidation([existing.product.slug])
    }
    return this.getProductDetail(existing.product.id)
  }

  async adjustStock(
    admin: { adminId: string; email: string },
    variantId: string,
    dto: { delta: number; reason: string; note: string },
  ) {
    const result = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string
          product_id: string
          sku: string
          stock: number
          reserved: number
        }>
      >`SELECT id, product_id, sku, stock, reserved FROM variants WHERE id = ${variantId} FOR UPDATE`

      const v = rows[0]
      if (!v) throw new NotFoundException('Variant not found')

      const nextStock = v.stock + dto.delta
      if (nextStock < 0 || nextStock < v.reserved) {
        throw new ConflictException(
          `Cannot apply delta ${dto.delta}: resulting stock (${nextStock}) cannot drop below reserved units (${v.reserved}).`,
        )
      }

      const needsReview =
        dto.reason === 'WRITEOFF' ||
        dto.reason === 'RETURN_WRITEOFF' ||
        Math.abs(dto.delta) >= env.STOCK_ADJUST_REVIEW_THRESHOLD

      await tx.variant.update({
        where: { id: v.id },
        data: { stock: nextStock },
      })

      const movement = await tx.stockMovement.create({
        data: {
          variant_id: v.id,
          delta: dto.delta,
          reason: `${dto.reason}: ${dto.note}`,
          actor: `admin:${admin.email}`,
          created_by_admin_id: admin.adminId,
          needs_review: needsReview,
        },
      })

      await tx.auditLog.create({
        data: {
          admin_id: admin.adminId,
          action: 'ADJUST_STOCK',
          entity: 'Variant',
          entity_id: v.id,
          before: { stock: v.stock, reserved: v.reserved },
          after: {
            stock: nextStock,
            delta: dto.delta,
            reason: dto.reason,
            note: dto.note,
            needsReview,
          },
        },
      })

      return {
        movementId: movement.id,
        productId: v.product_id,
        sku: v.sku,
        previousStock: v.stock,
        newStock: nextStock,
        reserved: v.reserved,
        needsReview,
      }
    })

    if (result.needsReview) {
      await this.opsAlertService.alertCritical({
        alertKey: `stock-adjust-review-${result.movementId}`,
        severity: ALERT_SEVERITY.WARNING,
        message: `Inventory write-off/large adjustment flagged for owner review on ${result.sku} (delta ${dto.delta}, reason ${dto.reason}).`,
        details: { variantId, movementId: result.movementId, delta: dto.delta },
      })
    }

    await this.triggerStorefrontRevalidation()
    return result
  }

  async listFlaggedStockMovements() {
    const rows = await this.prisma.stockMovement.findMany({
      where: { needs_review: true },
      orderBy: [{ reviewed_at: 'asc' }, { created_at: 'desc' }],
      take: 100,
      include: {
        variant: { select: { sku: true, size_label: true, product: { select: { name: true } } } },
        reviewed_by_admin: { select: { email: true } },
      },
    })
    return rows.map((m) => ({
      id: m.id,
      variantId: m.variant_id,
      productName: m.variant.product.name,
      sku: m.variant.sku,
      sizeLabel: m.variant.size_label,
      delta: m.delta,
      reason: m.reason,
      actor: m.actor,
      needsReview: m.needs_review,
      reviewedAt: m.reviewed_at ? m.reviewed_at.toISOString() : null,
      reviewedByEmail: m.reviewed_by_admin?.email ?? null,
      createdAt: m.created_at.toISOString(),
    }))
  }

  async reviewStockMovement(ownerAdminId: string, movementId: string) {
    const movement = await this.prisma.stockMovement.findUnique({ where: { id: movementId } })
    if (!movement) throw new NotFoundException('Stock movement not found')

    const now = new Date()
    await this.prisma.$transaction(async (tx) => {
      await tx.stockMovement.update({
        where: { id: movementId },
        data: { reviewed_by_admin_id: ownerAdminId, reviewed_at: now },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'REVIEW_FLAGGED_STOCK_MOVEMENT',
          entity: 'StockMovement',
          entity_id: movementId,
          after: { reviewedAt: now.toISOString() },
        },
      })
    })
    return { reviewed: true, reviewedAt: now.toISOString() }
  }

  async createBatchDraft(
    adminId: string,
    dto: {
      productId: string
      variantId?: string | null
      batchNo: string
      pressedOn: string | Date
      bestBefore: string | Date
      labTestedOn?: string | Date | null
      labReportAssetId?: string | null
      labReportUrl?: string | null
      labReportKey?: string | null
      labReportChecksum?: string | null
      draftNote?: string | null
    },
  ) {
    const product = await this.prisma.product.findUnique({ where: { id: dto.productId } })
    if (!product) throw new NotFoundException('Product not found')

    let labUrl = dto.labReportUrl ?? null
    let labKey = dto.labReportKey ?? null
    let labChecksum = dto.labReportChecksum ?? null

    if (dto.labReportAssetId) {
      const asset = await this.prisma.uploadAsset.findUnique({
        where: { id: dto.labReportAssetId },
      })
      if (!asset || asset.status !== 'PROMOTED' || asset.kind !== 'LAB_PDF' || !asset.public_url) {
        throw new BadRequestException('Batch lab report must reference a promoted PDF upload')
      }
      labUrl = asset.public_url
      labKey = asset.public_key
      labChecksum = asset.sha256_hex
    }

    const dup = await this.prisma.batch.findUnique({
      where: { product_id_batch_no: { product_id: dto.productId, batch_no: dto.batchNo } },
    })
    if (dup) throw new ConflictException(`Batch number "${dto.batchNo}" already exists for product`)

    const batch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.batch.create({
        data: {
          product_id: dto.productId,
          variant_id: dto.variantId ?? null,
          batch_no: dto.batchNo,
          pressed_on: toDateOnly(dto.pressedOn),
          best_before: toDateOnly(dto.bestBefore),
          lab_tested_on: dto.labTestedOn ? toDateOnly(dto.labTestedOn) : null,
          lab_report_asset_id: dto.labReportAssetId ?? null,
          lab_report_url: labUrl,
          lab_report_key: labKey,
          lab_report_checksum: labChecksum,
          draft_note: dto.draftNote ?? null,
          is_current: false,
          is_active: false, // Draft until OWNER approves/publishes
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: adminId,
          action: 'CREATE_BATCH_DRAFT',
          entity: 'Batch',
          entity_id: created.id,
          after: { productId: dto.productId, batchNo: dto.batchNo, isActive: false },
        },
      })
      return created
    })

    return this.getProductDetail(batch.product_id)
  }

  async updateBatchDraft(
    admin: { adminId: string; role: string },
    batchId: string,
    dto: {
      batchNo?: string
      pressedOn?: string | Date
      bestBefore?: string | Date
      labTestedOn?: string | Date | null
      labReportAssetId?: string | null
      labReportUrl?: string | null
      labReportKey?: string | null
      labReportChecksum?: string | null
      draftNote?: string | null
    },
  ) {
    const existing = await this.prisma.batch.findUnique({
      where: { id: batchId },
      include: { product: { select: { slug: true, is_active: true } } },
    })
    if (!existing) throw new NotFoundException('Batch not found')
    if (existing.locked_at) {
      throw new ConflictException('Locked batches referenced by orders cannot be edited')
    }
    if (
      (existing.is_active || existing.is_current) &&
      !hasAdminPermission(admin.role as PrismaAdminRole, ADMIN_PERMISSIONS.BATCHES_PUBLISH)
    ) {
      throw new ForbiddenException(
        'Published batches can only be modified by an OWNER; create a new draft batch instead.',
      )
    }

    let labUrl = dto.labReportUrl
    let labKey = dto.labReportKey
    let labChecksum = dto.labReportChecksum
    if (dto.labReportAssetId) {
      const asset = await this.prisma.uploadAsset.findUnique({
        where: { id: dto.labReportAssetId },
      })
      if (!asset || asset.status !== 'PROMOTED' || asset.kind !== 'LAB_PDF' || !asset.public_url) {
        throw new BadRequestException('Batch lab report must reference a promoted PDF upload')
      }
      labUrl = asset.public_url
      labKey = asset.public_key
      labChecksum = asset.sha256_hex
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.batch.update({
        where: { id: batchId },
        data: {
          ...(dto.batchNo !== undefined ? { batch_no: dto.batchNo } : {}),
          ...(dto.pressedOn !== undefined ? { pressed_on: toDateOnly(dto.pressedOn) } : {}),
          ...(dto.bestBefore !== undefined ? { best_before: toDateOnly(dto.bestBefore) } : {}),
          ...(dto.labTestedOn !== undefined
            ? { lab_tested_on: dto.labTestedOn ? toDateOnly(dto.labTestedOn) : null }
            : {}),
          ...(dto.labReportAssetId !== undefined
            ? { lab_report_asset_id: dto.labReportAssetId }
            : {}),
          ...(labUrl !== undefined ? { lab_report_url: labUrl } : {}),
          ...(labKey !== undefined ? { lab_report_key: labKey } : {}),
          ...(labChecksum !== undefined ? { lab_report_checksum: labChecksum } : {}),
          ...(dto.draftNote !== undefined ? { draft_note: dto.draftNote } : {}),
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: admin.adminId,
          action: 'UPDATE_BATCH',
          entity: 'Batch',
          entity_id: batchId,
          after: { batchNo: dto.batchNo ?? existing.batch_no },
        },
      })
    })

    if (existing.is_current && existing.product.is_active) {
      await this.triggerStorefrontRevalidation([existing.product.slug])
    }
    return this.getProductDetail(existing.product_id)
  }

  async publishAndSetCurrentBatch(
    ownerAdminId: string,
    batchId: string,
    options: { setCurrent: boolean },
  ) {
    const [batch, settings] = await Promise.all([
      this.prisma.batch.findUnique({
        where: { id: batchId },
        include: { product: { select: { slug: true, is_active: true } } },
      }),
      this.settingsService.getInternalPricingSettings(),
    ])
    if (!batch) throw new NotFoundException('Batch not found')

    if (
      settings.requireLabReportForActivation &&
      !this.isTrustedLocalOrCdnLabUrl(batch.lab_report_url)
    ) {
      throw new BadRequestException(
        'Cannot publish batch: upload and attach a verified lab report PDF on an allowed asset host first.',
      )
    }

    const now = new Date()
    await this.prisma.$transaction(async (tx) => {
      if (options.setCurrent) {
        await tx.batch.updateMany({
          where: { product_id: batch.product_id, is_current: true, id: { not: batch.id } },
          data: { is_current: false },
        })
      }

      await tx.batch.update({
        where: { id: batch.id },
        data: {
          is_active: true,
          ...(options.setCurrent ? { is_current: true } : {}),
          published_at: now,
          published_by_admin_id: ownerAdminId,
        },
      })

      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: options.setCurrent ? 'PUBLISH_AND_SET_CURRENT_BATCH' : 'PUBLISH_BATCH',
          entity: 'Batch',
          entity_id: batch.id,
          before: { isCurrent: batch.is_current, isActive: batch.is_active },
          after: { isCurrent: options.setCurrent ? true : batch.is_current, isActive: true },
        },
      })
    })

    if (batch.product.is_active) {
      await this.triggerStorefrontRevalidation([batch.product.slug])
    }
    return this.getProductDetail(batch.product_id)
  }
}
