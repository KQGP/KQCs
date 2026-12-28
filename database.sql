-- KQCS unified database schema for a NEW, EMPTY Supabase/PostgreSQL project.
-- Consolidates:
--   * database.sql
--   * upgrade-guests.sql
--   * upgrade-security.sql
--   * operational-only database update (no double-entry accounting engine)
--
-- IMPORTANT:
--   1. Run this only against a NEW, EMPTY database.
--   2. Back up any existing database; this file is not an upgrade migration.
--   3. The app must be deployed with code that does not query removed journal/account tables.
--   4. Operational invoices, settlement/payment records, meal transactions, and audit history
--      are retained. General-ledger/accounting tables are intentionally not created.

-- KQCS core operational schema for a NEW, EMPTY project (no customer data).
-- Paste into the Supabase SQL Editor and run once.

DO $$ BEGIN IF to_regclass('public.restaurants') IS NOT NULL THEN RAISE EXCEPTION 'This database is not empty. Run this file only on a new one.'; END IF; END $$;

-- ===== 0001_init =====
CREATE TYPE "WalletStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'SUSPENDED');
CREATE TYPE "TxType" AS ENUM ('ISSUANCE', 'REDEMPTION', 'EXPIRY_VOID');
CREATE TYPE "TxStatus" AS ENUM ('APPROVED', 'DECLINED');

CREATE TABLE "companies" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "contact_email" TEXT NOT NULL,
  "credit_limit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "guest_wallets" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "pass_token" TEXT NOT NULL,
  "serial_number" TEXT NOT NULL,
  "push_token" TEXT,
  "device_id" TEXT,
  "guest_name" TEXT NOT NULL,
  "room_or_ref" TEXT NOT NULL,
  "company_id" UUID NOT NULL,
  "initial_balance" DECIMAL(12,2) NOT NULL,
  "current_balance" DECIMAL(12,2) NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "status" "WalletStatus" NOT NULL DEFAULT 'ACTIVE',
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "guest_wallets_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "guest_wallets_balance_nonneg" CHECK ("current_balance" >= 0),
  CONSTRAINT "guest_wallets_company_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "guest_wallets_pass_token_key" ON "guest_wallets"("pass_token");
CREATE UNIQUE INDEX "guest_wallets_serial_number_key" ON "guest_wallets"("serial_number");
CREATE INDEX "guest_wallets_company_id_idx" ON "guest_wallets"("company_id");
CREATE INDEX "guest_wallets_status_expires_at_idx" ON "guest_wallets"("status", "expires_at");

CREATE TABLE "restaurants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "pin_code" TEXT NOT NULL,
  "payable_balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "restaurants_payable_nonneg" CHECK ("payable_balance" >= 0)
);

CREATE TABLE "transactions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "idempotency_key" TEXT NOT NULL,
  "wallet_id" UUID NOT NULL,
  "restaurant_id" UUID,
  "type" "TxType" NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "balance_after" DECIMAL(12,2) NOT NULL,
  "status" "TxStatus" NOT NULL,
  "decline_reason" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "transactions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "transactions_amount_nonneg" CHECK ("amount" >= 0),
  CONSTRAINT "transactions_wallet_fkey" FOREIGN KEY ("wallet_id") REFERENCES "guest_wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "transactions_restaurant_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "transactions_idempotency_key_key" ON "transactions"("idempotency_key");
CREATE INDEX "transactions_wallet_id_idx" ON "transactions"("wallet_id");
CREATE INDEX "transactions_restaurant_id_created_at_idx" ON "transactions"("restaurant_id", "created_at");
CREATE INDEX "transactions_created_at_idx" ON "transactions"("created_at");

-- Audit trail is append-only: block UPDATE/DELETE on transactions.
CREATE OR REPLACE FUNCTION transactions_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'transactions is append-only'; END; $$ LANGUAGE plpgsql;
CREATE TRIGGER transactions_no_update BEFORE UPDATE OR DELETE ON "transactions"
FOR EACH ROW EXECUTE FUNCTION transactions_immutable();


-- ===== 0002_enable_rls =====
-- Supabase exposes the public schema through its REST API using the anon key.
-- This app talks to Postgres directly (Prisma, role postgres bypasses RLS), so enabling RLS with
-- NO policies blocks all anon/authenticated API access to these tables.
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guest_wallets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "restaurants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;


