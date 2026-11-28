-- AlterTable: admins
ALTER TABLE "admins"
  ADD COLUMN "totp_secret_enc" TEXT,
  ADD COLUMN "totp_enabled_at" TIMESTAMPTZ(3),
  ADD COLUMN "totp_last_used_step" INTEGER,
  ADD COLUMN "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "locked_until" TIMESTAMPTZ(3),
  ADD COLUMN "last_login_at" TIMESTAMPTZ(3);

-- CreateTable: upload_assets
CREATE TABLE "upload_assets" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "quarantine_key" TEXT NOT NULL,
  "public_key" TEXT,
  "public_url" TEXT,
  "responsive_urls" JSONB,
  "alt_text" TEXT,
  "sanitized_filename" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "byte_size" INTEGER NOT NULL,
  "sha256_hex" TEXT,
  "width" INTEGER,
  "height" INTEGER,
  "uploaded_by_admin_id" TEXT,
  "promoted_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "upload_assets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "upload_assets_quarantine_key_key" ON "upload_assets"("quarantine_key");
CREATE UNIQUE INDEX "upload_assets_public_key_key" ON "upload_assets"("public_key");
CREATE INDEX "upload_assets_status_created_at_idx" ON "upload_assets"("status", "created_at");
CREATE INDEX "upload_assets_uploaded_by_admin_id_idx" ON "upload_assets"("uploaded_by_admin_id");

ALTER TABLE "upload_assets"
  ADD CONSTRAINT "upload_assets_uploaded_by_admin_id_fkey"
  FOREIGN KEY ("uploaded_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: product_images
ALTER TABLE "product_images"
  ADD COLUMN "asset_id" TEXT,
  ADD COLUMN "responsive_urls" JSONB;

CREATE INDEX "product_images_asset_id_idx" ON "product_images"("asset_id");
ALTER TABLE "product_images"
  ADD CONSTRAINT "product_images_asset_id_fkey"
  FOREIGN KEY ("asset_id") REFERENCES "upload_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: batches
ALTER TABLE "batches"
  ADD COLUMN "lab_report_asset_id" TEXT,
  ADD COLUMN "draft_note" TEXT,
  ADD COLUMN "published_at" TIMESTAMPTZ(3),
  ADD COLUMN "published_by_admin_id" TEXT;

ALTER TABLE "batches"
  ADD CONSTRAINT "batches_lab_report_asset_id_fkey"
  FOREIGN KEY ("lab_report_asset_id") REFERENCES "upload_assets"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "batches"
  ADD CONSTRAINT "batches_published_by_admin_id_fkey"
  FOREIGN KEY ("published_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable: stock_movements
ALTER TABLE "stock_movements"
  ADD COLUMN "created_by_admin_id" TEXT,
  ADD COLUMN "needs_review" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reviewed_by_admin_id" TEXT,
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(3);

CREATE INDEX "stock_movements_needs_review_reviewed_at_created_at_idx"
  ON "stock_movements"("needs_review", "reviewed_at", "created_at");

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_created_by_admin_id_fkey"
  FOREIGN KEY ("created_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_reviewed_by_admin_id_fkey"
  FOREIGN KEY ("reviewed_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: admin_sessions
CREATE TABLE "admin_sessions" (
  "id" TEXT NOT NULL,
  "admin_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "absolute_expires_at" TIMESTAMPTZ(3) NOT NULL,
  "step_up_verified_at" TIMESTAMPTZ(3),
  "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ(3),
  "ip_hash" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "admin_sessions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_sessions_token_hash_key" ON "admin_sessions"("token_hash");
CREATE INDEX "admin_sessions_admin_id_revoked_at_idx" ON "admin_sessions"("admin_id", "revoked_at");
CREATE INDEX "admin_sessions_expires_at_idx" ON "admin_sessions"("expires_at");

ALTER TABLE "admin_sessions"
  ADD CONSTRAINT "admin_sessions_admin_id_fkey"
  FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: admin_invites
CREATE TABLE "admin_invites" (
  "id" TEXT NOT NULL,
  "admin_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "consumed_at" TIMESTAMPTZ(3),
  "created_by_admin_id" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "admin_invites_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "admin_invites_token_hash_key" ON "admin_invites"("token_hash");
CREATE INDEX "admin_invites_admin_id_consumed_at_idx" ON "admin_invites"("admin_id", "consumed_at");
CREATE INDEX "admin_invites_expires_at_idx" ON "admin_invites"("expires_at");

ALTER TABLE "admin_invites"
  ADD CONSTRAINT "admin_invites_admin_id_fkey"
  FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: admin_backup_codes
CREATE TABLE "admin_backup_codes" (
  "id" TEXT NOT NULL,
  "admin_id" TEXT NOT NULL,
  "code_hash" TEXT NOT NULL,
  "used_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "admin_backup_codes_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "admin_backup_codes_admin_id_used_at_idx" ON "admin_backup_codes"("admin_id", "used_at");

ALTER TABLE "admin_backup_codes"
  ADD CONSTRAINT "admin_backup_codes_admin_id_fkey"
  FOREIGN KEY ("admin_id") REFERENCES "admins"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Enforce append-only immutability on audit_logs (no UPDATE or DELETE allowed by application role)
CREATE OR REPLACE FUNCTION prevent_audit_logs_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE operations are prohibited';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_append_only_trigger
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_logs_mutation();
