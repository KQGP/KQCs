-- Safe to run more than once.
DO $$ BEGIN CREATE TYPE "MerchantKind" AS ENUM ('RESTAURANT', 'GROCERY', 'FUEL', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "kind" "MerchantKind" NOT NULL DEFAULT 'RESTAURANT';
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(3);
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(3);
