import { Controller, Get, Param, Query, Req, Res } from '@nestjs/common'
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import {
  batchLookupQuerySchema,
  type BatchLookupQueryDto,
  publicProductReviewsQuerySchema,
  type PublicBatchLookupResponseDto,
  type PublicProductReviewsResponseDto,
  slugSchema,
} from '@pressedoils/shared'
import type { Request, Response } from 'express'
import { getRealClientIp } from '../common/client-ip'
import { ZodValidationPipe } from '../common/zod-validation.pipe'
import { TrustService } from './trust.service'

@ApiTags('trust')
@Controller()
export class TrustController {
  constructor(private readonly trustService: TrustService) {}

  @Get('batches/lookup')
  @SkipThrottle()
  @ApiOperation({
    summary: 'Public batch traceability lookup across current and historical published batches',
  })
  @ApiQuery({ name: 'batchNo', required: true, type: String })
  @ApiResponse({ status: 200, description: 'Batch traceability record returned cleanly' })
  @ApiResponse({ status: 404, description: 'Unknown or unpublished batch returns uniform 404' })
  async lookupBatch(
    @Query(new ZodValidationPipe(batchLookupQuerySchema)) query: BatchLookupQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PublicBatchLookupResponseDto> {
    res.setHeader('Cache-Control', 'no-store')
    return this.trustService.lookupBatchPublic(query, getRealClientIp(req))
  }

  @Get('products/:slug/reviews')
  @SkipThrottle()
  @ApiOperation({ summary: 'List published verified-buyer reviews and rating aggregate' })
  @ApiParam({ name: 'slug', type: String })
  async getProductReviews(
    @Param('slug', new ZodValidationPipe(slugSchema)) slug: string,
    @Query(new ZodValidationPipe(publicProductReviewsQuerySchema))
    query: { page: number; pageSize: number },
    @Res({ passthrough: true }) res: Response,
  ): Promise<PublicProductReviewsResponseDto> {
    res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=15')
    return this.trustService.getPublicProductReviews(slug, query.page, query.pageSize)
  }
}
