# OWNER TODO

> Items marked **TODO(owner)** in code and docs that need real data before launch.
> Updated at the end of each phase.

---

## Phase 0 — Monorepo setup

_No owner actions required for Phase 0._

---

## Open items (all phases)

### Brand identity

- [ ] Decide and register the final brand name (replaces every `[YOUR BRAND]` placeholder).
- [ ] Supply a logo file (SVG + PNG at 1×, 2×).
- [ ] Confirm brand colours match the existing palette, or flag changes early.

### Products & pricing

- [ ] Finalise the six product names, descriptions, "best for" lines and origin regions.
- [ ] Set real prices and MRP (in rupees) for each of the three sizes per product.
- [ ] Supply product photography for each product (uploaded to object storage via Admin; never `/placeholders/`).
- [ ] Create the real six products and variants in the Admin UI (`bootstrap:prod` creates an empty catalog).

### Batches & lab reports

- [ ] Supply first batch numbers, pressing dates and best-before dates (exactly one current batch per product).
- [ ] Upload lab report PDFs (to object storage with checksum) for each batch.

### Legal & compliance

- [ ] **LAUNCH BLOCKER**: Sign off GST rate, product HSN codes (`products.hsn_code`), shipping tax treatment (`gst_config`), and invoice format with an accountant before accepting any live orders.
- [ ] **LAUNCH BLOCKER**: Review and replace placeholder legal policies ([/privacy](/privacy), [/terms](/terms), [/shipping-returns](/shipping-returns)) with lawyer-approved text, then set `legal_pages_approved = true` (production checkout stays disabled until enabled).
- [ ] Confirm FSSAI licence number and registered address.
- [ ] Supply final Shipping, Refund & Cancellation, Privacy and Terms text (reviewed by a lawyer).
- [ ] Confirm GST registration details (GSTIN, HSN code for edible oils).
- [ ] Confirm whether DPDP Act consent banner is required at launch.

### Payments & Webhooks (Phase 6 updates)

- [ ] Create a Razorpay account and supply the live API keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) plus `PICKUP_CODE_HMAC_SECRET` in production environment secrets (never commit in code).
- [ ] Configure the Razorpay production webhook URL (`https://<api-domain>/api/webhooks/razorpay`) with the same `RAZORPAY_WEBHOOK_SECRET`, subscribing to `payment.captured`, `order.paid`, `payment.failed`, `refund.processed`, and `refund.failed`.
- [ ] Set `OWNER_ALERT_EMAIL` (and `SENTRY_DSN` in production) so critical payment/currency mismatches, late out-of-stock refunds, unexpected dashboard refunds on unshipped orders, and permanently failed worker jobs page/email an operator immediately.
- [ ] Provision **two separate Redis instances** in production: `REDIS_URL` (`volatile-lru` for cache & rate limits) and `QUEUE_REDIS_URL` (`noeviction` + AOF persistence for durable BullMQ queues & workers). Run the standalone worker process (`pnpm --filter @pressedoils/api worker:start`) alongside the API.
- [ ] Keep `ENABLE_TEMP_ADMIN_API=false` in production (the API refuses boot if enabled in prod); pre-Phase-9 manual ops scripts use CLI audit scripts.
- [ ] Review `auto_confirm_paid_orders` (defaults to `true`, automatically transitioning verified `PAID` orders to `CONFIRMED`; toggle via owner setting or `--auto-confirm=false` before Phase 9 Admin UI).
- [ ] Confirm whether to keep Cash on Delivery enabled (`cod_config`), review `cod_fee_paise` (default ₹0) and `cod_max_order_paise` (default ₹5,000), and do NOT enable COD or Pay-at-Store in production until Phase 7 SMS OTP verification is active.
- [ ] Do a small-value live test payment and refund (verifying both `refund.processed` webhook finality and manual cancel/return-stock behavior) before full launch.

### Notifications, DLT Compliance & Email Domain Auth (Phase 7 LAUNCH BLOCKERS)