-- ===== 0003_admin_settlements =====
-- Safe to run more than once.
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "code" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "restaurants_code_key" ON "restaurants"("code");

CREATE TABLE IF NOT EXISTS "settlements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "restaurant_id" UUID NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "settlements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "settlements_amount_pos" CHECK ("amount" > 0),
  CONSTRAINT "settlements_restaurant_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "settlements_restaurant_id_created_at_idx" ON "settlements"("restaurant_id", "created_at");
ALTER TABLE "settlements" ENABLE ROW LEVEL SECURITY;


-- ===== 0004_roles_reversals_audit =====
-- Safe to run more than once.
ALTER TYPE "TxType" ADD VALUE IF NOT EXISTS 'REVERSAL';
COMMIT; -- a new list value must be saved before it can be used
DO $$ BEGIN CREATE TYPE "StaffRole" AS ENUM ('ADMIN', 'ACCOUNTANT', 'STAFF'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "companies"     ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "qr_version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "restaurants"   ADD COLUMN IF NOT EXISTS "active" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "restaurants"   ADD COLUMN IF NOT EXISTS "session_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "transactions"  ADD COLUMN IF NOT EXISTS "actor" TEXT;
ALTER TABLE "transactions"  ADD COLUMN IF NOT EXISTS "reverses_id" UUID;
CREATE UNIQUE INDEX IF NOT EXISTS "transactions_reverses_id_key" ON "transactions"("reverses_id");
DO $$ BEGIN
  ALTER TABLE "transactions" ADD CONSTRAINT "transactions_reverses_fkey" FOREIGN KEY ("reverses_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "staff_users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "username" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "role" "StaffRole" NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "staff_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "staff_users_username_key" ON "staff_users"("username");

CREATE TABLE IF NOT EXISTS "audit_log" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "actor" TEXT NOT NULL,
  "actor_role" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "target" TEXT,
  "details" JSONB,
  CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "audit_log_created_at_idx" ON "audit_log"("created_at");

CREATE TABLE IF NOT EXISTS "login_attempts" (
  "key" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  "window_start" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("key")
);

ALTER TABLE "staff_users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "login_attempts" ENABLE ROW LEVEL SECURITY;


-- ===== 0005_cards_invoices =====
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


-- ===== 0006_contacts_wallet =====
-- Safe to run more than once.
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "phone" TEXT;
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "email" TEXT;
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "wallet_added_at" TIMESTAMPTZ(3);


-- ===== 0007_merchant_kinds_archive =====
-- Safe to run more than once.
DO $$ BEGIN CREATE TYPE "MerchantKind" AS ENUM ('RESTAURANT', 'GROCERY', 'FUEL', 'OTHER'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "kind" "MerchantKind" NOT NULL DEFAULT 'RESTAURANT';
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(3);
ALTER TABLE "companies" ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ(3);


-- ===== 0008_perf_indexes =====
-- Safe to run more than once. Adds composite/covering indexes for overview, ledger, statements, and payouts.
CREATE INDEX IF NOT EXISTS "transactions_created_at_status_type_idx" ON "transactions"("created_at" DESC, "status", "type");
CREATE INDEX IF NOT EXISTS "guest_wallets_created_at_idx" ON "guest_wallets"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "settlements_created_at_idx" ON "settlements"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "invoices_status_idx" ON "invoices"("status");
CREATE INDEX IF NOT EXISTS "invoices_created_at_idx" ON "invoices"("created_at" DESC);


-- ===== 0009_trgm_indexes =====
-- Safe to run more than once in Supabase SQL Editor or via `prisma migrate deploy`.
-- Accelerates ILIKE '%query%' searches across Reception, Ledger, Cashier history, and Audit log.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "guest_wallets_guest_name_trgm_idx" ON "guest_wallets" USING gin ("guest_name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "guest_wallets_room_or_ref_trgm_idx" ON "guest_wallets" USING gin ("room_or_ref" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "guest_wallets_phone_trgm_idx" ON "guest_wallets" USING gin ("phone" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "guest_wallets_email_trgm_idx" ON "guest_wallets" USING gin ("email" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "companies_name_trgm_idx" ON "companies" USING gin ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_log_actor_trgm_idx" ON "audit_log" USING gin ("actor" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_log_action_trgm_idx" ON "audit_log" USING gin ("action" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "audit_log_target_trgm_idx" ON "audit_log" USING gin ("target" gin_trgm_ops);


-- ===== 0010_customer_devices_payments =====
-- Phones remember their cards, and cashier terminals create payment links.
-- Safe to run more than once.
CREATE TABLE IF NOT EXISTS "customer_devices" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "key_hash" TEXT NOT NULL,
  "label" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "last_seen_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "customer_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "customer_devices_key_hash_key" ON "customer_devices"("key_hash");

CREATE TABLE IF NOT EXISTS "device_cards" (
  "device_id" UUID NOT NULL REFERENCES "customer_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "wallet_id" UUID NOT NULL REFERENCES "guest_wallets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "qr_version" INTEGER NOT NULL,
  "added_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "device_cards_pkey" PRIMARY KEY ("device_id", "wallet_id")
);
CREATE INDEX IF NOT EXISTS "device_cards_wallet_id_idx" ON "device_cards"("wallet_id");

CREATE TABLE IF NOT EXISTS "payment_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" TEXT NOT NULL,
  "restaurant_id" UUID NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "amount" DECIMAL(12,2) NOT NULL CHECK ("amount" > 0),
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','PAID','CANCELLED')),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "tx_id" UUID,
  "device_id" UUID,
  "paid_at" TIMESTAMPTZ(3),
  CONSTRAINT "payment_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "payment_requests_code_key" ON "payment_requests"("code");
CREATE INDEX IF NOT EXISTS "payment_requests_created_at_idx" ON "payment_requests"("created_at");

ALTER TABLE "customer_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "device_cards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payment_requests" ENABLE ROW LEVEL SECURITY;


-- ===== 0011_partner_users =====
-- Extra sign-ins for a partner (restaurant, grocery, fuel station...). Safe to run more than once.
CREATE TABLE IF NOT EXISTS "partner_users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "restaurant_id" UUID NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "username" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "session_version" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "partner_users_restaurant_id_username_key" ON "partner_users"("restaurant_id", "username");
ALTER TABLE "partner_users" ENABLE ROW LEVEL SECURITY;

-- Who created a tap/scan payment link, so the sale is recorded under that person.
ALTER TABLE "payment_requests" ADD COLUMN IF NOT EXISTS "created_by" TEXT;


-- ===== 0012_operational_billing =====
-- Keep operational invoice-to-transaction links and settlement void history.
-- No chart of accounts, journal, ledger, or accounting-posting engine is created.

ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "voided_at" TIMESTAMPTZ(3);
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "voided_by" TEXT;
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "void_reason" TEXT;

CREATE TABLE IF NOT EXISTS "billed_transactions" (
  "transaction_id" UUID PRIMARY KEY REFERENCES "transactions"("id"),
  "invoice_id" UUID NOT NULL REFERENCES "invoices"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "billed_transactions_invoice_id_idx"
  ON "billed_transactions"("invoice_id");
ALTER TABLE "billed_transactions" ENABLE ROW LEVEL SECURITY;

-- ===== guests =====
BEGIN;
ALTER TABLE guest_wallets ADD COLUMN IF NOT EXISTS note TEXT;
CREATE TABLE IF NOT EXISTS guests (
  id_no TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, note TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now());
ALTER TABLE guests ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS guest_wallets_ref_idx ON guest_wallets (room_or_ref);
UPDATE guest_wallets SET room_or_ref = trim(room_or_ref) WHERE room_or_ref <> trim(room_or_ref);
INSERT INTO guests (id_no, name, phone, email, created_at)
  SELECT DISTINCT ON (room_or_ref) room_or_ref, guest_name, phone, email, created_at
  FROM guest_wallets ORDER BY room_or_ref, created_at DESC
  ON CONFLICT DO NOTHING;
COMMIT;

-- ===== append-only audit log =====
BEGIN;
CREATE OR REPLACE FUNCTION audit_log_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The audit log cannot be changed or deleted'; END $$;
DROP TRIGGER IF EXISTS audit_log_no_change ON audit_log;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_frozen();
COMMIT;
