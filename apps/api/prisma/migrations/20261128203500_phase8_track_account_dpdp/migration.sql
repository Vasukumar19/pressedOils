-- AlterTable
ALTER TABLE "customers"
  ADD COLUMN "verified_email" TEXT,
  ADD COLUMN "email_verified_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "addresses"
  ADD COLUMN "is_default" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "orders"
  ADD COLUMN "dpdp_restricted" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "dpdp_scrubbed_at" TIMESTAMPTZ(3),
  ADD COLUMN "cancellation_requested_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "customer_sessions" (
  "id" TEXT NOT NULL,
  "customer_id" TEXT NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "absolute_expires_at" TIMESTAMPTZ(3) NOT NULL,
  "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "revoked_at" TIMESTAMPTZ(3),
  "ip_hash" TEXT,
  "user_agent" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "customer_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "phone_suppressions" (
  "phone_hash" TEXT NOT NULL,
  "masked_phone" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "source_provider" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "phone_suppressions_pkey" PRIMARY KEY ("phone_hash")
);

-- CreateIndex
CREATE INDEX "orders_dpdp_restricted_dpdp_scrubbed_at_created_at_idx" ON "orders"("dpdp_restricted", "dpdp_scrubbed_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_sessions_token_hash_key" ON "customer_sessions"("token_hash");
CREATE INDEX "customer_sessions_customer_id_revoked_at_idx" ON "customer_sessions"("customer_id", "revoked_at");
CREATE INDEX "customer_sessions_expires_at_idx" ON "customer_sessions"("expires_at");

-- AddForeignKey
ALTER TABLE "customer_sessions"
  ADD CONSTRAINT "customer_sessions_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
