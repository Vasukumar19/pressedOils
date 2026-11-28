import { createHash, randomUUID } from 'node:crypto'
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { type AdminUploadPresignDto, UPLOAD_CONSTANTS } from '@pressedoils/shared'
import sharp, { type Metadata } from 'sharp'
import { env } from '../env'
import { PrismaService } from '../prisma/prisma.service'
import { sanitizeAssetFilename } from './admin-crypto.util'
import { UploadStorageService } from './storage.adapter'

export function detectMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 5) return null

  // PDF: %PDF-
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) {
    return 'application/pdf'
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png'
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp'
  }

  return null
}

@Injectable()
export class AdminUploadsService {
  private readonly logger = new Logger(AdminUploadsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: UploadStorageService,
  ) {}

  private toPromotedResponse(row: {
    id: string
    kind: string
    status: string
    public_url: string | null
    public_key: string | null
    responsive_urls: unknown
    sha256_hex: string | null
    alt_text: string | null
    width: number | null
    height: number | null
    sanitized_filename: string
  }) {
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      publicUrl: row.public_url!,
      publicKey: row.public_key!,
      responsiveUrls: row.kind === 'IMAGE' ? row.responsive_urls : null,
      sha256Hex: row.sha256_hex!,
      altText: row.kind === 'IMAGE' ? row.alt_text : null,
      width: row.kind === 'IMAGE' ? row.width : null,
      height: row.kind === 'IMAGE' ? row.height : null,
      sanitizedFilename: row.sanitized_filename,
    }
  }

  private async tryDeduplicatePromotedKey(
    publicKey: string,
    currentAsset: { id: string; quarantine_key: string },
  ) {
    const existing = await this.prisma.uploadAsset.findUnique({
      where: { public_key: publicKey },
    })
    if (
      !existing ||
      existing.id === currentAsset.id ||
      existing.status !== 'PROMOTED' ||
      !existing.public_url
    ) {
      return null
    }
    await this.storage.deleteObject(currentAsset.quarantine_key)
    await this.prisma.uploadAsset.delete({ where: { id: currentAsset.id } }).catch(() => undefined)
    return this.toPromotedResponse(existing)
  }

  private getMaxBytesForKind(kind: 'IMAGE' | 'LAB_PDF'): number {
    return kind === 'IMAGE' ? env.UPLOAD_MAX_IMAGE_BYTES : env.UPLOAD_MAX_PDF_BYTES
  }

  async createPresignedUpload(adminId: string, dto: AdminUploadPresignDto) {
    const maxBytes = this.getMaxBytesForKind(dto.kind)
    if (dto.sizeBytes > maxBytes) {
      throw new BadRequestException(`File exceeds ${maxBytes} bytes upload limit`)
    }

    const assetId = randomUUID()
    const cleanName = sanitizeAssetFilename(dto.filename)
    const quarantineKey = `quarantine/${assetId}-${cleanName}`

    await this.prisma.uploadAsset.create({
      data: {
        id: assetId,
        kind: dto.kind,
        status: 'QUARANTINED',
        quarantine_key: quarantineKey,
        alt_text: dto.kind === 'IMAGE' ? dto.altText!.trim() : null,
        sanitized_filename: cleanName,
        mime_type: dto.contentType,
        byte_size: dto.sizeBytes,
        uploaded_by_admin_id: adminId,
      },
    })

    const presigned = await this.storage.createPresignedQuarantineUpload({
      assetId,
      quarantineKey,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
    })

    return {
      assetId,
      quarantineKey,
      ...presigned,
    }
  }

  async saveLocalQuarantineBytes(assetId: string, body: Buffer) {
    const asset = await this.prisma.uploadAsset.findUnique({ where: { id: assetId } })
    if (!asset || asset.status !== 'QUARANTINED') {
      throw new NotFoundException('Quarantined upload asset not found')
    }
    const maxBytes = this.getMaxBytesForKind(asset.kind as 'IMAGE' | 'LAB_PDF')
    if (body.byteLength === 0 || body.byteLength > maxBytes) {
      throw new BadRequestException(`Upload body must be between 1 and ${maxBytes} bytes`)
    }
    await this.storage.writeLocalQuarantineBuffer(asset.quarantine_key, body)
    return { staged: true, bytes: body.byteLength }
  }

  async finaliseUpload(adminId: string, assetId: string) {
    const asset = await this.prisma.uploadAsset.findUnique({ where: { id: assetId } })
    if (!asset) {
      throw new NotFoundException('Upload asset not found')
    }
    if (asset.status === 'PROMOTED' && asset.public_url) {
      return {
        id: asset.id,
        kind: asset.kind,
        status: asset.status,
        publicUrl: asset.public_url,
        publicKey: asset.public_key,
        responsiveUrls: asset.responsive_urls,
        sha256Hex: asset.sha256_hex,
        altText: asset.alt_text,
        width: asset.width,
        height: asset.height,
        sanitizedFilename: asset.sanitized_filename,
      }
    }

    const kind = asset.kind as 'IMAGE' | 'LAB_PDF'
    const maxBytes = this.getMaxBytesForKind(kind)

    let rawBuffer: Buffer
    try {
      rawBuffer = await this.storage.readQuarantineBuffer(asset.quarantine_key, maxBytes)
    } catch (err) {
      await this.prisma.uploadAsset.update({
        where: { id: asset.id },
        data: { status: 'FAILED' },
      })
      throw new BadRequestException(err instanceof Error ? err.message : 'Quarantine read failed')
    }

    const detectedMime = detectMimeFromMagicBytes(rawBuffer)
    const allowed =
      kind === 'IMAGE'
        ? (UPLOAD_CONSTANTS.ALLOWED_IMAGE_MIMES as readonly string[])
        : (UPLOAD_CONSTANTS.ALLOWED_PDF_MIMES as readonly string[])

    if (!detectedMime || !allowed.includes(detectedMime)) {
      await this.storage.deleteObject(asset.quarantine_key)
      await this.prisma.uploadAsset.update({
        where: { id: asset.id },
        data: { status: 'FAILED' },
      })
      throw new BadRequestException(
        'Uploaded file failed magic-byte type verification and was rejected from quarantine.',
      )
    }

    if (kind === 'IMAGE') {
      return this.promoteVerifiedImage(adminId, asset, rawBuffer)
    }
    return this.promoteVerifiedPdf(adminId, asset, rawBuffer)
  }

  private async promoteVerifiedImage(
    adminId: string,
    asset: {
      id: string
      quarantine_key: string
      sanitized_filename: string
      alt_text: string | null
    },
    rawBuffer: Buffer,
  ) {
    let meta: Metadata
    try {
      meta = await sharp(rawBuffer, { limitInputPixels: 40_000_000 }).metadata()
    } catch {
      await this.storage.deleteObject(asset.quarantine_key)
      await this.prisma.uploadAsset.update({ where: { id: asset.id }, data: { status: 'FAILED' } })
      throw new BadRequestException('Invalid or corrupted image file')
    }

    if (!meta.width || !meta.height) {
      throw new BadRequestException('Could not determine image dimensions')
    }

    // Re-encode with sharp.rotate() (strips EXIF/GPS/IPTC/XMP) and produce responsive WebP sizes
    const primaryBuffer = await sharp(rawBuffer)
      .rotate()
      .resize({
        width: UPLOAD_CONSTANTS.MAX_IMAGE_WIDTH,
        height: UPLOAD_CONSTANTS.MAX_IMAGE_HEIGHT,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 84 })
      .toBuffer({ resolveWithObject: true })

    const sha256Hex = createHash('sha256').update(primaryBuffer.data).digest('hex')
    const primaryKey = `public/images/${sha256Hex}-${primaryBuffer.info.width}.webp`

    const existing = await this.tryDeduplicatePromotedKey(primaryKey, asset)
    if (existing) {
      return existing
    }

    await this.storage.putPublicObject({
      publicKey: primaryKey,
      body: primaryBuffer.data,
      contentType: 'image/webp',
    })

    const responsiveUrls: Record<string, string> = {}
    for (const targetWidth of UPLOAD_CONSTANTS.WEB_IMAGE_WIDTHS) {
      if (targetWidth < primaryBuffer.info.width) {
        const resized = await sharp(primaryBuffer.data)
          .resize({ width: targetWidth, withoutEnlargement: true })
          .webp({ quality: 82 })
          .toBuffer()
        const variantKey = `public/images/${sha256Hex}-${targetWidth}.webp`
        await this.storage.putPublicObject({
          publicKey: variantKey,
          body: resized,
          contentType: 'image/webp',
        })
        responsiveUrls[`w${targetWidth}`] = this.storage.buildPublicAssetUrl(variantKey)
      }
    }
    const publicUrl = this.storage.buildPublicAssetUrl(primaryKey)
    responsiveUrls.original = publicUrl

    await this.storage.deleteObject(asset.quarantine_key)

    const updated = await this.prisma.uploadAsset.update({
      where: { id: asset.id },
      data: {
        status: 'PROMOTED',
        public_key: primaryKey,
        public_url: publicUrl,
        responsive_urls: responsiveUrls,
        mime_type: 'image/webp',
        byte_size: primaryBuffer.info.size,
        sha256_hex: sha256Hex,
        width: primaryBuffer.info.width,
        height: primaryBuffer.info.height,
        promoted_at: new Date(),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        admin_id: adminId,
        action: 'PROMOTE_UPLOAD_IMAGE',
        entity: 'UploadAsset',
        entity_id: asset.id,
        after: {
          publicKey: primaryKey,
          sha256Hex,
          width: primaryBuffer.info.width,
          height: primaryBuffer.info.height,
        },
      },
    })

    return {
      id: updated.id,
      kind: updated.kind,
      status: updated.status,
      publicUrl: updated.public_url!,
      publicKey: updated.public_key!,
      responsiveUrls: updated.responsive_urls,
      sha256Hex: updated.sha256_hex!,
      altText: updated.alt_text,
      width: updated.width,
      height: updated.height,
      sanitizedFilename: updated.sanitized_filename,
    }
  }

  private async promoteVerifiedPdf(
    adminId: string,
    asset: {
      id: string
      quarantine_key: string
      sanitized_filename: string
    },
    rawBuffer: Buffer,
  ) {
    const sha256Hex = createHash('sha256').update(rawBuffer).digest('hex')
    const baseName = sanitizeAssetFilename(asset.sanitized_filename.replace(/\.pdf$/i, ''))
    const publicKey = `public/lab-reports/${sha256Hex}-${baseName}.pdf`

    const existing = await this.tryDeduplicatePromotedKey(publicKey, asset)
    if (existing) {
      return existing
    }

    await this.storage.putPublicObject({
      publicKey,
      body: rawBuffer,
      contentType: 'application/pdf',
      contentDisposition: `inline; filename="${baseName}.pdf"`,
    })
    const publicUrl = this.storage.buildPublicAssetUrl(publicKey)
    await this.storage.deleteObject(asset.quarantine_key)

    const updated = await this.prisma.uploadAsset.update({
      where: { id: asset.id },
      data: {
        status: 'PROMOTED',
        public_key: publicKey,
        public_url: publicUrl,
        mime_type: 'application/pdf',
        byte_size: rawBuffer.byteLength,
        sha256_hex: sha256Hex,
        promoted_at: new Date(),
      },
    })

    await this.prisma.auditLog.create({
      data: {
        admin_id: adminId,
        action: 'PROMOTE_UPLOAD_LAB_PDF',
        entity: 'UploadAsset',
        entity_id: asset.id,
        after: { publicKey, sha256Hex, byteSize: rawBuffer.byteLength },
      },
    })

    return {
      id: updated.id,
      kind: updated.kind,
      status: updated.status,
      publicUrl: updated.public_url!,
      publicKey: updated.public_key!,
      responsiveUrls: null,
      sha256Hex: updated.sha256_hex!,
      altText: null,
      width: null,
      height: null,
      sanitizedFilename: updated.sanitized_filename,
    }
  }

  /**
   * Daily orphan upload cleanup job (`sched-orphan-uploads-daily`):
   * Deletes expired quarantine objects and promoted assets unreferenced by any ProductImage or Batch.
   */
  async cleanupOrphanedUploads(olderThanHours: number = UPLOAD_CONSTANTS.ORPHAN_RETENTION_HOURS) {
    const cutoff = new Date(Date.now() - olderThanHours * 3_600_000)

    const candidates = await this.prisma.uploadAsset.findMany({
      where: {
        created_at: { lte: cutoff },
        product_images: { none: {} },
        batches: { none: {} },
      },
      take: 200,
    })

    let deletedCount = 0
    for (const asset of candidates) {
      await this.storage.deleteObject(asset.quarantine_key)
      if (asset.public_key) {
        await this.storage.deleteObject(asset.public_key)
      }
      await this.prisma.uploadAsset.delete({ where: { id: asset.id } })
      deletedCount += 1
    }

    if (deletedCount > 0) {
      this.logger.log({ event: 'ORPHAN_UPLOADS_CLEANED', deletedCount })
    }

    return { deletedCount }
  }
}
