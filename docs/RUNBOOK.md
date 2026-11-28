# Operations Runbook — [YOUR BRAND]

> Living operations reference updated as infrastructure is added across phases.
> Last updated: Phase 9 — Admin App (2FA/RBAC/Step-Up), Quarantined Uploads, Inventory & Append-Only Audit Logs

---

## Health Checks & Probes

- **Liveness (`GET /api/health`)**: Confirms the Node/NestJS process is responsive (`200 OK`). Does not touch PostgreSQL or Redis.
- **Readiness (`GET /api/health/ready`)**: Executes `SELECT 1` on PostgreSQL and `PING` on Redis.
  - PostgreSQL OK + Redis OK → `200 OK` (`status: "ok"`)
  - PostgreSQL OK + Redis down/circuit open → `200 OK` (`status: "degraded"`). Do **not** pull instances out of rotation when only Redis is degraded; the API fails open to PostgreSQL with single-flight stampede protection and in-memory rate-limit fallback.
  - PostgreSQL down → `503 Service Unavailable` (`status: "down"`).

---

## Alerts to Configure

| Alert key in logs                                                                                                                        | Condition                                                                                            | Severity                          | Action                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `alert: "REDIS_DEGRADED"`                                                                                                                | Redis circuit breaker opens (3 consecutive failures or command timeout > `REDIS_COMMAND_TIMEOUT_MS`) | Warning / Page                    | Verify Redis memory (`volatile-lru`), connectivity, and latency; API continues serving from PostgreSQL.                                                      |
| `alert: "SLOW_DB_QUERY"`                                                                                                                 | PostgreSQL query duration >= `DB_SLOW_QUERY_MS` (default `200 ms`)                                   | Warning                           | Inspect query plan, verify indexes, check pool saturation (`DB_POOL_LIMIT`).                                                                                 |
| `alert: "API_SERVER_ERROR"`                                                                                                              | Unhandled `5xx` error caught by `AllExceptionsFilter`                                                | Critical                          | Correlate using `requestId` (`X-Request-Id` response header) in structured Pino logs.                                                                        |
| `alert: "PLACEHOLDER_PRODUCT_IN_PROD"`                                                                                                   | Active product in production references `/placeholders/`                                             | Critical                          | Immediately deactivate offending product in Admin / DB and investigate how it passed write guard.                                                            |
| `alert: "payment-amount-currency-mismatch"`                                                                                              | Captured Razorpay payment/webhook amount != `orders.total_paise` or currency != `INR`                | Critical (Sentry + Queue + Email) | Order is held (NEVER marked `PAID` and NOT auto-refunded). Operator reviews payment in Razorpay Dashboard vs order total and decides refund/adjust manually. |
| `alert: "unexpected-dashboard-refund"`                                                                                                   | `refund.processed` webhook arrives for an unshipped order without a prior internal `Refund` record   | Critical (Sentry + Queue + Email) | Verify physical parcel was NOT shipped; stock is NEVER auto-restored from refund webhooks. Call cancel/return-stock explicitly after physical verification.  |
| `alert: "late-payment-oos-refund-failed"` / `"admin-refund-gateway-failed"` / `"admin-cancel-refund-failed"` / `"gateway-refund-failed"` | Automatic or admin-initiated Razorpay refund failed or `refund.failed` webhook arrived               | Critical (Sentry + Queue + Email) | Retry refund in Razorpay Dashboard or `/admin/orders/:id/refund` with a fresh `Idempotency-Key`.                                                             |
| `alert: "worker-job-exhausted-*"`                                                                                                        | BullMQ worker job exhausted max backoff attempts (`5` or `3`)                                        | Critical (Sentry + Queue + Email) | Inspect failed job payload in `redis-queue` (`QUEUE_REDIS_URL`) and worker logs (`worker:start`).                                                            |
| `alert: "customer-cancel-request-*"`                                                                                                     | Signed-in or OTP-verified customer submitted a cancellation request (`cancel-request`)               | Warning (Sentry + Queue + Email)  | Review order status in Admin / Ops; if unshipped, cancel & refund explicitly (customer self-cancel never alters stock or issues refunds automatically).      |

