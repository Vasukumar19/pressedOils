# Content, Catalog & Compliance Checklist (Items 1–3)

> Saved for after infrastructure, payment, SMS, email, storage, and security integration testing (Item 4) is complete.

---

## 1. Brand, Storefront Copy & Media

- [ ] **Brand Identity**
  - Decide and register the final brand name (replaces every `[YOUR BRAND]` placeholder).
  - Supply final logo files (SVG + PNG at `1x` and `2x`).
  - Confirm brand colours match the existing palette or flag adjustments.
- [ ] **Founder Story & FAQ**
  - Supply the real founder name, founding anecdote, and founder quote (no invented statistics).
  - Supply 4 or more real FAQ questions and answers.
- [ ] **Kitchen Use Cases & Process Photography**
  - Confirm or update the 4 kitchen-use cards (tempering, frying, pickles, festival) and their photos.
  - Supply/confirm real photography for Step 03 (wooden press in action) and Step 06 (batch labelling).
- [ ] **Store Contact & Pickup Details**
  - Supply customer-facing contact phone number(s) and WhatsApp number.
  - Supply customer-facing support email address.
  - Supply registered store address for the footer and order receipts.
  - **Pickup Blocker**: Supply real store pickup address, opening hours, and preparation time before enabling `store_pickup_enabled` in production.

---

## 2. Products, Pricing, Batches & Lab Reports

> Note: `bootstrap:prod` initializes an empty catalog. Replace all 6 placeholder products via the Admin UI (`/products`) before going live (`check:no-placeholders` enforces this).

- [ ] **Catalog & Pricing (6 Products × 3 Sizes)**
  - Finalise the 6 product names, descriptions, "best for" lines, and origin regions.
  - Set real selling prices and MRPs (in rupees/paise) for each of the 3 bottle sizes per product.
  - Upload real product photography (WebP/JPEG/PNG — EXIF/GPS is automatically stripped and resized to `800w` and `1600w` variants; never `/placeholders/`).
  - Mark `is_placeholder = false` and activate each product.
- [ ] **Batches & Lab Reports**
  - Supply real first batch numbers, pressing dates, and best-before dates (exactly one `is_current = true` published batch per product).
  - Upload real third-party lab report PDFs to object storage (S3/R2) via Admin UI so SHA-256 checksums and CDN URLs are recorded.
- [ ] **Serviceable Pincodes & Shipping**
  - Supply the initial list of serviceable pincodes, estimated delivery days, and per-pincode COD eligibility.
  - Confirm flat shipping fee for non-free orders and whether/when to enable promotional free shipping (`free_shipping_enabled`, threshold, optional start/end window).

---

## 3. Legal, Tax & Compliance

- [ ] **Legal Pages (`legal_pages_approved`)**
  - Review and replace placeholder legal policies on `/privacy`, `/terms`, and `/shipping-returns` with lawyer-approved text.
  - Set `legal_pages_approved = true` in Owner Settings (production checkout stays blocked until enabled).
- [ ] **GST & FSSAI**
  - Sign off GST rate, product HSN codes (`products.hsn_code`), shipping tax treatment (`gst_config`), GSTIN, and receipt/invoice format with an accountant.
  - Confirm FSSAI licence number and registered business address.
- [ ] **DPDP Act & Review Moderation Policy**
  - Review `dpdp_retention_days` (default `2920` days / ~8 years for Indian GST/tax statutory audit requirements) with your accountant/lawyer.
  - Confirm whether a DPDP consent banner is required at launch.
  - Have legal counsel review the public review moderation policy (immediate publication for verified buyers; auto-hold on links/contact details/profanity; hiding only for `ABUSE`, `SPAM`, `PERSONAL_DATA`, `OFF_TOPIC`) and `is_incentivised` disclosure rules.
