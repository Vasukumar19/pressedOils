import { isIP } from 'node:net'

function parseIpv4ToBigInt(ip: string): bigint | null {
  if (isIP(ip) !== 4) return null
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return null
  return parts.reduce((acc, part) => (acc << 8n) + BigInt(part), 0n)
}

function expandIpv6ToBigInt(ip: string): bigint | null {
  if (isIP(ip) !== 6) return null
  let normalized = ip.toLowerCase()
  const zoneIdx = normalized.indexOf('%')
  if (zoneIdx !== -1) {
    normalized = normalized.slice(0, zoneIdx)
  }

  // Handle IPv4-mapped IPv6 tail like ::ffff:127.0.0.1
  const lastColon = normalized.lastIndexOf(':')
  const tail = normalized.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = parseIpv4ToBigInt(tail)
    if (v4 === null) return null
    const high = ((v4 >> 16n) & 0xffffn).toString(16)
    const low = (v4 & 0xffffn).toString(16)
    normalized = `${normalized.slice(0, lastColon + 1)}${high}:${low}`
  }

  const halves = normalized.split('::')
  if (halves.length > 2) return null

  const left = halves[0] ? halves[0].split(':').filter(Boolean) : []
  const right = halves[1] ? halves[1].split(':').filter(Boolean) : []
  const missing = 8 - (left.length + right.length)
  if (halves.length === 1 && missing !== 0) return null
  if (halves.length === 2 && missing < 0) return null

  const groups = [...left, ...Array<string>(missing).fill('0'), ...right]
  if (groups.length !== 8) return null

  let value = 0n
  for (const group of groups) {
    const num = Number.parseInt(group, 16)
    if (Number.isNaN(num) || num < 0 || num > 0xffff) return null
    value = (value << 16n) + BigInt(num)
  }
  return value
}

export interface ParsedCidr {
  raw: string
  family: 4 | 6
  network: bigint
  maskBits: number
}

export function parseCidrEntry(rawInput: string): ParsedCidr | null {
  const raw = rawInput.trim()
  if (!raw) return null
  const slashIdx = raw.indexOf('/')
  const ipPart = slashIdx === -1 ? raw : raw.slice(0, slashIdx).trim()
  const prefixPart = slashIdx === -1 ? null : raw.slice(slashIdx + 1).trim()

  const family = isIP(ipPart)
  if (family !== 4 && family !== 6) return null

  const maxBits = family === 4 ? 32 : 128
  let maskBits = maxBits
  if (prefixPart !== null) {
    if (!/^\d+$/.test(prefixPart)) return null
    maskBits = Number(prefixPart)
    if (!Number.isInteger(maskBits) || maskBits < 0 || maskBits > maxBits) return null
  }

  const addr = family === 4 ? parseIpv4ToBigInt(ipPart) : expandIpv6ToBigInt(ipPart)
  if (addr === null) return null

  const shift = BigInt(maxBits - maskBits)
  const network = shift === 0n ? addr : (addr >> shift) << shift

  return { raw, family, network, maskBits }
}

export function isValidIpOrCidr(raw: string): boolean {
  return parseCidrEntry(raw) !== null
}

export function ipMatchesCidrList(clientIpRaw: string, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) return true
  const cleanIp = clientIpRaw.trim().replace(/^::ffff:/i, '')
  const family = isIP(cleanIp)
  if (family !== 4 && family !== 6) return false

  const clientVal = family === 4 ? parseIpv4ToBigInt(cleanIp) : expandIpv6ToBigInt(cleanIp)
  if (clientVal === null) return false

  for (const entry of allowlist) {
    const parsed = parseCidrEntry(entry)
    if (!parsed) continue
    if (parsed.family !== family) continue
    const maxBits = family === 4 ? 32 : 128
    const shift = BigInt(maxBits - parsed.maskBits)
    const maskedClient = shift === 0n ? clientVal : (clientVal >> shift) << shift
    if (maskedClient === parsed.network) {
      return true
    }
  }
  return false
}
