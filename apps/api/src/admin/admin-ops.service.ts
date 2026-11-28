import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import {
  AdminRole as PrismaAdminRole,
  CouponType,
  OrderStatus as PrismaOrderStatus,
  type Prisma,
} from '@prisma/client'
import {
  ADMIN_PERMISSIONS,
  adminOrderListItemSchema,
  ALERT_SEVERITY,
  canTransitionOrderStatus,
  hasAdminPermission,
  type OrderStatus,
  SETTING_KEYS,
} from '@pressedoils/shared'
import { maskPhone } from '../notifications/notification.types'
import { PrismaService } from '../prisma/prisma.service'
import { OpsAlertService } from '../queue/ops-alert.service'
import { SettingsService } from '../settings/settings.service'

@Injectable()
export class AdminOpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly opsAlertService: OpsAlertService,
  ) {}

  async getOverview(role: PrismaAdminRole) {
    const canSeeRevenue = hasAdminPermission(role, ADMIN_PERMISSIONS.REPORTS_REVENUE_READ)

    const [
      pendingAttentionCount,
      cancellationRequestsCount,
      openFulfilmentCount,
      flaggedMovementsCount,
      placeholderProductsCount,
      lowStockVariants,
      recentStockAlerts,
      revenueAgg,
    ] = await Promise.all([
      this.prisma.order.count({ where: { needs_attention: true } }),
      this.prisma.order.count({
        where: {
          cancellation_requested_at: { not: null },
          order_status: { notIn: ['CANCELLED', 'REFUNDED', 'DELIVERED', 'PICKED_UP'] },
        },
      }),
      this.prisma.order.count({
        where: {
          order_status: { in: ['PAID', 'COD_PENDING', 'CONFIRMED', 'PACKED', 'READY_FOR_PICKUP'] },
        },
      }),
      this.prisma.stockMovement.count({ where: { needs_review: true, reviewed_at: null } }),
      this.prisma.product.count({
        where: { is_active: true, images: { some: { url: { contains: '/placeholders/' } } } },
      }),
      this.prisma.variant.findMany({
        where: { is_active: true },
        select: {
          id: true,
          sku: true,
          size_label: true,
          stock: true,
          reserved: true,
          low_stock_threshold: true,
          product: { select: { id: true, name: true } },
        },
      }),
      this.prisma.stockMovement.findMany({
        where: { needs_review: true, reviewed_at: null },
        orderBy: { created_at: 'desc' },
        take: 5,
        include: { variant: { select: { sku: true, size_label: true } } },
      }),
      canSeeRevenue
        ? this.prisma.order.aggregate({
            where: { payment_status: 'CAPTURED' },
            _sum: { total_paise: true, refunded_paise: true },
            _count: { _all: true },
          })
        : Promise.resolve(null),
    ])

    const lowStock = lowStockVariants
      .filter((v) => v.stock - v.reserved <= v.low_stock_threshold)
      .map((v) => ({
        variantId: v.id,
        productId: v.product.id,
        productName: v.product.name,
        sku: v.sku,
        sizeLabel: v.size_label,
        stock: v.stock,
        reserved: v.reserved,
        available: Math.max(0, v.stock - v.reserved),
        threshold: v.low_stock_threshold,
      }))

    return {
      openFulfilmentCount,
      pendingAttentionCount,
      cancellationRequestsCount,
      flaggedMovementsCount,
      placeholderProductsCount,
      lowStockCount: lowStock.length,
      lowStock,
      flaggedMovementsPreview: recentStockAlerts.map((m) => ({
        id: m.id,
        sku: m.variant.sku,
        delta: m.delta,
        reason: m.reason,
        createdAt: m.created_at.toISOString(),
      })),
      revenueSummary: revenueAgg
        ? {
            capturedOrdersCount: revenueAgg._count._all,
            grossCapturedPaise: revenueAgg._sum.total_paise ?? 0,
            refundedPaise: revenueAgg._sum.refunded_paise ?? 0,
          }
        : null,
    }
  }

  async listOrders(
    role: PrismaAdminRole,
    query: {
      status?: string
      fulfilmentMethod?: 'DELIVERY' | 'STORE_PICKUP'
      needsAttention?: boolean
      cancellationRequested?: boolean
      search?: string
      page: number
      pageSize: number
    },
  ) {
    const canSeeRevenue = hasAdminPermission(role, ADMIN_PERMISSIONS.REPORTS_REVENUE_READ)
    const where: Prisma.OrderWhereInput = {}
    if (query.status) {
      where.order_status = query.status as PrismaOrderStatus
    }
    if (query.fulfilmentMethod) {
      where.fulfilment_method = query.fulfilmentMethod
    }
    if (query.needsAttention !== undefined) {
      where.needs_attention = query.needsAttention
    }
    if (query.cancellationRequested === true) {
      where.cancellation_requested_at = { not: null }
    }
    if (query.search) {
      const s = query.search.trim()
      where.OR = [
        { order_number: { contains: s.toUpperCase() } },
        { customer: { name: { contains: s, mode: 'insensitive' } } },
      ]
    }

    const skip = (query.page - 1) * query.pageSize
    const [total, rows] = await Promise.all([
      this.prisma.order.count({ where }),
      this.prisma.order.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: query.pageSize,
        include: {
          customer: { select: { name: true, phone: true } },
          items: { select: { qty: true } },
        },
      }),
    ])

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((o) =>
        adminOrderListItemSchema.parse({
          id: o.id,
          orderNumber: o.order_number,
          orderStatus: o.order_status,
          paymentMethod: o.payment_method,
          paymentStatus: o.payment_status,
          fulfilmentMethod: o.fulfilment_method,
          needsAttention: o.needs_attention,
          cancellationRequested: Boolean(o.cancellation_requested_at),
          customerName: o.customer.name,
          maskedPhone: maskPhone(o.customer.phone),
          itemCount: o.items.reduce((s, i) => s + i.qty, 0),
          totalPaise: canSeeRevenue ? o.total_paise : null,
          createdAt: o.created_at.toISOString(),
        }),
      ),
    }
  }

  async getOrderDetail(role: PrismaAdminRole, orderId: string) {
    const canSeeRevenue = hasAdminPermission(role, ADMIN_PERMISSIONS.REPORTS_REVENUE_READ)
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: { select: { id: true, name: true, phone: true, email: true } },
        pickup_location: true,
        items: {
          include: {
            variant: { select: { sku: true, size_label: true } },
            batch: { select: { batch_no: true } },
          },
        },
        events: { orderBy: { created_at: 'asc' } },
        refunds: { orderBy: { created_at: 'desc' } },
      },
    })
    if (!order) throw new NotFoundException('Order not found')

    const snapshot =
      order.address_snapshot &&
      typeof order.address_snapshot === 'object' &&
      !Array.isArray(order.address_snapshot)
        ? (order.address_snapshot as Record<string, unknown>)
        : null

    return {
      id: order.id,
      orderNumber: order.order_number,
      orderStatus: order.order_status,
      paymentMethod: order.payment_method,
      paymentStatus: order.payment_status,
      fulfilmentMethod: order.fulfilment_method,
      needsAttention: order.needs_attention,
      cancellationRequestedAt: order.cancellation_requested_at
        ? order.cancellation_requested_at.toISOString()
        : null,
      trackingUrl: order.tracking_url,
      dpdpRestricted: order.dpdp_restricted,
      createdAt: order.created_at.toISOString(),
      recipient: {
        name: typeof snapshot?.name === 'string' ? snapshot.name : order.customer.name,
        phone: order.dpdp_restricted
          ? '[REDACTED]'
          : order.fulfilment_method === 'DELIVERY' || canSeeRevenue
            ? typeof snapshot?.phone === 'string'
              ? snapshot.phone
              : order.customer.phone
            : maskPhone(order.customer.phone),
        maskedPhone: maskPhone(order.customer.phone),
        line1: typeof snapshot?.line1 === 'string' ? snapshot.line1 : null,
        line2: typeof snapshot?.line2 === 'string' ? snapshot.line2 : null,
        city: typeof snapshot?.city === 'string' ? snapshot.city : null,
        state: typeof snapshot?.state === 'string' ? snapshot.state : null,
        pincode: typeof snapshot?.pincode === 'string' ? snapshot.pincode : null,
      },
      pickupLocation: order.pickup_location
        ? {
            id: order.pickup_location.id,
            name: order.pickup_location.name,
            address: order.pickup_location.address,
          }
        : null,
      money: canSeeRevenue
        ? {
            subtotalPaise: order.subtotal_paise,
            shippingPaise: order.shipping_paise,
            codFeePaise: order.cod_fee_paise,
            discountPaise: order.discount_paise,
            taxPaise: order.tax_paise,
            totalPaise: order.total_paise,
            refundedPaise: order.refunded_paise,
          }
        : null,
      items: order.items.map((item) => ({
        id: item.id,
        productName: item.product_name_snapshot,
        sizeLabel: item.size_snapshot,
        sku: item.variant.sku,
        batchNo: item.batch?.batch_no ?? null,
        qty: item.qty,
        unitPricePaise: canSeeRevenue ? item.unit_price_paise : null,
      })),
      events: order.events.map((ev) => ({
        id: ev.id,
        status: ev.status,
        note: ev.note,
        actor: ev.actor,
        createdAt: ev.created_at.toISOString(),
      })),
      refunds: canSeeRevenue
        ? order.refunds.map((r) => ({
            id: r.id,
            amountPaise: r.amount_paise,
            status: r.status,
            reason: r.reason,
            initiatedBy: r.initiated_by,
            createdAt: r.created_at.toISOString(),
          }))
        : [],
    }
  }

  async staffRequestCancellation(
    admin: { adminId: string; email: string },
    orderId: string,
    reason: string,
  ) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } })
    if (!order) throw new NotFoundException('Order not found')

    const eligible = canTransitionOrderStatus(
      order.order_status as OrderStatus,
      'CANCELLED',
      order.fulfilment_method,
    )
    if (!eligible) {
      throw new BadRequestException(
        `Order ${order.order_number} in status ${order.order_status} cannot be cancelled.`,
      )
    }

    const now = new Date()
    await this.prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: { cancellation_requested_at: now },
      })
      await tx.orderEvent.create({
        data: {
          order_id: order.id,
          status: order.order_status,
          note: `Staff requested cancellation for owner approval: ${reason}`,
          actor: `staff:${admin.email}`,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: admin.adminId,
          action: 'STAFF_REQUEST_ORDER_CANCELLATION',
          entity: 'Order',
          entity_id: order.id,
          after: { orderNumber: order.order_number, reason },
        },
      })
    })

    await this.opsAlertService.alertCritical({
      alertKey: `staff-cancel-request-${order.order_number}`,
      severity: ALERT_SEVERITY.WARNING,
      orderId: order.id,
      orderNumber: order.order_number,
      message: `Staff (${admin.email}) requested OWNER cancellation approval for ${order.order_number}: ${reason}`,
    })

    return { requested: true, orderNumber: order.order_number }
  }

  async listCoupons() {
    const rows = await this.prisma.coupon.findMany({ orderBy: { created_at: 'desc' } })
    return rows.map((c) => ({
      id: c.id,
      code: c.code,
      type: c.type,
      value: c.value,
      minOrderPaise: c.min_order_paise,
      maxDiscountPaise: c.max_discount_paise,
      expiresAt: c.expires_at ? c.expires_at.toISOString() : null,
      usageLimit: c.usage_limit,
      usedCount: c.used_count,
      isActive: c.is_active,
    }))
  }

  async createCoupon(
    ownerAdminId: string,
    dto: {
      code: string
      type: 'PERCENT' | 'FLAT'
      value: number
      minOrderPaise: number
      maxDiscountPaise?: number | null
      expiresAt?: string | null
      usageLimit?: number | null
      isActive: boolean
    },
  ) {
    const dup = await this.prisma.coupon.findUnique({ where: { code: dto.code } })
    if (dup) throw new ConflictException(`Coupon "${dto.code}" already exists`)

    const created = await this.prisma.$transaction(async (tx) => {
      const c = await tx.coupon.create({
        data: {
          code: dto.code,
          type: dto.type as CouponType,
          value: dto.value,
          min_order_paise: dto.minOrderPaise,
          max_discount_paise: dto.maxDiscountPaise ?? null,
          expires_at: dto.expiresAt ? new Date(dto.expiresAt) : null,
          usage_limit: dto.usageLimit ?? null,
          is_active: dto.isActive,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'CREATE_COUPON',
          entity: 'Coupon',
          entity_id: c.id,
          after: { code: c.code, type: c.type, value: c.value },
        },
      })
      return c
    })
    return created
  }

  async updateCoupon(
    ownerAdminId: string,
    couponId: string,
    dto: Partial<{
      code: string
      type: 'PERCENT' | 'FLAT'
      value: number
      minOrderPaise: number
      maxDiscountPaise: number | null
      expiresAt: string | null
      usageLimit: number | null
      isActive: boolean
    }>,
  ) {
    const existing = await this.prisma.coupon.findUnique({ where: { id: couponId } })
    if (!existing) throw new NotFoundException('Coupon not found')

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.coupon.update({
        where: { id: couponId },
        data: {
          ...(dto.code !== undefined ? { code: dto.code } : {}),
          ...(dto.type !== undefined ? { type: dto.type as CouponType } : {}),
          ...(dto.value !== undefined ? { value: dto.value } : {}),
          ...(dto.minOrderPaise !== undefined ? { min_order_paise: dto.minOrderPaise } : {}),
          ...(dto.maxDiscountPaise !== undefined
            ? { max_discount_paise: dto.maxDiscountPaise }
            : {}),
          ...(dto.expiresAt !== undefined
            ? { expires_at: dto.expiresAt ? new Date(dto.expiresAt) : null }
            : {}),
          ...(dto.usageLimit !== undefined ? { usage_limit: dto.usageLimit } : {}),
          ...(dto.isActive !== undefined ? { is_active: dto.isActive } : {}),
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'UPDATE_COUPON',
          entity: 'Coupon',
          entity_id: couponId,
          before: { isActive: existing.is_active, value: existing.value },
          after: { isActive: next.is_active, value: next.value },
        },
      })
      return next
    })
    return updated
  }

  async listPincodes() {
    const rows = await this.prisma.serviceablePincode.findMany({ orderBy: { pincode: 'asc' } })
    return rows.map((r) => ({
      pincode: r.pincode,
      city: r.city,
      state: r.state,
      deliveryDays: r.delivery_days,
      codAllowed: r.cod_allowed,
      shippingPaise: r.shipping_paise,
      isActive: r.is_active,
    }))
  }

  async upsertPincode(
    ownerAdminId: string,
    dto: {
      pincode: string
      city: string
      state: string
      deliveryDays: number
      codAllowed: boolean
      shippingPaise: number
      isActive: boolean
    },
  ) {
    const existing = await this.prisma.serviceablePincode.findUnique({
      where: { pincode: dto.pincode },
    })

    const saved = await this.prisma.$transaction(async (tx) => {
      const next = await tx.serviceablePincode.upsert({
        where: { pincode: dto.pincode },
        update: {
          city: dto.city,
          state: dto.state,
          delivery_days: dto.deliveryDays,
          cod_allowed: dto.codAllowed,
          shipping_paise: dto.shippingPaise,
          is_active: dto.isActive,
        },
        create: {
          pincode: dto.pincode,
          city: dto.city,
          state: dto.state,
          delivery_days: dto.deliveryDays,
          cod_allowed: dto.codAllowed,
          shipping_paise: dto.shippingPaise,
          is_active: dto.isActive,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: existing ? 'UPDATE_PINCODE' : 'CREATE_PINCODE',
          entity: 'ServiceablePincode',
          entity_id: dto.pincode,
          before: existing
            ? {
                codAllowed: existing.cod_allowed,
                shippingPaise: existing.shipping_paise,
                isActive: existing.is_active,
              }
            : undefined,
          after: {
            city: dto.city,
            deliveryDays: dto.deliveryDays,
            codAllowed: dto.codAllowed,
            shippingPaise: dto.shippingPaise,
            isActive: dto.isActive,
          },
        },
      })
      return next
    })

    await this.settingsService.invalidateCache()
    return saved
  }

  async listPickupLocations() {
    const rows = await this.prisma.pickupLocation.findMany({
      orderBy: [{ is_sample: 'asc' }, { created_at: 'asc' }],
    })
    return rows.map((loc) => ({
      id: loc.id,
      name: loc.name,
      address: loc.address,
      hours: loc.hours,
      prepTimeMinutes: loc.prep_time_minutes,
      isSample: loc.is_sample,
      isActive: loc.is_active,
    }))
  }

  async createPickupLocation(
    ownerAdminId: string,
    dto: {
      name: string
      address: string
      hours: string
      prepTimeMinutes: number
      isActive: boolean
    },
  ) {
    const created = await this.prisma.$transaction(async (tx) => {
      const loc = await tx.pickupLocation.create({
        data: {
          name: dto.name,
          address: dto.address,
          hours: dto.hours,
          prep_time_minutes: dto.prepTimeMinutes,
          is_sample: false,
          is_active: dto.isActive,
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'CREATE_PICKUP_LOCATION',
          entity: 'PickupLocation',
          entity_id: loc.id,
          after: { name: loc.name, isActive: loc.is_active },
        },
      })
      return loc
    })
    await this.settingsService.invalidateCache()
    return created
  }

  async updatePickupLocation(
    ownerAdminId: string,
    locationId: string,
    dto: Partial<{
      name: string
      address: string
      hours: string
      prepTimeMinutes: number
      isActive: boolean
    }>,
  ) {
    const existing = await this.prisma.pickupLocation.findUnique({ where: { id: locationId } })
    if (!existing) throw new NotFoundException('Pickup location not found')
    if (this.settingsService.isProdRuntime() && existing.is_sample && dto.isActive) {
      throw new ForbiddenException('Sample pickup locations cannot be activated in production')
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const next = await tx.pickupLocation.update({
        where: { id: locationId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.address !== undefined ? { address: dto.address } : {}),
          ...(dto.hours !== undefined ? { hours: dto.hours } : {}),
          ...(dto.prepTimeMinutes !== undefined ? { prep_time_minutes: dto.prepTimeMinutes } : {}),
          ...(dto.isActive !== undefined ? { is_active: dto.isActive } : {}),
        },
      })
      await tx.auditLog.create({
        data: {
          admin_id: ownerAdminId,
          action: 'UPDATE_PICKUP_LOCATION',
          entity: 'PickupLocation',
          entity_id: locationId,
          before: { isActive: existing.is_active, name: existing.name },
          after: { isActive: next.is_active, name: next.name },
        },
      })
      return next
    })
    await this.settingsService.invalidateCache()
    return updated
  }

  async listAuditLogs(query: {
    entity?: string
    action?: string
    adminId?: string
    page: number
    pageSize: number
  }) {
    const where: Prisma.AuditLogWhereInput = {}
    if (query.entity) where.entity = query.entity
    if (query.action) where.action = { contains: query.action, mode: 'insensitive' }
    if (query.adminId) where.admin_id = query.adminId

    const skip = (query.page - 1) * query.pageSize
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        orderBy: { created_at: 'desc' },
        skip,
        take: query.pageSize,
        include: { admin: { select: { email: true, role: true } } },
      }),
    ])

    return {
      total,
      page: query.page,
      pageSize: query.pageSize,
      items: rows.map((r) => ({
        id: r.id,
        adminId: r.admin_id,
        adminEmail: r.admin?.email ?? null,
        adminRole: r.admin?.role ?? null,
        action: r.action,
        entity: r.entity,
        entityId: r.entity_id,
        before: r.before,
        after: r.after,
        createdAt: r.created_at.toISOString(),
      })),
    }
  }

  async exportCustomersCsv(ownerAdminId: string): Promise<string> {
    const customers = await this.prisma.customer.findMany({
      where: { deleted_at: null },
      orderBy: { created_at: 'desc' },
      take: 5000,
      include: { _count: { select: { orders: true } } },
    })

    await this.prisma.auditLog.create({
      data: {
        admin_id: ownerAdminId,
        action: 'EXPORT_CUSTOMERS_CSV',
        entity: 'Customer',
        entity_id: 'bulk-export',
        after: { count: customers.length },
      },
    })

    const header = 'id,name,phone,email,verified_email,orders_count,created_at'
    const escapeCsv = (val: string | number | null | undefined) => {
      const s = String(val ?? '')
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`
      }
      return s
    }
    const lines = customers.map((c) =>
      [
        escapeCsv(c.id),
        escapeCsv(c.name),
        escapeCsv(c.phone),
        escapeCsv(c.email),
        escapeCsv(c.verified_email),
        escapeCsv(c._count.orders),
        escapeCsv(c.created_at.toISOString()),
      ].join(','),
    )
    return [header, ...lines].join('\n')
  }

  async getOwnerSettingsSnapshot() {
    const [publicSettings, internal, rows] = await Promise.all([
      this.settingsService.getPublicSettings(),
      this.settingsService.getInternalPricingSettings(),
      this.prisma.setting.findMany({
        where: {
          key: {
            in: [
              SETTING_KEYS.FREE_SHIPPING_CONFIG,
              SETTING_KEYS.GST_CONFIG,
              SETTING_KEYS.DPDP_RETENTION_CONFIG,
            ],
          },
        },
      }),
    ])
    const map = new Map(rows.map((r) => [r.key, r.value as Record<string, unknown>]))
    return {
      publicSettings,
      freeShippingStartsAt: internal.freeShippingStartsAt,
      freeShippingEndsAt: internal.freeShippingEndsAt,
      holdWindowDays: internal.holdWindowDays,
      maxActiveCodOrdersPerPhone: internal.maxActiveCodOrdersPerPhone,
      dpdpRetentionDays: internal.dpdpRetentionDays,
      gstHsnDefault:
        typeof map.get(SETTING_KEYS.GST_CONFIG)?.hsnCode === 'string'
          ? (map.get(SETTING_KEYS.GST_CONFIG)!.hsnCode as string)
          : null,
    }
  }
}
