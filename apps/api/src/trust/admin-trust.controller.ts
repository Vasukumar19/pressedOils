import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiOperation, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  ADMIN_PERMISSIONS,
  adminBatchRecallSchema,
  adminReviewFlagSchema,
  adminReviewHideSchema,
  adminReviewReplySchema,
  adminReviewsQuerySchema,
} from '@pressedoils/shared'
import type { z } from 'zod'
import { RequireAdminPermissions } from '../admin/admin-auth.decorator'
import { type AdminAuthedRequest, AdminAuthGuard } from '../admin/admin-auth.guard'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { TrustService } from './trust.service'

@ApiTags('admin-trust')
@Controller('admin')
@UseGuards(AdminAuthGuard)
export class AdminTrustController {
  constructor(private readonly trustService: TrustService) {}

  @Get('reviews')
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.REVIEWS_FLAG)
  @ApiOperation({ summary: 'STAFF/OWNER: List verified buyer reviews for moderation queue' })
  async listReviews(
    @Query(new ZodValidationPipe(adminReviewsQuerySchema))
    query: z.infer<typeof adminReviewsQuerySchema>,
  ) {
    return this.trustService.listAdminReviews(query)
  }

  @Post('reviews/:id/flag')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.REVIEWS_FLAG)
  @ApiOperation({ summary: 'STAFF/OWNER: Flag a review with reason for Owner attention' })
  async flagReview(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) reviewId: string,
    @Body(new ZodValidationPipe(adminReviewFlagSchema)) body: { reason: string },
  ) {
    return this.trustService.flagReview(req.adminAuth!.adminId, reviewId, body.reason)
  }

  @Post('reviews/:id/approve')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.REVIEWS_MODERATE)
  @ApiOperation({ summary: 'OWNER-only: Approve held/hidden review for public display' })
  async approveReview(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) reviewId: string,
  ) {
    return this.trustService.approveReview(req.adminAuth!.adminId, reviewId)
  }

  @Post('reviews/:id/hide')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.REVIEWS_MODERATE)
  @ApiOperation({
    summary:
      'OWNER-only: Hide review with explicit policy reason code (ABUSE/SPAM/PERSONAL_DATA/OFF_TOPIC)',
  })
  async hideReview(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) reviewId: string,
    @Body(new ZodValidationPipe(adminReviewHideSchema))
    body: { reasonCode: 'ABUSE' | 'SPAM' | 'PERSONAL_DATA' | 'OFF_TOPIC'; note: string },
  ) {
    return this.trustService.hideReview(
      req.adminAuth!.adminId,
      reviewId,
      body.reasonCode,
      body.note,
    )
  }

  @Post('reviews/:id/reply')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.REVIEWS_MODERATE)
  @ApiOperation({ summary: 'OWNER-only: Publish or edit official brand reply on a review' })
  async replyToReview(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) reviewId: string,
    @Body(new ZodValidationPipe(adminReviewReplySchema)) body: { reply: string },
  ) {
    return this.trustService.replyToReview(req.adminAuth!.adminId, reviewId, body.reply)
  }

  @Post('batches/:id/recall')
  @HttpCode(200)
  @SkipThrottle()
  @RequireAdminPermissions(ADMIN_PERMISSIONS.BATCHES_PUBLISH)
  @ApiOperation({
    summary:
      'OWNER-only: Mark published batch RECALLED cleanly with public notice and critical alert',
  })
  async recallBatch(
    @Req() req: AdminAuthedRequest,
    @Param('id', new ParseUUIDPipe()) batchId: string,
    @Body(new ZodValidationPipe(adminBatchRecallSchema)) body: { reason: string },
  ) {
    return this.trustService.recallBatch(req.adminAuth!.adminId, batchId, body.reason)
  }
}
