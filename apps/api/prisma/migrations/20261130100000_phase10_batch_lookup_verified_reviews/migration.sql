-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('ACTIVE', 'SUPERSEDED', 'RECALLED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PUBLISHED', 'HELD', 'HIDDEN');

-- CreateEnum
CREATE TYPE "ReviewHideReason" AS ENUM ('ABUSE', 'SPAM', 'PERSONAL_DATA', 'OFF_TOPIC');

-- AlterTable: batches
ALTER TABLE "batches"
  ADD COLUMN "status" "BatchStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "recall_reason" TEXT,
  ADD COLUMN "recalled_at" TIMESTAMPTZ(3),
  ADD COLUMN "recalled_by_admin_id" TEXT;

CREATE INDEX "batches_status_is_active_idx" ON "batches"("status", "is_active");

ALTER TABLE "batches"
  ADD CONSTRAINT "batches_recalled_by_admin_id_fkey"
  FOREIGN KEY ("recalled_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable: product_rating_aggregates
CREATE TABLE "product_rating_aggregates" (
  "product_id" TEXT NOT NULL,
  "review_count" INTEGER NOT NULL DEFAULT 0,
  "rating_sum" INTEGER NOT NULL DEFAULT 0,
  "average_rating_bps" INTEGER NOT NULL DEFAULT 0,
  "rating_1_count" INTEGER NOT NULL DEFAULT 0,
  "rating_2_count" INTEGER NOT NULL DEFAULT 0,
  "rating_3_count" INTEGER NOT NULL DEFAULT 0,
  "rating_4_count" INTEGER NOT NULL DEFAULT 0,
  "rating_5_count" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "product_rating_aggregates_pkey" PRIMARY KEY ("product_id")
);

ALTER TABLE "product_rating_aggregates"
  ADD CONSTRAINT "product_rating_aggregates_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: reviews
CREATE TABLE "reviews" (
  "id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "customer_id" TEXT,
  "order_id" TEXT NOT NULL,
  "order_item_id" TEXT,
  "rating" INTEGER NOT NULL,
  "body" TEXT NOT NULL,
  "author_display" TEXT NOT NULL,
  "verified_city" TEXT,
  "size_label" TEXT NOT NULL,
  "status" "ReviewStatus" NOT NULL DEFAULT 'PUBLISHED',
  "hold_reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "hide_reason_code" "ReviewHideReason",
  "hide_note" TEXT,
  "hidden_at" TIMESTAMPTZ(3),
  "hidden_by_admin_id" TEXT,
  "flagged_at" TIMESTAMPTZ(3),
  "flag_reason" TEXT,
  "flagged_by_admin_id" TEXT,
  "is_incentivised" BOOLEAN NOT NULL DEFAULT false,
  "edited_at" TIMESTAMPTZ(3),
  "owner_reply" TEXT,
  "owner_reply_at" TIMESTAMPTZ(3),
  "owner_reply_edited_at" TIMESTAMPTZ(3),
  "owner_reply_by_admin_id" TEXT,
  "owner_reply_history" JSONB,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reviews_rating_range_check" CHECK ("rating" >= 1 AND "rating" <= 5)
);

CREATE UNIQUE INDEX "reviews_customer_id_product_id_key" ON "reviews"("customer_id", "product_id");
CREATE INDEX "reviews_product_id_status_created_at_idx" ON "reviews"("product_id", "status", "created_at");
CREATE INDEX "reviews_status_flagged_at_created_at_idx" ON "reviews"("status", "flagged_at", "created_at");
CREATE INDEX "reviews_order_id_idx" ON "reviews"("order_id");

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_customer_id_fkey"
  FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_order_id_fkey"
  FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_order_item_id_fkey"
  FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_flagged_by_admin_id_fkey"
  FOREIGN KEY ("flagged_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_hidden_by_admin_id_fkey"
  FOREIGN KEY ("hidden_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "reviews"
  ADD CONSTRAINT "reviews_owner_reply_by_admin_id_fkey"
  FOREIGN KEY ("owner_reply_by_admin_id") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;
