import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common'
import type { Request } from 'express'
import { env } from '../env'

function extractOrigin(raw: string | undefined): string | null {
  if (!raw) return null
  try {
    return new URL(raw.trim()).origin.toLowerCase()
  } catch {
    return null
  }
}

export function isAllowedCsrfOrigin(input: {
  originHeader: string | undefined
  refererHeader: string | undefined
  hasSessionCookie: boolean
  allowedOrigins: readonly string[]
}): boolean {
  const candidate = extractOrigin(input.originHeader) ?? extractOrigin(input.refererHeader)
  if (!candidate) {
    // Allow headerless API calls ONLY when no browser session cookie is attached;
    // any cookie-bearing state-changing call MUST present an allowlisted Origin/Referer.
    return !input.hasSessionCookie
  }

  return input.allowedOrigins.some((allowed) => {
    const normalized = extractOrigin(allowed)
    return normalized !== null && normalized === candidate
  })
}

export function getAllowedFrontendOrigins(): string[] {
  const origins = [...env.CORS_ORIGINS]
  if (env.STOREFRONT_URL) {
    origins.push(env.STOREFRONT_URL)
  }
  return Array.from(new Set(origins))
}

/**
 * Enforces CSRF protection (double-layered with SameSite=Lax) on state-changing
 * cookie-authenticated / auth routes via Origin / Referer verification.
 */
@Injectable()
export class CsrfOriginGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>()
    const method = req.method.toUpperCase()
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const refererHeader = typeof req.headers.referer === 'string' ? req.headers.referer : undefined
    const cookieHeader = typeof req.headers.cookie === 'string' ? req.headers.cookie : ''
    const hasSessionCookie = cookieHeader.includes('__Host-pressedoils_session=')

    if (
      !isAllowedCsrfOrigin({
        originHeader,
        refererHeader,
        hasSessionCookie,
        allowedOrigins: getAllowedFrontendOrigins(),
      })
    ) {
      throw new ForbiddenException('Request blocked by CSRF origin check')
    }

    return true
  }
}