---

## Dual-Redis Policy (Cache vs Durable Queue)

- **Cache & Rate-Limit Redis (`REDIS_URL`, default `:6379`)**: Must run with `--maxmemory-policy volatile-lru`. Every cache/throttle key carries an explicit TTL.
- **Durable Queue Redis (`QUEUE_REDIS_URL`, default `:6380`)**: Must run with `--maxmemory-policy noeviction` and AOF (`--appendonly yes`). Dedicated to BullMQ queues (`orders-maintenance`, `notifications`, `ops-alerts`) so cache pressure NEVER evicts delayed retries or repeatable job state.

## Background Worker & Reconciliation (`worker:start`)

- Standalone process entrypoint: `pnpm --filter @pressedoils/api worker:start` (dev: `worker:dev`). Running jobs out-of-process avoids duplicate timers when scaling HTTP API replicas.
- Scheduled repeatable jobs (fixed scheduler IDs, exponential backoff retries, graceful `SIGINT`/`SIGTERM` shutdown):
  - `sched-reservation-expiry-1m` (`* * * * *`): Releases `PENDING` online reservations past 15m TTL + 2m grace window, ALWAYS querying Razorpay first so captured or `authorized` payments are never released.
  - `sched-reconcile-recent-2m` (`*/2 * * * *`): Reconciles `PENDING_PAYMENT` orders aged `2m–60m` against Razorpay (batches of 50 with rate-limit pauses).
  - `sched-reconcile-aging-30m` (`*/30 * * * *`): Reconciles `PENDING_PAYMENT` orders aged `1h–24h` and expires abandoned uncaptured/unauthorized orders `> 24h`.
  - `sched-provider-health-30m` (`*/30 * * * *`): Checks Resend API & MSG91 balance (`SMS_LOW_BALANCE_THRESHOLD`) + BullMQ failed job backlog, firing grouped critical alerts cleanly.
  - `sched-dpdp-retention-daily` (`30 2 * * *` / `0 3 * * *` UTC): Scrubs `address_snapshot` PII on `dpdp_restricted = true` closed orders past `dpdp_retention_config.retentionDays` (`2920` days default) without deleting immutable ledger rows.
  - `sched-orphan-uploads-daily` (`45 3 * * *` UTC): `cleanupOrphanedUploads()` prunes stale `QUARANTINED`/`FAILED` objects (`> 24h`) and unreferenced promoted assets (`> 72h`, unlinked from `product_images` and `batches.lab_report_url`) from object storage and `upload_assets`.

## Admin Auth, Quarantined Uploads, Inventory & Audit Logs (Phase 9)

- **Onboarding & recovery CLIs (server terminal only)**:
  - `pnpm --filter @pressedoils/api admin:invite --email <email> --role OWNER|STAFF`: Issues a single-use HMAC-hashed invite (`24h` expiry for first `OWNER`, `48h` for `STAFF`) and prints `/setup#token=...` **once to stdout** (never logged). Both `/setup` and `/api/admin/auth/setup/*` return an identical plain `404` for missing, wrong, used, or expired tokens, exchange tokens over `POST`, and set `Referrer-Policy: no-referrer`.
  - `pnpm --filter @pressedoils/api admin:reset --email <owner-email> --confirm-owner-reset`: Emergency break-glass recovery if the Owner loses both password and 2FA + backup codes. Clears password, TOTP secret, backup codes, lockout state, revokes all `admin_sessions`, and prints a fresh `24h` `/setup#token=...` once to stdout.
  - `OWNER` can reset a `STAFF` member's TOTP 2FA in Admin -> Settings (`POST /api/admin/admins/:id/reset-2fa`) and revoke any active `admin_sessions` row.