- [ ] **LAUNCH BLOCKER (TRAI DLT Compliance — Long Lead Time)**: Register your business Entity ID and Header / Sender ID (e.g. `PROILS`), and get all **8 SMS templates** approved on an Indian telecom DLT portal before MSG91 can deliver live SMS:
  - `MSG91_DLT_TEMPLATE_OTP` (COD checkout verification, order tracking OTP, pickup code reissue)
  - `MSG91_DLT_TEMPLATE_ORDER_CONFIRMED` (Online & COD confirmation)
  - `MSG91_DLT_TEMPLATE_ORDER_SHIPPED`
  - `MSG91_DLT_TEMPLATE_ORDER_DELIVERED`
  - `MSG91_DLT_TEMPLATE_ORDER_READY_FOR_PICKUP` (includes order no, 6-digit pickup code, store hours, last collection date)
  - `MSG91_DLT_TEMPLATE_PICKUP_CODE` (reissued pickup code)
  - `MSG91_DLT_TEMPLATE_OWNER_ALERT` (critical owner ops alerts — zero customer PII)
  - `MSG91_DLT_TEMPLATE_ORDER_UPDATE` (packed, picked up, cancelled, refund updates)
- [ ] **LAUNCH BLOCKER (Email Domain Verification)**: Create a Resend account (`RESEND_API_KEY`), verify your sending domain's **SPF, DKIM, and DMARC** DNS records for `EMAIL_FROM`, and configure the Resend webhook (`https://<api-domain>/api/webhooks/resend` + `RESEND_WEBHOOK_SECRET`) for delivery, bounce, and complaint suppression tracking.
- [ ] Supply `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, `MSG91_WEBHOOK_SECRET`, `OTP_HMAC_SECRET`, and keep `SMS_PROVIDER=msg91` + `EMAIL_PROVIDER=resend` in production (boot fails unconditionally if mock transports are active or any required credential/DLT template ID is missing). Check latest MSG91/Resend pricing and carrier DLT rules before enabling live traffic.
- [ ] Configure `OWNER_ALERT_EMAIL` (comma-separated list), `OWNER_ALERT_PHONE` (for critical SMS alerts), `SMS_LOW_BALANCE_THRESHOLD`, and an independent fallback `UPTIME_ALERT_WEBHOOK_URL` so critical outages still alert even if email/SMS providers fail.
- [ ] Configure Cloudflare Turnstile keys (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`) to protect repeated SMS OTP sends against SMS pumping.
- [ ] Verify COD / Pay-at-Store remain disabled by their flags until live MSG91 + DLT OTP delivery is verified end-to-end in staging.

### Shipping, store pickup & serviceable pincodes

- [ ] Supply the initial list of serviceable pincodes, delivery days and COD eligibility.
- [ ] Decide whether and when to turn on promotional free shipping (`free_shipping_enabled`, threshold, optional start/end window) via owner admin setting.
- [ ] Confirm the flat shipping fee for non-free orders.
- [ ] **PICKUP BLOCKER**: Supply a real store pickup address, opening hours, and preparation time before enabling `store_pickup_enabled` in production.

### Store settings

- [ ] Supply contact phone number(s) and WhatsApp number.
- [ ] Supply contact email address.
- [ ] Supply store address for the footer and invoices.

### Admin access

- [ ] Confirm the owner admin email address for `bootstrap:prod` initial account creation (`BOOTSTRAP_ADMIN_EMAIL`).
- [ ] Log in as the owner admin on first deploy and set a strong password (`must_set_password` flag).
- [ ] Set up TOTP 2FA on the admin account before going live.

### Founder story

- [ ] Supply the founder name and the founding anecdote for the story section.
- [ ] Supply a founder quote (kept honest; no invented statistics).

### FAQ

- [ ] Supply four or more real FAQ questions and answers.

### Kitchen use cases

- [ ] Confirm or update the four kitchen-use cards (tempering, frying, pickles, festival) and their photos.

### Process section

- [ ] Supply or confirm the photo of the wooden press in action (Step 03 placeholder).
- [ ] Supply or confirm the batch labelling photo (Step 06 placeholder).

### Privacy, Customer Accounts & DPDP Self-Service (Phase 8 LAUNCH BLOCKERS)

- [ ] **LAUNCH BLOCKER (DPDP Order Retention Period)**: Review the default `dpdp_retention_days` setting (`2920` days / ~8 years for Indian GST/tax statutory audit requirements) with your accountant/lawyer before launch and set the confirmed retention period in `dpdp_retention_config`.
- [ ] Supply strong random production secrets (`>= 32` chars) for `CUSTOMER_SESSION_HMAC_SECRET` and `TRACKING_TOKEN_HMAC_SECRET`, and set the canonical HTTPS `STOREFRONT_URL` (e.g. `https://<storefront-domain>`). Note that Next.js proxies `/api/auth/*`, `/api/account/*`, `/api/track/*`, `/api/checkout`, and `/api/orders/pickup-code/reissue` same-origin so `__Host-pressedoils_session` stays `HttpOnly; Secure; SameSite=Lax; Path=/` with no `Domain` attribute.
- [ ] Configure Cloudflare Turnstile keys (`TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`) before launch so `/track` repeated-failure CAPTCHA protection and OTP SMS pumping gates work under live traffic.

