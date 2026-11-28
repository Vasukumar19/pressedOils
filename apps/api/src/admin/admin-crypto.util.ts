import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { hash as argon2Hash, verify as argon2Verify, Algorithm } from '@node-rs/argon2'
import { ADMIN_SESSION_CONSTANTS, isProductionRuntime } from '@pressedoils/shared'
import { env } from '../env'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const BACKUP_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const DEV_TOTP_KEY_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const DEV_INVITE_SECRET = 'dev-only-admin-invite-hmac-not-for-prod-12345'
const DEV_SESSION_SECRET = 'dev-only-admin-session-hmac-not-for-prod-12345'

function isProd(): boolean {
  return isProductionRuntime({
    APP_ENV: env.APP_ENV,
    IS_PRODUCTION_DB: env.IS_PRODUCTION_DB,
  })
}

export function getAdminSessionSecret(): string {
  if (isProd()) {
    if (!env.ADMIN_SESSION_HMAC_SECRET) {
      throw new Error('ADMIN_SESSION_HMAC_SECRET is required in production')
    }
    return env.ADMIN_SESSION_HMAC_SECRET
  }
  return env.ADMIN_SESSION_HMAC_SECRET ?? env.CART_SESSION_SECRET ?? DEV_SESSION_SECRET
}

export function getAdminInviteSecret(): string {
  if (isProd()) {
    if (!env.ADMIN_INVITE_HMAC_SECRET) {
      throw new Error('ADMIN_INVITE_HMAC_SECRET is required in production')
    }
    return env.ADMIN_INVITE_HMAC_SECRET
  }
  return env.ADMIN_INVITE_HMAC_SECRET ?? env.ADMIN_SESSION_HMAC_SECRET ?? DEV_INVITE_SECRET
}

function getTotpEncryptionKey(): Buffer {
  const hex = isProd()
    ? env.ADMIN_TOTP_ENCRYPTION_KEY
    : (env.ADMIN_TOTP_ENCRYPTION_KEY ?? DEV_TOTP_KEY_HEX)
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error('ADMIN_TOTP_ENCRYPTION_KEY must be a 64-char hex string')
  }
  return Buffer.from(hex, 'hex')
}

export async function hashAdminPassword(plain: string): Promise<string> {
  return argon2Hash(plain, {
    algorithm: Algorithm.Argon2id,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
  })
}

export async function verifyAdminPassword(hashValue: string, plain: string): Promise<boolean> {
  try {
    return await argon2Verify(hashValue, plain)
  } catch {
    return false
  }
}

export function encryptTotpSecret(base32Secret: string): string {
  const key = getTotpEncryptionKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(base32Secret, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

export function decryptTotpSecret(encoded: string): string {
  const parts = encoded.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted TOTP payload format')
  }
  const [, ivHex, tagHex, dataHex] = parts
  const key = getTotpEncryptionKey()
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex!, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex!, 'hex'))
  const plain = Buffer.concat([decipher.update(Buffer.from(dataHex!, 'hex')), decipher.final()])
  return plain.toString('utf8')
}

export function generateRandomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function hmacDigestHex(secret: string, namespace: string, raw: string): string {
  return createHmac('sha256', secret).update(`${namespace}:${raw.trim()}`).digest('hex')
}

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let output = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]
  }
  return output
}

export function base32Decode(input: string): Buffer {
  const clean = input
    .replace(/=+$/g, '')
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '')
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx === -1) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

export function generateTotpSecretBase32(): string {
  return base32Encode(randomBytes(20))
}

export function buildOtpAuthUri(input: {
  email: string
  secretBase32: string
  issuer?: string
}): string {
  const issuer = input.issuer ?? 'PressedOils Admin'
  const label = `${issuer}:${input.email}`
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${encodeURIComponent(input.secretBase32)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`
}

export function computeHotpForStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32)
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step), 0)
  const hmac = createHmac('sha1', key).update(counter).digest()
  const offset = hmac[hmac.length - 1]! & 0x0f
  const binCode =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff)
  return String(binCode % 1_000_000).padStart(6, '0')
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code across [-1, 0, +1] 30s steps while enforcing
 * strict monotonic replay protection (`matchedStep > lastUsedStep`).
 */
export function verifyTotpCodeWithReplayGuard(input: {
  secretBase32: string
  code: string
  lastUsedStep: number | null
  nowMs?: number
}): { valid: boolean; matchedStep: number | null } {
  const clean = input.code.trim()
  if (!/^\d{6}$/.test(clean)) {
    return { valid: false, matchedStep: null }
  }
  const currentStep = Math.floor((input.nowMs ?? Date.now()) / 30_000)

  for (const delta of [-1, 0, 1]) {
    const candidateStep = currentStep + delta
    if (input.lastUsedStep !== null && candidateStep <= input.lastUsedStep) {
      continue
    }
    const expected = computeHotpForStep(input.secretBase32, candidateStep)
    const a = Buffer.from(expected, 'utf8')
    const b = Buffer.from(clean, 'utf8')
    if (a.length === b.length && timingSafeEqual(a, b)) {
      return { valid: true, matchedStep: candidateStep }
    }
  }

  return { valid: false, matchedStep: null }
}

export function generateBackupRecoveryCodes(
  count = ADMIN_SESSION_CONSTANTS.BACKUP_CODE_COUNT,
): string[] {
  const codes: string[] = []
  for (let i = 0; i < count; i += 1) {
    const bytes = randomBytes(8)
    let raw = ''
    for (let j = 0; j < 8; j += 1) {
      raw += BACKUP_ALPHABET[bytes[j]! % BACKUP_ALPHABET.length]
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`)
  }
  return codes
}

export function normalizeBackupCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
}

export function hashBackupCode(rawCode: string): string {
  return hmacDigestHex(getAdminSessionSecret(), 'admin-backup', normalizeBackupCode(rawCode))
}

export function sanitizeAssetFilename(filename: string): string {
  const base = Array.from(filename.split(/[/\\]/).pop() ?? '')
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code >= 32 && code !== 127
    })
    .join('')
    .trim()
    .toLowerCase()
  const cleaned = base.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned.slice(0, 120) || 'asset'
}
