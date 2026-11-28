export const CURRENCY = 'INR' as const
export const RESERVATION_TTL_MINUTES = 15 as const
export const RESERVATION_GRACE_MINUTES = 2 as const
export const IDEMPOTENCY_TTL_HOURS = 24 as const
export const PICKUP_CODE_MAX_ATTEMPTS = 5 as const
export const MAX_ONLINE_PAYMENT_FAILED_ATTEMPTS = 5 as const
export const DEFAULT_MAX_QTY_PER_VARIANT = 10 as const
export const DEFAULT_PAGE_SIZE = 12 as const
export const MAX_PAGE_SIZE = 24 as const
export const SIZE_LABELS = ['500 ml', '1 L', '5 L'] as const
export type SizeLabel = (typeof SIZE_LABELS)[number]

/**
 * 32-character unambiguous uppercase alphabet for customer order numbers
 * (excludes lookalike characters 0, O, 1, I).
 */
export const ORDER_NUMBER_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ' as const

export const INDIA_TIMEZONE = 'Asia/Kolkata' as const
export const PLACEHOLDER_PATH_PREFIX = '/placeholders/' as const

export const SETTING_KEYS = {
  FREE_SHIPPING_THRESHOLD_PAISE: 'free_shipping_threshold_paise',
  FREE_SHIPPING_CONFIG: 'free_shipping_config',
  DEFAULT_SHIPPING_PAISE: 'default_shipping_paise',
  GST_CONFIG: 'gst_config',
  TAX_DISPLAY_CONFIG: 'tax_display_config',
  STORE_PICKUP_CONFIG: 'store_pickup_config',
  COD_CONFIG: 'cod_config',
  LEGAL_PAGES_CONFIG: 'legal_pages_config',
  AUTO_CONFIRM_PAID_ORDERS: 'auto_confirm_paid_orders',
  STORE_INFO: 'store_info',
  REQUIRE_LAB_REPORT_FOR_ACTIVATION: 'require_lab_report_for_activation',
  DPDP_RETENTION_CONFIG: 'dpdp_retention_config',
} as const

export const CART_RATE_LIMITS = {
  SESSION_PER_MIN: 60,
  IP_PER_MIN: 300,
  INVALID_COUPON_LIMIT: 10,
  INVALID_COUPON_WINDOW_SECONDS: 15 * 60,
} as const

export const CHECKOUT_RATE_LIMITS = {
  SESSION_PER_MIN: 12,
  IP_PER_MIN: 30,
  VERIFY_PER_MIN: 20,
} as const

export const TEMP_ADMIN_RATE_LIMITS = {
  IP_PER_MIN: 20,
} as const

export const OTP_CONSTANTS = {
  LENGTH: 6,
  TTL_MINUTES: 5,
  VERIFICATION_TOKEN_TTL_MINUTES: 15,
  MAX_ATTEMPTS: 5,
  RESEND_COOLDOWN_SECONDS: 45,
  PHONE_PER_HOUR: 3,
  SESSION_PER_HOUR: 5,
  IP_PER_HOUR: 10,
  CAPTCHA_TRIGGER_SENDS: 2,
  PICKUP_CODE_REISSUE_MAX: 3,
  PICKUP_CODE_REISSUE_COOLDOWN_SECONDS: 120,
} as const

export const OTP_PURPOSE = {
  COD_CHECKOUT: 'COD_CHECKOUT',
  ACCOUNT_LOGIN: 'ACCOUNT_LOGIN',
  ORDER_TRACKING: 'ORDER_TRACKING',
  PICKUP_CODE_REISSUE: 'PICKUP_CODE_REISSUE',
  DPDP_EXPORT: 'DPDP_EXPORT',
  DPDP_DELETE: 'DPDP_DELETE',
} as const

export type OtpPurpose = (typeof OTP_PURPOSE)[keyof typeof OTP_PURPOSE]

export const CUSTOMER_SESSION_CONSTANTS = {
  COOKIE_NAME: '__Host-pressedoils_session',
  SLIDING_TTL_DAYS: 7,
  ABSOLUTE_MAX_DAYS: 30,
  SLIDING_REFRESH_THRESHOLD_HOURS: 1,
} as const