### Admin App, 2FA, Uploads & Inventory Launch Readiness (Phase 9 LAUNCH BLOCKERS)

- [ ] **Complete First Owner Onboarding (`/setup` + TOTP 2FA + Recovery Codes)**:
  - After deploying and running `pnpm --filter @pressedoils/api bootstrap:prod`, run `pnpm --filter @pressedoils/api admin:invite --email <owner-email> --role OWNER` on the server terminal. Copy the printed one-time `/setup#token=...` URL (expires in 24h), complete password + Authenticator app (TOTP) setup, and **store all 10 single-use recovery codes in your offline password manager**.
  - `ENABLE_TEMP_ADMIN_API` and `ADMIN_TEMP_SECRET` are strictly blocked in production; all admin endpoints require authenticated `__Host-pressedoils_admin_session` + RBAC + 2FA step-up where applicable.
- [ ] **Configure Production Secrets & Optional IP Allowlist**:
  - Generate strong `>= 32`-char secrets for `ADMIN_SESSION_HMAC_SECRET`, `ADMIN_INVITE_HMAC_SECRET`, and `ADMIN_TOTP_ENCRYPTION_KEY` (32-byte key / passphrase), plus canonical HTTPS `ADMIN_ORIGIN`.
  - Optionally set `ADMIN_IP_ALLOWLIST` (comma-separated IPs/CIDRs such as your office/VPN static IP) to restrict `/api/admin/*` network access at the API edge.
- [ ] **Provision S3 / Cloudflare R2 Bucket & Separate Cookie-less Asset CDN Domain (`UPLOAD_STORAGE_DRIVER=s3`)**:
  - `UPLOAD_STORAGE_DRIVER=local` is blocked in production. Configure `UPLOAD_S3_BUCKET`, `UPLOAD_S3_ENDPOINT`, `UPLOAD_S3_REGION`, `UPLOAD_S3_ACCESS_KEY_ID`, `UPLOAD_S3_SECRET_ACCESS_KEY`, and a separate cookie-less `ASSET_CDN_ORIGIN` (e.g. `https://cdn.<your-domain>`).
  - Restrict the IAM/R2 upload credential so presigned uploads can ONLY write to the private `quarantine/` prefix, disable public bucket listing, configure CORS on the bucket exclusively for `ADMIN_ORIGIN`, and configure your CDN/object origin to serve `/public/pdfs/*` with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox` (plus `Content-Disposition: inline`).
- [ ] **Replace All Six Placeholder Products From the Admin UI**:
  - Log into `apps/admin`, upload real product photography (WebP/JPEG/PNG — EXIF/GPS is automatically stripped and resized to `800w` and `1600w` variants) and real lab report PDFs for each batch, create & publish live batches, verify variants & pricing (`is_placeholder = false`), and activate the products so `SampleDataBanner` disappears and `check-no-placeholders` passes cleanly.
- [ ] **Harden PostgreSQL Runtime Role for `audit_logs` (Defense in Depth)**:
  - Migration `20261129100000_phase9_admin_2fa_uploads_audit` enforces append-only `audit_logs` via a PostgreSQL `BEFORE UPDATE OR DELETE` trigger (`audit_logs_append_only_trigger`). Before launch, additionally run `REVOKE UPDATE, DELETE ON audit_logs FROM <app_db_role>;` using a separate superuser/migration role so the runtime API role lacks privilege to modify or drop the trigger.

### Batch Traceability & Verified Reviews (Phase 10 LAUNCH BLOCKERS)

- [ ] **Legal Review of Review Moderation & Incentivised Review Policy**:
  - Have legal counsel review the public review moderation policy (immediate publication for verified buyers; auto-hold on links/contact details/profanity; hiding only for `ABUSE`, `SPAM`, `PERSONAL_DATA`, `OFF_TOPIC`) to confirm compliance with Indian Consumer Protection (E-Commerce) Rules & BIS/CCPA guidelines against selective review filtering.
  - If you ever offer discounts or perks for reviews, ensure `is_incentivised = true` is set so the `"Incentivised"` badge is displayed.
- [ ] **DLT Template Registration for Review Requests**:
  - If enabling automated post-delivery review request SMS messages, register and classify the DLT template ID with your telecom provider before activating.

---

_This file is updated automatically at the end of each phase. Add items freely._
