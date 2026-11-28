import type { INestApplication } from '@nestjs/common'
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger'
import express, { type Express } from 'express'
import helmet from 'helmet'
import { AllExceptionsFilter } from './common/all-exceptions.filter'
import { requestIdMiddleware } from './common/request-id.middleware'
import { createDocsAuthMiddleware } from './common/swagger-auth'
import { type Env, parseTrustProxy } from './env'

export function buildOpenApiConfig() {
  return new DocumentBuilder()
    .setTitle('[YOUR BRAND] Public API')
    .setDescription('Single-brand cold-pressed oil storefront & operations API')
    .setVersion('0.2.0')
    .addTag('health', 'Liveness and readiness probes')
    .addTag('products', 'Catalog, product detail, and live availability')
    .addTag('cart', 'Server cart validation, pricing, coupons, and fulfilment checks')
    .addTag('checkout', 'Checkout, inventory reservations, COD, and Razorpay verification')
    .addTag('otp', 'Rate-limited Indian mobile OTP verification and Turnstile protection')
    .addTag('auth', 'Passwordless mobile OTP account login and HttpOnly session lifecycle')
    .addTag('account', 'Customer profile, saved addresses, order history, and DPDP self-service')
    .addTag('track', 'Rate-limited guest order tracking and OTP-unlocked order receipts')
    .addTag('orders', 'Customer order pickup code reissue')
    .addTag('webhooks', 'Verified payment and notification provider webhooks')
    .addTag('pincode', 'Delivery serviceability, TAT, COD, and shipping fees')
    .addTag('settings', 'Public store configuration and thresholds')
    .addTag('admin-auth', 'Admin onboarding, TOTP 2FA login, step-up, sessions & RBAC')
    .addTag('admin-uploads', 'Quarantined image/PDF upload presign and verification pipeline')
    .addTag('admin-catalog', 'Admin product, variant, batch, and stock adjustment workflows')
    .addTag('admin-ops', 'Admin orders, coupons, pincodes, reports & immutable audit logs')
    .addTag('admin-settings', 'Protected owner settings controls')
    .addTag('admin-orders', 'Admin order lifecycle transitions, cancel, refund & alerts')
    .build()
}

export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  return SwaggerModule.createDocument(app, buildOpenApiConfig())
}

export function configureApp(app: INestApplication, currentEnv: Env): void {
  const expressApp = app.getHttpAdapter().getInstance() as Express

  expressApp.set('trust proxy', parseTrustProxy(currentEnv.TRUST_PROXY))
  expressApp.use(requestIdMiddleware)
  expressApp.use(helmet())
  expressApp.use(
    '/api/admin/uploads',
    express.raw({
      type: [
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/pdf',
        'application/octet-stream',
      ],
      limit: '11mb',
    }),
  )
  expressApp.use(
    express.json({
      limit: '256kb',
      verify: (req, _res, buf) => {
        ;(req as express.Request & { rawBody?: Buffer }).rawBody = buf
      },
    }),
  )
  expressApp.use(express.urlencoded({ extended: true, limit: '100kb' }))

  app.setGlobalPrefix('api')
  app.useGlobalFilters(new AllExceptionsFilter())

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) {
        callback(null, true)
        return
      }
      callback(null, currentEnv.CORS_ORIGINS.includes(origin))
    },
    credentials: false,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Idempotency-Key',
      'X-Cart-Session',
      'X-Order-Token',
      'X-Admin-Secret',
      'X-Admin-Email',
    ],
    exposedHeaders: ['X-Request-Id', 'X-Cart-Session'],
  })

  // Swagger UI: enabled in dev, gated by auth/IP allowlist in staging, disabled in production
  if (currentEnv.APP_ENV !== 'production') {
    expressApp.use('/api/docs', createDocsAuthMiddleware(currentEnv))
    const document = createOpenApiDocument(app)
    SwaggerModule.setup('api/docs', app, document, {
      swaggerOptions: { persistAuthorization: false },
    })
  }
}