export const TRACK_RATE_LIMITS = {
  ATTEMPTS_PER_WINDOW: 10,
  WINDOW_SECONDS: 15 * 60,
  CAPTCHA_TRIGGER_FAILS: 3,
  TRACKING_TOKEN_TTL_DAYS: 30,
} as const

export const DPDP_DEFAULTS = {
  RETENTION_DAYS: 2920,
} as const

export const REVIEW_CONSTANTS = {
  ELIGIBLE_DAYS_AFTER_DELIVERY: 90,
  EDIT_WINDOW_DAYS: 14,
  MIN_RATING: 1,
  MAX_RATING: 5,
  MIN_BODY_LENGTH: 10,
  MAX_BODY_LENGTH: 1500,
  MAX_REPLY_LENGTH: 1000,
  MIN_AUTHOR_LENGTH: 2,
  MAX_AUTHOR_LENGTH: 50,
} as const

const REVIEW_PROFANITY_PATTERNS: readonly RegExp[] = [
  /\b(fuck|shit|bitch|bastard|asshole|cunt|dickhead|chutiya|madarchod|behenchod|bhosdike|harami|kamina|gandu)\b/i,
]

/**
 * Formats customer full name into First name + Last initial (e.g. "Ananya Sharma" -> "Ananya S.").
 * Single-word names remain as-is cleanly clamped to MAX_AUTHOR_LENGTH.
 */
export function formatDefaultReviewerName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'Verified Customer'
  const first = parts[0]!
  if (parts.length === 1) return first.slice(0, REVIEW_CONSTANTS.MAX_AUTHOR_LENGTH)
  const lastInitial = parts[parts.length - 1]!.charAt(0).toUpperCase()
  return `${first} ${lastInitial}.`.slice(0, REVIEW_CONSTANTS.MAX_AUTHOR_LENGTH)
}

/**
 * Scans submitted review content for links, phone numbers/emails, or profanity.
 * Matched reviews are placed on automatic HOLD for Owner inspection rather than rejected.
 */
export function detectReviewAutoHoldReasons(
  text: string,
  displayName?: string,
): Array<'LINK_DETECTED' | 'CONTACT_DETAILS' | 'PROFANITY'> {
  const combined = `${text} ${displayName ?? ''}`.trim()
  const reasons: Array<'LINK_DETECTED' | 'CONTACT_DETAILS' | 'PROFANITY'> = []

  if (
    /(https?:\/\/|www\.|[a-z0-9-]+\.(com|in|co\.in|net|org|io|shop|store|xyz)\b)/i.test(combined)
  ) {
    reasons.push('LINK_DETECTED')
  }

  const digitsOnly = combined.replace(/[\s\-().+]/g, '')
  const hasPhone =
    /(?:\+?91)?[6-9]\d{9}/.test(digitsOnly) || /\b\d[\d\s\-().]{7,}\d\b/.test(combined)
  const hasEmail = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(combined)
  if (hasPhone || hasEmail) {
    reasons.push('CONTACT_DETAILS')
  }

  if (REVIEW_PROFANITY_PATTERNS.some((rx) => rx.test(combined))) {
    reasons.push('PROFANITY')
  }

  return reasons
}

const BATCH_CHECK_ALPHABET = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ'

/**
 * Computes a deterministic weighted mod-34 check character (excluding confusing I/O)
 * so new mill batches can embed typo-detection check digits (e.g. PO-GND-2611A-7).
 */
export function computeBatchCheckChar(coreCode: string): string {
  const clean = coreCode.toUpperCase().replace(/[^A-Z0-9]/g, '')
  let sum = 0
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i)
    const val = code >= 48 && code <= 57 ? code - 48 : code - 55
    sum += val * ((i % 7) + 1)
  }
  return BATCH_CHECK_ALPHABET[sum % BATCH_CHECK_ALPHABET.length]!
}