- **Sessions, TOTP 2FA & step-up**:
  - Cookie `__Host-pressedoils_admin_session` (`HttpOnly; Secure; SameSite=Strict; Path=/`) is proxied same-origin by `apps/admin` (`/api/admin-proxy/*`) with zero CORS credentials, `X-Robots-Tag: noindex, nofollow`, and strict CSP.
  - Sliding idle timeout: `ADMIN_SESSION_IDLE_HOURS` (default `4h`), capped at `ADMIN_SESSION_MAX_HOURS` (default `12h`). Sensitive `OWNER` routes (cancel, refund, settings, admin/session/2FA management, customer DPDP/CSV export) enforce a fresh TOTP step-up window (`ADMIN_STEP_UP_MINUTES`, default `10m`) via `POST /api/admin/auth/step-up`.
  - `POST /api/admin/auth/login` returns a uniform `401` across unknown emails, wrong passwords, bad TOTP codes, and inactive accounts, enforces TOTP step replay protection (`totp_last_used_step`), locks out for 15 minutes at 5 failed attempts (`admin-login-lockout` alert), and fires `admin-new-device` alerts when an unrecognized `(IP, User-Agent)` logs in.
- **Network & quarantined uploads**:
  - Optional `ADMIN_IP_ALLOWLIST` (validated IPv4/IPv6 + CIDR list at boot) restricts all `/api/admin/*` traffic using `getRealClientIp(req, TRUST_PROXY)`.
  - Uploads always follow `POST /api/admin/uploads/presign` -> upload to private `quarantine/...` -> `POST /api/admin/uploads/:id/finalise`. Finalisation verifies byte length + magic numbers (JPEG, PNG, WebP, `%PDF-`; rejects disguised HTML/SVG), strips EXIF/GPS/XMP via `sharp`, writes responsive `800w`/`1600w`/original WebP or sanitized PDF under immutable SHA-256 hash keys, and serves PDFs from separate cookie-less `ASSET_CDN_ORIGIN` with `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox`.
- **Append-only `audit_logs` & alert keys**:
  - `audit_logs_append_only_trigger` raises a PostgreSQL exception on any `UPDATE` or `DELETE` against `audit_logs`. In production, also grant only `SELECT, INSERT` on `audit_logs` to the runtime DB role (`REVOKE UPDATE, DELETE ON audit_logs FROM <app_db_role>;`).
  - Phase 9 alert keys: `admin-login-lockout`, `admin-new-device`, `staff-cancel-request`, `stock-adjust-review`.

## Customer Accounts, Track Order & DPDP Self-Service (Phase 8)

- **Cookie sessions (`__Host-pressedoils_session`)**: Issued ONLY via Next.js same-origin route proxies (`/api/auth/*`, `/api/account/*`, `/api/track/*`, `/api/checkout`, `/api/orders/pickup-code/reissue`). Stored in `customer_sessions` as HMAC-SHA256 digests (`CUSTOMER_SESSION_HMAC_SECRET`), using a `7-day` sliding expiration capped at `30 days` absolute lifetime. `CsrfOriginGuard` enforces `Origin`/`Referer` allowlists (`CORS_ORIGINS` + `STOREFRONT_URL`) alongside `SameSite=Lax`.
- **Guest order tracking (`POST /api/track/lookup`)**: Multi-key rate limit (`10 / 15 min` per IP, `orderNumber`, and HMAC phone hash) plus Turnstile CAPTCHA after `>= 3` failures. Returns identical `404` for unknown order numbers and mismatched phones. Unauthenticated lookups (including `?token=` signed email CTA links) receive `REDACTED` data only (status, timeline, carrier tracking link, item names & quantities) until verified via `ORDER_TRACKING` OTP or signed-in owner session.
- **DPDP Export & Erasure**: Export (`/api/account/dpdp/export`) and Delete (`/api/account/dpdp/delete`) require fresh single-use OTP tokens (`DPDP_EXPORT` / `DPDP_DELETE`). Deletion refuses execution (`409`) while any order is open, flagged `needs_attention`, or has a `PENDING` refund; on success it revokes all sessions, deletes saved addresses, adds hashed contact digests to `phone_suppressions` / `email_suppressions`, anonymizes `customers`, flags orders `dpdp_restricted = true`, and delivers confirmation via SMS + email.

