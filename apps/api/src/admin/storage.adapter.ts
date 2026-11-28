import { createHash, createHmac } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { isProductionRuntime } from '@pressedoils/shared'
import { env } from '../env'

export interface PresignedUploadTarget {
  method: 'PUT'
  uploadUrl: string
  headers: Record<string, string>
  storageProvider: 's3' | 'local'
}

export interface StorageAdapter {
  readonly providerName: 's3' | 'local'
  createPresignedQuarantineUpload(input: {
    assetId: string
    quarantineKey: string
    contentType: string
    sizeBytes: number
  }): Promise<PresignedUploadTarget>
  readQuarantineBuffer(quarantineKey: string, maxBytes: number): Promise<Buffer>
  putPublicObject(input: {
    publicKey: string
    body: Buffer
    contentType: string
    contentDisposition?: string
  }): Promise<void>
  deleteObject(key: string): Promise<void>
  buildPublicAssetUrl(publicKey: string): string
}

function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest()
}

function encodeS3Path(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

@Injectable()
export class UploadStorageService implements StorageAdapter {
  private readonly rootDir: string

  constructor() {
    this.rootDir = resolve(process.cwd(), env.LOCAL_UPLOAD_DIR ?? '.local-uploads')
  }

  get providerName(): 's3' | 'local' {
    if (
      isProductionRuntime({ APP_ENV: env.APP_ENV, IS_PRODUCTION_DB: env.IS_PRODUCTION_DB }) &&
      env.UPLOAD_STORAGE_PROVIDER === 'local'
    ) {
      throw new ServiceUnavailableException('Local upload storage cannot run in production')
    }
    return env.UPLOAD_STORAGE_PROVIDER
  }

  private resolveSafeLocalPath(key: string): string {
    const cleaned = key.replace(/^\/+/, '').replace(/\\/g, '/')
    if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) {
      throw new ServiceUnavailableException('Invalid asset storage key')
    }
    const target = resolve(this.rootDir, cleaned)
    if (!target.startsWith(this.rootDir + sep)) {
      throw new ServiceUnavailableException('Asset path escapes storage root')
    }
    return target
  }

  async writeLocalQuarantineBuffer(quarantineKey: string, data: Buffer): Promise<void> {
    if (this.providerName !== 'local') {
      throw new ServiceUnavailableException('Local upload endpoint is disabled for S3 storage')
    }
    const path = this.resolveSafeLocalPath(quarantineKey)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, data)
  }

  async readLocalPublicAsset(publicKey: string): Promise<Buffer | null> {
    if (this.providerName !== 'local') {
      return null
    }
    const path = this.resolveSafeLocalPath(publicKey)
    try {
      return await readFile(path)
    } catch {
      return null
    }
  }

  private signS3Request(input: {
    method: 'GET' | 'PUT' | 'DELETE'
    key: string
    expiresSeconds?: number
    headers?: Record<string, string>
    payloadHash?: string
  }): { url: string; headers: Record<string, string> } {
    const bucket = env.S3_BUCKET
    const accessKey = env.S3_ACCESS_KEY_ID
    const secretKey = env.S3_SECRET_ACCESS_KEY
    const region = env.S3_REGION || 'auto'
    if (!bucket || !accessKey || !secretKey) {
      throw new ServiceUnavailableException('Object storage credentials are not configured')
    }

    const endpoint = env.S3_ENDPOINT
      ? new URL(env.S3_ENDPOINT)
      : new URL(`https://${bucket}.s3.${region}.amazonaws.com`)

    const usePathStyle = Boolean(env.S3_ENDPOINT)
    const objectPath = usePathStyle
      ? `/${encodeURIComponent(bucket)}/${encodeS3Path(input.key)}`
      : `/${encodeS3Path(input.key)}`

    const now = new Date()
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`
    const payloadHash = input.payloadHash ?? 'UNSIGNED-PAYLOAD'

    if (input.expiresSeconds !== undefined) {
      const query = new URLSearchParams([
        ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
        ['X-Amz-Credential', `${accessKey}/${credentialScope}`],
        ['X-Amz-Date', amzDate],
        ['X-Amz-Expires', String(input.expiresSeconds)],
        ['X-Amz-SignedHeaders', 'host'],
      ])
      query.sort()
      const canonicalQuery = query.toString()
      const canonicalRequest = [
        input.method,
        objectPath,
        canonicalQuery,
        `host:${endpoint.host}\n`,
        'host',
        'UNSIGNED-PAYLOAD',
      ].join('\n')

      const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        credentialScope,
        sha256Hex(canonicalRequest),
      ].join('\n')

      const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp)
      const kRegion = hmacSha256(kDate, region)
      const kService = hmacSha256(kRegion, 's3')
      const kSigning = hmacSha256(kService, 'aws4_request')
      const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

      return {
        url: `${endpoint.origin}${objectPath}?${canonicalQuery}&X-Amz-Signature=${signature}`,
        headers: {},
      }
    }

    const signedHeadersMap: Record<string, string> = {
      host: endpoint.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
    }
    for (const [k, v] of Object.entries(input.headers ?? {})) {
      signedHeadersMap[k.toLowerCase()] = v
    }

    const headerKeys = Object.keys(signedHeadersMap).sort()
    const canonicalHeaders = headerKeys.map((k) => `${k}:${signedHeadersMap[k]}\n`).join('')
    const signedHeaders = headerKeys.join(';')

    const canonicalRequest = [
      input.method,
      objectPath,
      '',
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n')

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join('\n')

    const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp)
    const kRegion = hmacSha256(kDate, region)
    const kService = hmacSha256(kRegion, 's3')
    const kSigning = hmacSha256(kService, 'aws4_request')
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex')

    return {
      url: `${endpoint.origin}${objectPath}`,
      headers: {
        ...signedHeadersMap,
        Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      },
    }
  }

  async createPresignedQuarantineUpload(input: {
    assetId: string
    quarantineKey: string
    contentType: string
    sizeBytes: number
  }): Promise<PresignedUploadTarget> {
    if (this.providerName === 'local') {
      return {
        method: 'PUT',
        uploadUrl: `/api/admin/uploads/${input.assetId}/quarantine`,
        headers: { 'Content-Type': input.contentType },
        storageProvider: 'local',
      }
    }

    const signed = this.signS3Request({
      method: 'PUT',
      key: input.quarantineKey,
      expiresSeconds: 300,
    })

    return {
      method: 'PUT',
      uploadUrl: signed.url,
      headers: { 'Content-Type': input.contentType },
      storageProvider: 's3',
    }
  }

  async readQuarantineBuffer(quarantineKey: string, maxBytes: number): Promise<Buffer> {
    if (this.providerName === 'local') {
      const path = this.resolveSafeLocalPath(quarantineKey)
      const info = await stat(path).catch(() => null)
      if (!info || !info.isFile()) {
        throw new ServiceUnavailableException('Quarantined upload file missing')
      }
      if (info.size > maxBytes) {
        throw new ServiceUnavailableException('Uploaded file exceeds maximum allowed byte limit')
      }
      const buf = await readFile(path)
      if (buf.byteLength > maxBytes) {
        throw new ServiceUnavailableException('Uploaded file exceeds maximum allowed byte limit')
      }
      return buf
    }

    const signed = this.signS3Request({
      method: 'GET',
      key: quarantineKey,
      payloadHash: 'UNSIGNED-PAYLOAD',
    })
    const res = await fetch(signed.url, {
      method: 'GET',
      headers: signed.headers,
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      throw new ServiceUnavailableException(`Failed to fetch quarantined asset (${res.status})`)
    }
    const declaredLength = Number(res.headers.get('content-length') ?? '0')
    if (declaredLength > maxBytes) {
      throw new ServiceUnavailableException('Uploaded file exceeds maximum allowed byte limit')
    }
    const arrayBuf = await res.arrayBuffer()
    const buf = Buffer.from(arrayBuf)
    if (buf.byteLength > maxBytes) {
      throw new ServiceUnavailableException('Uploaded file exceeds maximum allowed byte limit')
    }
    return buf
  }

  async putPublicObject(input: {
    publicKey: string
    body: Buffer
    contentType: string
    contentDisposition?: string
  }): Promise<void> {
    if (this.providerName === 'local') {
      const path = this.resolveSafeLocalPath(input.publicKey)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, input.body)
      return
    }

    const payloadHash = sha256Hex(input.body)
    const headers: Record<string, string> = {
      'content-type': input.contentType,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    }
    if (input.contentDisposition) {
      headers['content-disposition'] = input.contentDisposition
    }

    const signed = this.signS3Request({
      method: 'PUT',
      key: input.publicKey,
      headers,
      payloadHash,
    })

    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: new Uint8Array(input.body),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      throw new ServiceUnavailableException(`Failed to promote public asset (${res.status})`)
    }
  }

  async deleteObject(key: string): Promise<void> {
    if (this.providerName === 'local') {
      const path = this.resolveSafeLocalPath(key)
      await rm(path, { force: true }).catch(() => undefined)
      return
    }

    const signed = this.signS3Request({
      method: 'DELETE',
      key,
      payloadHash: 'UNSIGNED-PAYLOAD',
    })
    await fetch(signed.url, {
      method: 'DELETE',
      headers: signed.headers,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined)
  }

  buildPublicAssetUrl(publicKey: string): string {
    const cleanKey = publicKey.replace(/^\/+/, '')
    if (this.providerName === 's3') {
      const origin = env.ASSET_CDN_ORIGIN
      if (!origin) {
        throw new ServiceUnavailableException('ASSET_CDN_ORIGIN is required for S3 asset URLs')
      }
      return `${origin}/${cleanKey}`
    }
    const apiOrigin = `http://localhost:${env.PORT}`
    const relKey = cleanKey.replace(/^public\//, '')
    return `${apiOrigin}/api/assets/public/${relKey}`
  }
}