export function appendBatchCheckChar(coreBatchNo: string): string {
  const normalized = coreBatchNo.trim().toUpperCase()
  return `${normalized}-${computeBatchCheckChar(normalized)}`
}

export function hasValidBatchCheckChar(fullBatchNo: string): boolean {
  const clean = fullBatchNo.trim().toUpperCase()
  const idx = clean.lastIndexOf('-')
  if (idx <= 0 || idx >= clean.length - 1) return false
  const prefix = clean.slice(0, idx)
  const suffix = clean.slice(idx + 1)
  if (suffix.length !== 1) return false
  return computeBatchCheckChar(prefix) === suffix
}

export const ADMIN_SESSION_CONSTANTS = {
  COOKIE_NAME: '__Host-pressedoils_admin_session',
  DEFAULT_IDLE_MINUTES: 4 * 60,
  DEFAULT_ABSOLUTE_HOURS: 12,
  DEFAULT_STEP_UP_MINUTES: 10,
  MAX_FAILED_LOGIN_ATTEMPTS: 5,
  BACKUP_CODE_COUNT: 10,
  MIN_PASSWORD_LENGTH: 12,
  OWNER_INVITE_TTL_HOURS: 24,
  STAFF_INVITE_TTL_HOURS: 48,
} as const

export const UPLOAD_CONSTANTS = {
  DEFAULT_MAX_IMAGE_BYTES: 5 * 1024 * 1024,
  DEFAULT_MAX_PDF_BYTES: 10 * 1024 * 1024,
  MAX_IMAGE_WIDTH: 2400,
  MAX_IMAGE_HEIGHT: 2400,
  WEB_IMAGE_WIDTHS: [800, 1600] as const,
  ORPHAN_RETENTION_HOURS: 24,
  ALLOWED_IMAGE_MIMES: ['image/jpeg', 'image/png', 'image/webp'] as const,
  ALLOWED_PDF_MIMES: ['application/pdf'] as const,
} as const

const WEAK_ADMIN_PASSWORDS = new Set([
  'password1234',
  'password12345',
  'admin1234567',
  'admin12345678',
  'qwerty123456',
  '123456789012',
  'letmein12345',
  'welcome12345',
  'pressedoils123',
  'pressedoils1',
  'changeme1234',
])