## Notifications, OTP & Alert Routing (Phase 7)

- **Boot safety**: `APP_ENV=production` refuses boot unless BOTH MSG91 (`MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, all 8 DLT template IDs) and Resend (`RESEND_API_KEY`, `EMAIL_FROM`, `RESEND_WEBHOOK_SECRET`) plus `OTP_HMAC_SECRET` are configured. Mock transports (`SMS_PROVIDER=mock`, `EMAIL_PROVIDER=mock`) are impossible in production.
- **At-most-once delivery**: `notifications` enforces unique `(channel, order_id, event)` idempotency keys per channel; retries never duplicate already-sent SMS or emails. Phone numbers and emails are always masked in `notifications` and logs (`+91******3210`, `a***@domain.com`), and plaintext OTP/pickup codes are never logged.
- **Provider webhooks & suppression**: `POST /api/webhooks/resend` verifies Svix HMAC signatures and adds bounced/complained hashed emails into `email_suppressions`; `POST /api/webhooks/msg91` verifies `X-Msg91-Webhook-Secret` and records delivery outcomes.
- **COD OTP & anti-SMS pumping**: COD and Pay-at-store orders require a 15-minute, single-use `phoneVerificationToken` bound to exact Indian phone + cart session. OTP challenges are 6 digits HMAC-stored, expire in 5m, cap at 5 attempts, enforce 45s cooldown, cap at `3/phone/hr`, `5/session/hr`, `10/IP/hr`, and trigger Cloudflare Turnstile verification after `>= 2` sends or failed attempts.
- **Deferred pickup codes**: Store pickup orders never issue pickup codes at checkout; a fresh 6-digit HMAC code + `pickup_last_collection_at` (`holdWindowDays`) is issued when transitioning to `READY_FOR_PICKUP` and can be rotated cleanly via `POST /api/orders/pickup-code/reissue` (or counter `orderNumber + photo ID` fallback).
- **Owner alert grouping**: Identical alerts group within 15-minute windows (`900s`) carrying repetition counts, route `CRITICAL` to `OWNER_ALERT_EMAIL` (comma-separated) + `OWNER_ALERT_PHONE` + `SENTRY_DSN` + `UPTIME_ALERT_WEBHOOK_URL`, `WARNING` to email + Sentry, and `INFO` to logs only. Staging test endpoint: `POST /api/admin/alerts/test`.

---

## Trusted Proxy & Rate Limiting

- Always set `TRUST_PROXY` explicitly to match deployment topology (e.g. `1` behind a single load balancer, or exact proxy count/subnet). Never trust arbitrary `X-Forwarded-For` headers directly.
- Public rate limit default: `120 req/min` per client IP.
- `GET /api/pincode/:pincode`: `20 req/min` per client IP.
- `POST /api/cart/validate`: `60 req/min` per signed `X-Cart-Session` (or per IP if unauthenticated) within a `300 req/min` CG-NAT-friendly per-IP ceiling. Invalid coupon guesses cap at `10 / 15 min` per IP and per session (falls back to in-memory if Redis degrades).
- `POST /api/checkout`: `12 req/min` per session and `30 req/min` per client IP; requires a unique `Idempotency-Key` (expires after 24 hours).
- `POST /api/checkout/verify` & `POST /api/checkout/fail`: `20 req/min` per client IP.

---

## Checkout, Payments, Webhooks & Order Lifecycle

- **Gateway & webhook safety**: `APP_ENV=production` or `IS_PRODUCTION_DB=true` enforces `PAYMENT_GATEWAY=razorpay` and refuses boot unless `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `PICKUP_CODE_HMAC_SECRET`, and `QUEUE_REDIS_URL` are present, or if `PAYMENT_GATEWAY=mock`, `ALLOW_MOCK_GATEWAY=true`, or `ENABLE_TEMP_ADMIN_API=true`.
- **Webhook verification (`POST /api/webhooks/razorpay`)**: Verifies `X-Razorpay-Signature` HMAC-SHA256 over the exact raw request bytes (`401` on invalid signature) before JSON parsing, stores every verified event first in `webhook_events` (`event_id @unique`), and handles `payment.captured`, `order.paid`, `payment.failed` (keeps reservation intact until `5` failed attempts unless gateway holds `authorized`/`captured`), `refund.processed` (financial state only via cumulative `refunded_paise`; NEVER auto-restores stock), and `refund.failed`.
- **Cancellation & return stock**: Pre-shipment `/api/admin/orders/:id/cancel` is guarded by `canTransitionOrderStatus` (prevents double restock or cancelling shipped/delivered orders). Post-shipment physical returns go through `/api/admin/orders/:id/return-stock` (`SEALED_RESTOCK` increments stock vs `DAMAGED_WRITEOFF` audit-only). Temporary `/api/admin/*` endpoints are disabled cleanly (`403`) in production until Phase 9 Admin 2FA.
- **Online reservations**: Orders created with `ONLINE` payment reserve `variants.reserved` for `15 minutes` (with `2-minute` grace window). Dismissing checkout (`POST /api/checkout/fail`) requires per-order `orderToken` and never releases stock if gateway payment status is `authorized` or `captured`. Late payments when stock has sold out flag `orders.needs_attention = true` and trigger automatic gateway refunds.
- **Legal policy & COD safeguards**: `legal_pages_approved` defaults to `false` (blocking production checkout and hiding placeholder policies). `cod_config.enabled` and `store_pickup_config.payAtStoreEnabled` default to `false` in production until Phase 7 SMS OTP verification is added. `auto_confirm_paid_orders` defaults to `true` (automatically creating `CONFIRMED` after `PAID`).

---

## Swagger / OpenAPI Docs

- `APP_ENV=development`: `/api/docs` is open locally.
- `APP_ENV=staging`: `/api/docs` is gated by `SWAGGER_IP_ALLOWLIST` and/or HTTP Basic Auth (`SWAGGER_USER` + `SWAGGER_PASSWORD`). API fails to boot in staging if neither is configured.
- `APP_ENV=production`: `/api/docs` is completely disabled.
- OpenAPI spec artifact: `apps/api/openapi.json` (verified against live code on every CI run).

---

## Batch Recall & Review Moderation (Phase 10)

- **Batch Recall (`POST /api/admin/batches/:id/recall`)**:
  - Never delete a batch. To recall a published batch, an `OWNER` submits a recall reason via `POST /api/admin/batches/:id/recall` (requires `BATCHES_PUBLISH`).
  - The batch transitions to `status = RECALLED`, `is_current` is cleared, product cache is invalidated, an `AuditLog` entry is recorded, and any customer lookup (`GET /api/batches/lookup?batchNo=...`) displays the prominent recall notice and fires a critical `OpsAlert`.
- **Verified-Buyer Review Moderation**:
  - Staff (`REVIEWS_FLAG`) can view `/reviews` and flag suspicious reviews with a reason (`POST /api/admin/reviews/:id/flag`), which notifies the Owner.
  - Only `OWNER` (`REVIEWS_MODERATE`, step-up 2FA required) can approve held/hidden reviews (`POST /api/admin/reviews/:id/approve`), hide reviews with a mandatory policy reason code (`ABUSE`, `SPAM`, `PERSONAL_DATA`, `OFF_TOPIC`) + audit note (`POST /api/admin/reviews/:id/hide`), or publish/edit official brand replies (`POST /api/admin/reviews/:id/reply`).
  - `ProductRatingAggregate` (`product_rating_aggregates`) is stored separately and recomputed transactionally on every review creation, edit, approval, hide, or DPDP account deletion (`DELETE` vs `ANONYMISE`).
