import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common'
import { ApiExcludeController } from '@nestjs/swagger'
import { SkipThrottle } from '@nestjs/throttler'
import { isProductionRuntime } from '@pressedoils/shared'
import type { Response } from 'express'
import { env } from '../env'
import { UploadStorageService } from './storage.adapter'

/**
 * Dev/staging-only local asset server serving promoted files from `.local-uploads/public/*`.
 * Serves PDFs with X-Content-Type-Options: nosniff + Content-Security-Policy: sandbox.
 * Refuses execution in production runtime (where real S3/R2 cookie-less CDN serves public keys).
 */
@ApiExcludeController()
@Controller('assets/public')
export class AssetsPublicController {
  constructor(private readonly storage: UploadStorageService) {}

  @Get('*path')
  @SkipThrottle()
  async servePublicAsset(@Param('path') subpath: string | string[], @Res() res: Response) {
    if (isProductionRuntime({ APP_ENV: env.APP_ENV, IS_PRODUCTION_DB: env.IS_PRODUCTION_DB })) {
      throw new NotFoundException()
    }
    const normalized = Array.isArray(subpath) ? subpath.join('/') : subpath
    const clean = normalized.replace(/^\/+/, '')
    if (!clean || clean.includes('..') || clean.includes('\0')) {
      throw new NotFoundException()
    }
    const publicKey = clean.startsWith('public/') ? clean : `public/${clean}`
    const data = await this.storage.readLocalPublicAsset(publicKey)
    if (!data) {
      throw new NotFoundException()
    }

    const isPdf = clean.toLowerCase().endsWith('.pdf')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.setHeader('X-Robots-Tag', 'noindex')
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    if (isPdf) {
      res.setHeader('Content-Type', 'application/pdf')
      res.setHeader('Content-Security-Policy', 'sandbox')
    } else if (clean.toLowerCase().endsWith('.webp')) {
      res.setHeader('Content-Type', 'image/webp')
    }
    res.send(data)
  }
}