export function validateStrongAdminPassword(password: string): string | null {
  if (password.length < ADMIN_SESSION_CONSTANTS.MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${ADMIN_SESSION_CONSTANTS.MIN_PASSWORD_LENGTH} characters long`
  }
  const lower = password.trim().toLowerCase()
  if (WEAK_ADMIN_PASSWORDS.has(lower)) {
    return 'Choose a stronger password that is not commonly guessed'
  }
  if (/^(.)\1+$/.test(password)) {
    return 'Password cannot repeat a single character'
  }
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include uppercase, lowercase, and numeric characters'
  }
  return null
}

export const NOTIFICATION_CHANNEL = {
  SMS: 'SMS',
  EMAIL: 'EMAIL',
} as const

export type NotificationChannel = (typeof NOTIFICATION_CHANNEL)[keyof typeof NOTIFICATION_CHANNEL]

export const NOTIFICATION_EVENT = {
  ORDER_PLACED_COD: 'ORDER_PLACED_COD',
  ORDER_PAID: 'ORDER_PAID',
  ORDER_CONFIRMED: 'ORDER_CONFIRMED',
  ORDER_PACKED: 'ORDER_PACKED',
  ORDER_SHIPPED: 'ORDER_SHIPPED',
  ORDER_READY_FOR_PICKUP: 'ORDER_READY_FOR_PICKUP',
  ORDER_DELIVERED: 'ORDER_DELIVERED',
  ORDER_PICKED_UP: 'ORDER_PICKED_UP',
  ORDER_CANCELLED: 'ORDER_CANCELLED',
  ORDER_REFUNDED: 'ORDER_REFUNDED',
  ORDER_PARTIALLY_REFUNDED: 'ORDER_PARTIALLY_REFUNDED',
  ORDER_LATE_OOS_REFUNDED: 'ORDER_LATE_OOS_REFUNDED',
  PICKUP_CODE_REISSUED: 'PICKUP_CODE_REISSUED',
  ACCOUNT_DELETED: 'ACCOUNT_DELETED',
} as const

export type NotificationEvent = (typeof NOTIFICATION_EVENT)[keyof typeof NOTIFICATION_EVENT]

export const ALERT_SEVERITY = {
  INFO: 'INFO',
  WARNING: 'WARNING',
  CRITICAL: 'CRITICAL',
} as const

export type AlertSeverity = (typeof ALERT_SEVERITY)[keyof typeof ALERT_SEVERITY]

export const ALERT_GROUP_WINDOW_SECONDS = 900 as const

export type SettingKey = (typeof SETTING_KEYS)[keyof typeof SETTING_KEYS]

/** Returns true if an image URL points to the dev/staging /placeholders/ directory. */
export function isPlaceholderUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase()
  if (normalized.startsWith(PLACEHOLDER_PATH_PREFIX) || normalized === '/placeholders') {
    return true
  }
  try {
    const parsed = new URL(normalized)
    return parsed.pathname.startsWith(PLACEHOLDER_PATH_PREFIX)
  } catch {
    return normalized.includes(PLACEHOLDER_PATH_PREFIX)
  }
}

/**
 * Validates that a lab report URL is HTTPS, not a placeholder, and hosted on an
 * explicitly allowlisted storage/CDN domain.
 */
export function isTrustedLabReportUrl(
  url: string | null | undefined,
  allowedDomains: readonly string[],
): url is string {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed || isPlaceholderUrl(trimmed)) return false

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return false
  }

  if (parsed.protocol !== 'https:') return false
  if (allowedDomains.length === 0) return false

  const hostname = parsed.hostname.toLowerCase()
  return allowedDomains.some((domain) => {
    const clean = domain.trim().toLowerCase()
    return clean.length > 0 && (hostname === clean || hostname.endsWith(`.${clean}`))
  })
}

export interface RuntimeEnvFlags {
  NODE_ENV?: string
  APP_ENV?: string
  VERCEL_ENV?: string
  IS_PRODUCTION_DB?: string
  SHOW_SAMPLE_DATA_BANNER?: string
  DATABASE_URL?: string
}

/**
 * Returns true if any production indicator is set.
 * Used to strictly fence dev/staging seeds, placeholder images, and sample banners.
 */
export function isProductionRuntime(env: RuntimeEnvFlags): boolean {
  return (
    env.APP_ENV === 'production' ||
    env.VERCEL_ENV === 'production' ||
    env.IS_PRODUCTION_DB === 'true'
  )
}

/**
 * Sample-data banner is strictly restricted to dev and staging.
 * Even if SHOW_SAMPLE_DATA_BANNER='true' is accidentally set in production, this returns false.
 */
export function shouldShowSampleDataBanner(env: RuntimeEnvFlags): boolean {
  if (isProductionRuntime(env)) return false
  return env.SHOW_SAMPLE_DATA_BANNER === 'true'
}

/** Formats integer paise to INR string without fractional paise when whole rupees. */
export function formatPaiseToInr(paise: number): string {
  if (!Number.isInteger(paise)) {
    throw new RangeError(`Money amount must be integer paise, received: ${paise}`)
  }
  const rupees = paise / 100
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: CURRENCY,
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees)
}

/** Displays a stored Date or ISO date string in India Standard Time (Asia/Kolkata). */
export function formatDateIndia(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid date value: ${String(value)}`)
  }
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date)
}

/** Returns YYMMDD formatted in Asia/Kolkata (IST) for customer-facing order numbers. */
export function getIndiaDateYYMMDD(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: INDIA_TIMEZONE,
    year: '2-digit',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const yy = parts.find((p) => p.type === 'year')?.value ?? '00'
  const mm = parts.find((p) => p.type === 'month')?.value ?? '01'
  const dd = parts.find((p) => p.type === 'day')?.value ?? '01'
  return `${yy}${mm}${dd}`
}
