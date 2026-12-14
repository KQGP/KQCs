-- Safe to run more than once.
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "stop_reason" TEXT;
UPDATE "guest_wallets" SET "stop_reason" = 'CANCELLED' WHERE "status" = 'SUSPENDED' AND "stop_reason" IS NULL;

ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "number" SERIAL;
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "created_by" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "settlements_number_key" ON "settlements"("number");

DO $$ BEGIN CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED', 'PAID', 'VOID'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "invoices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "number" SERIAL NOT NULL,
  "company_id" UUID NOT NULL,
  "period_from" DATE NOT NULL,
  "period_to" DATE NOT NULL,
  "subtotal" DECIMAL(12,2) NOT NULL,
  "vat_percent" DECIMAL(5,2) NOT NULL,
  "vat_amount" DECIMAL(12,2) NOT NULL,
  "total" DECIMAL(12,2) NOT NULL,
  "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
  "lines" JSONB NOT NULL,
  "note" TEXT,
  "issued_by" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paid_at" TIMESTAMPTZ(3),
  "payment_ref" TEXT,
  "voided_at" TIMESTAMPTZ(3),
  "void_reason" TEXT,
  CONSTRAINT "invoices_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "invoices_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_number_key" ON "invoices"("number");
CREATE INDEX IF NOT EXISTS "invoices_company_id_period_from_idx" ON "invoices"("company_id", "period_from");
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
