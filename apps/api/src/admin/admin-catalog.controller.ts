import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  adminCreateBatchSchema,
  adminCreateProductSchema,
  adminSaveProductImageSchema,
  adminSaveVariantSchema,
  adminStockAdjustmentSchema,
  adminUpdateBatchSchema,
  adminUpdateProductSchema,
  adminUpdateVariantSchema,
} from '@pressedoils/shared'
import { z } from 'zod'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { RequireAdminPermissions } from './admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from './admin-auth.guard'
import { AdminCatalogService } from './admin-catalog.service'

const publishProductBody = z.object({ isActive: z.boolean() }).strict()

@ApiTags('admin-catalog')
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminCatalogController {
  constructor(private readonly catalogService: AdminCatalogService) {}

  @Get('products')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  @ApiOperation({ summary: 'List all products with stock summary and activation checklist' })
  async listProducts() {
    return this.catalogService.listProducts()
  }

  @Get('products/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.OVERVIEW_READ)
  @ApiOperation({ summary: 'Get full admin product, variants, batches, and stock movement detail' })
  async getProduct(@Param('id', new ParseUUIDPipe()) productId: string) {
    return this.catalogService.getProductDetail(productId)
  }

  @Post('products')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PRODUCTS_DRAFT_WRITE)
  @ApiOperation({ summary: 'Create a new unpublished product draft' })
  async createProduct(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminCreateProductSchema))
    body: z.infer<typeof adminCreateProductSchema>,
  ) {
    return this.catalogService.createProduct(req.adminAuth!.adminId, body)
  }

  @Patch('products/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PRODUCTS_DRAFT_WRITE)
  @ApiOperation({ summary: 'Update product copy/origin/HSN (STAFF on drafts; OWNER on published)' })
  async updateProduct(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) productId: string,
    @Body(new ZodValidationPipe(adminUpdateProductSchema))
    body: z.infer<typeof adminUpdateProductSchema>,
  ) {
    return this.catalogService.updateProductDraft(req.adminAuth!, productId, body)
  }

  @Post('products/:id/publish')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PRODUCTS_PUBLISH)
  @ApiOperation({
    summary: 'OWNER-only: Activate or deactivate product after full readiness validation',
  })
  async publishProduct(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) productId: string,
    @Body(new ZodValidationPipe(publishProductBody)) body: { isActive: boolean },
  ) {
    return this.catalogService.publishProduct(req.adminAuth!.adminId, productId, body.isActive)
  }

  @Post('products/:id/images')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PRODUCTS_DRAFT_WRITE)
  @ApiOperation({ summary: 'Attach a verified/promoted image to a product' })
  async addImage(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) productId: string,
    @Body(new ZodValidationPipe(adminSaveProductImageSchema))
    body: z.infer<typeof adminSaveProductImageSchema>,
  ) {
    return this.catalogService.addProductImage(req.adminAuth!, productId, body)
  }

  @Delete('products/:id/images/:imageId')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.PRODUCTS_DRAFT_WRITE)
  @ApiOperation({ summary: 'Remove an image from a product' })
  async removeImage(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) productId: string,
    @Param('imageId', new ParseUUIDPipe()) imageId: string,
  ) {
    return this.catalogService.deleteProductImage(req.adminAuth!, productId, imageId)
  }

  @Post('products/:id/variants')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.VARIANTS_WRITE)
  @ApiOperation({
    summary: 'OWNER-only: Create variant with SKU, INR price/MRP, and opening stock',
  })
  async createVariant(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) productId: string,
    @Body(new ZodValidationPipe(adminSaveVariantSchema))
    body: z.infer<typeof adminSaveVariantSchema>,
  ) {
    return this.catalogService.createVariant(req.adminAuth!.adminId, productId, body)
  }

  @Patch('variants/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.VARIANTS_WRITE)
  @ApiOperation({
    summary: 'OWNER-only: Update variant pricing, MRP, SKU, threshold, or active flag',
  })
  async updateVariant(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) variantId: string,
    @Body(new ZodValidationPipe(adminUpdateVariantSchema))
    body: z.infer<typeof adminUpdateVariantSchema>,
  ) {
    return this.catalogService.updateVariant(req.adminAuth!.adminId, variantId, body)
  }

  @Post('variants/:id/stock')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.INVENTORY_ADJUST)
  @ApiOperation({
    summary:
      'Atomic FOR UPDATE stock receipt/adjustment/write-off with mandatory reason & owner review flagging',
  })
  async adjustStock(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) variantId: string,
    @Body(new ZodValidationPipe(adminStockAdjustmentSchema))
    body: z.infer<typeof adminStockAdjustmentSchema>,
  ) {
    return this.catalogService.adjustStock(req.adminAuth!, variantId, body)
  }

  @Get('inventory/reviews')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.INVENTORY_REVIEW)
  @ApiOperation({ summary: 'OWNER-only: List flagged write-offs and large stock adjustments' })
  async listFlaggedAdjustments() {
    return this.catalogService.listFlaggedStockMovements()
  }

  @Post('inventory/reviews/:id/acknowledge')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.INVENTORY_REVIEW)
  @ApiOperation({ summary: 'OWNER-only: Acknowledge reviewed stock movement' })
  async acknowledgeMovement(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) movementId: string,
  ) {
    return this.catalogService.reviewStockMovement(req.adminAuth!.adminId, movementId)
  }

  @Post('batches')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.BATCHES_DRAFT_WRITE)
  @ApiOperation({
    summary: 'Create an unpublished batch draft with optional promoted lab report PDF',
  })
  async createBatch(
    @Req() req: AdminAuthedRequest,
    @Body(new ZodValidationPipe(adminCreateBatchSchema))
    body: z.infer<typeof adminCreateBatchSchema>,
  ) {
    return this.catalogService.createBatchDraft(req.adminAuth!.adminId, body)
  }

  @Patch('batches/:id')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.BATCHES_DRAFT_WRITE)
  @ApiOperation({ summary: 'Update draft batch details (STAFF on drafts; OWNER on published)' })
  async updateBatch(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) batchId: string,
    @Body(new ZodValidationPipe(adminUpdateBatchSchema))
    body: z.infer<typeof adminUpdateBatchSchema>,
  ) {
    return this.catalogService.updateBatchDraft(req.adminAuth!, batchId, body)
  }

  @Post('batches/:id/publish')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.BATCHES_PUBLISH)
  @ApiOperation({
    summary: 'OWNER-only: Approve/publish batch lab report and optionally mark as current',
  })
  async publishBatch(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) batchId: string,
    @Body(
      new ZodValidationPipe(
        z
          .object({ setCurrent: z.boolean().default(true) })
          .strict()
          .default({ setCurrent: true }),
      ),
    )
    body: { setCurrent: boolean },
  ) {
    return this.catalogService.publishAndSetCurrentBatch(req.adminAuth!.adminId, batchId, body)
  }
}
