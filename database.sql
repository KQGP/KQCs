-- KQCs database: the only SQL file. Use it for a NEW project and to UPGRADE an existing one.
-- Paste all of it into the Supabase SQL Editor and run. Safe to run more than once. Back up first.

-- ===== 0001_init =====
DO $$ BEGIN CREATE TYPE "WalletStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'SUSPENDED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "TxType" AS ENUM ('ISSUANCE', 'REDEMPTION', 'EXPIRY_VOID'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE "TxStatus" AS ENUM ('APPROVED', 'DECLINED'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "companies" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "contact_email" TEXT NOT NULL,
  "credit_limit" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "guest_wallets" (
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
CREATE UNIQUE INDEX IF NOT EXISTS "guest_wallets_pass_token_key" ON "guest_wallets"("pass_token");
CREATE UNIQUE INDEX IF NOT EXISTS "guest_wallets_serial_number_key" ON "guest_wallets"("serial_number");
CREATE INDEX IF NOT EXISTS "guest_wallets_company_id_idx" ON "guest_wallets"("company_id");
CREATE INDEX IF NOT EXISTS "guest_wallets_status_expires_at_idx" ON "guest_wallets"("status", "expires_at");

CREATE TABLE IF NOT EXISTS "restaurants" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "name" TEXT NOT NULL,
  "pin_code" TEXT NOT NULL,
  "payable_balance" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "restaurants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "restaurants_payable_nonneg" CHECK ("payable_balance" >= 0)
);

CREATE TABLE IF NOT EXISTS "transactions" (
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
CREATE UNIQUE INDEX IF NOT EXISTS "transactions_idempotency_key_key" ON "transactions"("idempotency_key");
CREATE INDEX IF NOT EXISTS "transactions_wallet_id_idx" ON "transactions"("wallet_id");
CREATE INDEX IF NOT EXISTS "transactions_restaurant_id_created_at_idx" ON "transactions"("restaurant_id", "created_at");
CREATE INDEX IF NOT EXISTS "transactions_created_at_idx" ON "transactions"("created_at");

-- Audit trail is append-only: block UPDATE/DELETE on transactions.
CREATE OR REPLACE FUNCTION transactions_immutable() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'transactions is append-only'; END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS transactions_no_update ON "transactions";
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


-- ===== 0012_accounting =====
-- Double-entry books. Every money event is journalled by database triggers in the same commit,
-- so no code path can move money without a balanced entry. Existing history is backfilled.
-- Safe to run more than once.
BEGIN;
LOCK TABLE "transactions", "invoices", "settlements" IN EXCLUSIVE MODE;

ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "voided_at" TIMESTAMPTZ(3);
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "voided_by" TEXT;
ALTER TABLE "settlements" ADD COLUMN IF NOT EXISTS "void_reason" TEXT;

-- Which purchase / reversal is on which invoice. The primary key makes double billing impossible.
CREATE TABLE IF NOT EXISTS "billed_transactions" (
  "transaction_id" UUID PRIMARY KEY REFERENCES "transactions"("id"),
  "invoice_id" UUID NOT NULL REFERENCES "invoices"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "billed_transactions_invoice_id_idx" ON "billed_transactions"("invoice_id");

CREATE TABLE IF NOT EXISTS "accounts" (
  "code" TEXT PRIMARY KEY,
  "name_en" TEXT NOT NULL,
  "name_ar" TEXT NOT NULL,
  "type" TEXT NOT NULL CHECK ("type" IN ('ASSET','LIABILITY','EQUITY','REVENUE','EXPENSE')),
  "control" BOOLEAN NOT NULL DEFAULT false   -- kept by the system only; no manual entries
);
INSERT INTO "accounts" VALUES
  ('1000','Bank','البنك','ASSET',false),
  ('1100','Accounts receivable (companies)','الذمم المدينة (الشركات)','ASSET',true),
  ('1150','Unbilled receivables','إيرادات مستحقة غير مفوترة','ASSET',true),
  ('1200','VAT recoverable (input)','ضريبة المدخلات','ASSET',false),
  ('2000','Partner payables','الذمم الدائنة (الشركاء)','LIABILITY',true),
  ('2100','VAT payable (output)','ضريبة المخرجات المستحقة','LIABILITY',false),
  ('3000','Owner capital','رأس المال','EQUITY',false),
  ('4000','Service fee income','إيرادات الخدمات','REVENUE',false),
  ('4900','Other income','إيرادات أخرى','REVENUE',false),
  ('5000','Bank charges','رسوم بنكية','EXPENSE',false),
  ('5900','Other expenses','مصروفات أخرى','EXPENSE',false)
ON CONFLICT ("code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "journal_entries" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "number" INTEGER NOT NULL UNIQUE,
  "entry_date" DATE NOT NULL,
  "memo" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "source_id" TEXT NOT NULL,
  "created_by" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reverses_id" UUID UNIQUE REFERENCES "journal_entries"("id"),
  UNIQUE ("source", "source_id")
);
CREATE INDEX IF NOT EXISTS "journal_entries_date_idx" ON "journal_entries"("entry_date", "number");

CREATE TABLE IF NOT EXISTS "journal_lines" (
  "id" BIGSERIAL PRIMARY KEY,
  "entry_id" UUID NOT NULL REFERENCES "journal_entries"("id"),
  "account_code" TEXT NOT NULL REFERENCES "accounts"("code"),
  "debit" DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK ("debit" >= 0),
  "credit" DECIMAL(14,2) NOT NULL DEFAULT 0 CHECK ("credit" >= 0),
  "company_id" UUID,
  "restaurant_id" UUID,
  CHECK (("debit" > 0) <> ("credit" > 0))
);
CREATE INDEX IF NOT EXISTS "journal_lines_entry_idx" ON "journal_lines"("entry_id");
CREATE INDEX IF NOT EXISTS "journal_lines_account_idx" ON "journal_lines"("account_code");

-- Gapless entry numbers, and the closed-period date.
CREATE TABLE IF NOT EXISTS "books_state" ("id" INTEGER PRIMARY KEY, "last_number" INTEGER NOT NULL DEFAULT 0, "lock_date" DATE);
INSERT INTO "books_state" ("id") VALUES (1) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION post_journal(p_date DATE, p_memo TEXT, p_source TEXT, p_source_id TEXT, p_by TEXT, p_lines JSONB, p_reverses UUID DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_id UUID; v_no INTEGER; v_lock DATE;
BEGIN
  UPDATE books_state SET last_number = last_number + 1 WHERE id = 1 RETURNING last_number, lock_date INTO v_no, v_lock;
  IF v_lock IS NOT NULL AND p_date <= v_lock THEN RAISE EXCEPTION 'The books are closed up to %', v_lock; END IF;
  INSERT INTO journal_entries (number, entry_date, memo, source, source_id, created_by, reverses_id)
  VALUES (v_no, p_date, p_memo, p_source, p_source_id, p_by, p_reverses) RETURNING id INTO v_id;
  INSERT INTO journal_lines (entry_id, account_code, debit, credit, company_id, restaurant_id)
  SELECT v_id, x.a, COALESCE(x.d, 0), COALESCE(x.c, 0), x.co, x.r
  FROM jsonb_to_recordset(p_lines) AS x(a TEXT, d NUMERIC, c NUMERIC, co UUID, r UUID)
  WHERE COALESCE(x.d, 0) <> 0 OR COALESCE(x.c, 0) <> 0;
  RETURN v_id;
END $$;

-- Entries are never edited or deleted. A correction is a new entry with debit and credit swapped.
CREATE OR REPLACE FUNCTION reverse_journal(p_entry UUID, p_date DATE, p_memo TEXT, p_source TEXT, p_by TEXT)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_lines JSONB;
BEGIN
  SELECT jsonb_agg(jsonb_build_object('a', account_code, 'd', credit, 'c', debit, 'co', company_id, 'r', restaurant_id) ORDER BY id)
  INTO v_lines FROM journal_lines WHERE entry_id = p_entry;
  IF v_lines IS NULL THEN RAISE EXCEPTION 'Journal entry not found'; END IF;
  RETURN post_journal(p_date, p_memo, p_source, p_entry::text, p_by, v_lines, p_entry);
END $$;

CREATE OR REPLACE FUNCTION journal_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Journal entries cannot be changed or deleted'; END $$;
CREATE OR REPLACE FUNCTION journal_balanced() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT SUM(debit) - SUM(credit) FROM journal_lines WHERE entry_id = NEW.entry_id) <> 0 THEN
    RAISE EXCEPTION 'Journal entry does not balance';
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS journal_entries_frozen ON journal_entries;
CREATE TRIGGER journal_entries_frozen BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION journal_immutable();
DROP TRIGGER IF EXISTS journal_lines_frozen ON journal_lines;
CREATE TRIGGER journal_lines_frozen BEFORE UPDATE OR DELETE ON journal_lines FOR EACH ROW EXECUTE FUNCTION journal_immutable();
DROP TRIGGER IF EXISTS journal_lines_balance ON journal_lines;
CREATE CONSTRAINT TRIGGER journal_lines_balance AFTER INSERT ON journal_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_balanced();

CREATE OR REPLACE FUNCTION riyadh_day(t TIMESTAMPTZ) RETURNS DATE LANGUAGE sql STABLE AS $$ SELECT (t AT TIME ZONE 'Asia/Riyadh')::date $$;

-- Purchase: the company owes us (not yet invoiced), we owe the partner. A reversal is the mirror image.
CREATE OR REPLACE FUNCTION post_transaction(t transactions) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_company UUID; v_guest TEXT; v_partner TEXT; v_buy BOOLEAN := t.type::text = 'REDEMPTION';
BEGIN
  SELECT company_id, guest_name INTO v_company, v_guest FROM guest_wallets WHERE id = t.wallet_id;
  SELECT name INTO v_partner FROM restaurants WHERE id = t.restaurant_id;
  PERFORM post_journal(riyadh_day(t.created_at), (CASE WHEN v_buy THEN 'Purchase · ' ELSE 'Reversal · ' END) || v_guest || ' · ' || v_partner,
    CASE WHEN v_buy THEN 'PURCHASE' ELSE 'REVERSAL' END, t.id::text, COALESCE(t.actor, 'system'),
    jsonb_build_array(
      jsonb_build_object('a', '1150', CASE WHEN v_buy THEN 'd' ELSE 'c' END, t.amount, 'co', v_company),
      jsonb_build_object('a', '2000', CASE WHEN v_buy THEN 'c' ELSE 'd' END, t.amount, 'r', t.restaurant_id)));
END $$;

CREATE OR REPLACE FUNCTION post_invoice(i invoices) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM post_journal(riyadh_day(i.created_at), 'Invoice INV-' || lpad(i.number::text, 5, '0'), 'INVOICE', i.id::text, i.issued_by,
    jsonb_build_array(
      jsonb_build_object('a', '1100', 'd', i.total, 'co', i.company_id),
      jsonb_build_object('a', '1150', 'c', i.subtotal, 'co', i.company_id),
      jsonb_build_object('a', '2100', 'c', i.vat_amount)));
END $$;

CREATE OR REPLACE FUNCTION post_receipt(i invoices) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM post_journal(riyadh_day(COALESCE(i.paid_at, NOW())), 'Payment of INV-' || lpad(i.number::text, 5, '0') || COALESCE(' · ' || i.payment_ref, ''),
    'RECEIPT', i.id::text || ':' || extract(epoch FROM COALESCE(i.paid_at, NOW()))::text, 'accounting',
    jsonb_build_array(
      jsonb_build_object('a', '1000', 'd', i.total),
      jsonb_build_object('a', '1100', 'c', i.total, 'co', i.company_id)));
END $$;

CREATE OR REPLACE FUNCTION post_payout(s settlements) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  PERFORM post_journal(riyadh_day(s.created_at), 'Payout PAY-' || lpad(s.number::text, 5, '0') || COALESCE(' · ' || s.note, ''),
    'PAYOUT', s.id::text, COALESCE(s.created_by, 'accounting'),
    jsonb_build_array(
      jsonb_build_object('a', '2000', 'd', s.amount, 'r', s.restaurant_id),
      jsonb_build_object('a', '1000', 'c', s.amount)));
END $$;

CREATE OR REPLACE FUNCTION on_transaction_books() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN PERFORM post_transaction(NEW); RETURN NULL; END $$;

CREATE OR REPLACE FUNCTION on_invoice_books() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_entry UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN PERFORM post_invoice(NEW); RETURN NULL; END IF;
  IF OLD.status = NEW.status THEN RETURN NULL; END IF;
  IF OLD.status = 'ISSUED' AND NEW.status = 'PAID' THEN
    PERFORM post_receipt(NEW);
  ELSIF OLD.status = 'PAID' AND NEW.status = 'ISSUED' THEN
    SELECT e.id INTO v_entry FROM journal_entries e WHERE e.source = 'RECEIPT' AND e.source_id LIKE NEW.id::text || ':%'
      AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.reverses_id = e.id) ORDER BY e.number DESC LIMIT 1;
    PERFORM reverse_journal(v_entry, riyadh_day(NOW()), 'Payment cancelled · INV-' || lpad(NEW.number::text, 5, '0'), 'RECEIPT_CANCEL', 'accounting');
  ELSIF OLD.status = 'ISSUED' AND NEW.status = 'VOID' THEN
    SELECT id INTO v_entry FROM journal_entries WHERE source = 'INVOICE' AND source_id = NEW.id::text;
    PERFORM reverse_journal(v_entry, riyadh_day(COALESCE(NEW.voided_at, NOW())), 'Void INV-' || lpad(NEW.number::text, 5, '0'), 'INVOICE_VOID', 'accounting');
  ELSE
    RAISE EXCEPTION 'Invoice cannot go from % to %', OLD.status, NEW.status;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION on_payout_books() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_entry UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN PERFORM post_payout(NEW); RETURN NULL; END IF;
  IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN
    SELECT id INTO v_entry FROM journal_entries WHERE source = 'PAYOUT' AND source_id = NEW.id::text;
    PERFORM reverse_journal(v_entry, riyadh_day(NEW.voided_at), 'Void PAY-' || lpad(NEW.number::text, 5, '0'), 'PAYOUT_VOID', COALESCE(NEW.voided_by, 'accounting'));
  END IF;
  RETURN NULL;
END $$;

-- Deferred: posting happens at commit, so the number counter is locked only for that instant.
DROP TRIGGER IF EXISTS transactions_books ON transactions;
CREATE CONSTRAINT TRIGGER transactions_books AFTER INSERT ON transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status = 'APPROVED' AND NEW.type IN ('REDEMPTION', 'REVERSAL')) EXECUTE FUNCTION on_transaction_books();
DROP TRIGGER IF EXISTS invoices_books ON invoices;
CREATE CONSTRAINT TRIGGER invoices_books AFTER INSERT OR UPDATE ON invoices DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION on_invoice_books();
DROP TRIGGER IF EXISTS settlements_books ON settlements;
CREATE CONSTRAINT TRIGGER settlements_books AFTER INSERT OR UPDATE ON settlements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION on_payout_books();

-- Backfill existing history, oldest first (only while the journal is empty).
DO $$
DECLARE e RECORD; i invoices; t transactions; s settlements;
BEGIN
  IF EXISTS (SELECT 1 FROM journal_entries) THEN RETURN; END IF;

  FOR i IN SELECT * FROM invoices WHERE status <> 'VOID' ORDER BY number LOOP
    INSERT INTO billed_transactions (transaction_id, invoice_id)
    SELECT x.id, i.id FROM transactions x JOIN guest_wallets w ON w.id = x.wallet_id
    WHERE w.company_id = i.company_id AND x.status = 'APPROVED' AND x.type IN ('REDEMPTION', 'REVERSAL')
      AND riyadh_day(x.created_at) BETWEEN i.period_from AND i.period_to AND x.created_at <= i.created_at
    ON CONFLICT DO NOTHING;
  END LOOP;

  FOR e IN
    SELECT created_at AS at, 1 AS kind, id FROM transactions WHERE status = 'APPROVED' AND type IN ('REDEMPTION', 'REVERSAL')
    UNION ALL SELECT created_at, 2, id FROM invoices
    UNION ALL SELECT COALESCE(paid_at, created_at), 3, id FROM invoices WHERE status = 'PAID'
    UNION ALL SELECT COALESCE(voided_at, created_at), 4, id FROM invoices WHERE status = 'VOID'
    UNION ALL SELECT created_at, 5, id FROM settlements
    ORDER BY 1, 2
  LOOP
    IF e.kind = 1 THEN SELECT * INTO t FROM transactions WHERE id = e.id; PERFORM post_transaction(t);
    ELSIF e.kind = 5 THEN SELECT * INTO s FROM settlements WHERE id = e.id; PERFORM post_payout(s);
    ELSE
      SELECT * INTO i FROM invoices WHERE id = e.id;
      IF e.kind = 2 THEN PERFORM post_invoice(i);
      ELSIF e.kind = 3 THEN PERFORM post_receipt(i);
      ELSE PERFORM reverse_journal((SELECT id FROM journal_entries WHERE source = 'INVOICE' AND source_id = i.id::text),
             riyadh_day(e.at), 'Void INV-' || lpad(i.number::text, 5, '0'), 'INVOICE_VOID', 'accounting');
      END IF;
    END IF;
  END LOOP;
END $$;
-- Check the backfilled entries now, so the tables can still be altered below.
SET CONSTRAINTS ALL IMMEDIATE;

ALTER TABLE "billed_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "journal_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "journal_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "books_state" ENABLE ROW LEVEL SECURITY;
COMMIT;


-- ===== 0013_remove_tax =====
-- Tax is no longer charged. Remove the tax accounts, unless old invoices already posted to them
-- (journal history is never rewritten). Safe to run more than once.
DELETE FROM "accounts" a WHERE a."code" IN ('1200', '2100')
  AND NOT EXISTS (SELECT 1 FROM "journal_lines" l WHERE l."account_code" = a."code");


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
  FROM guest_wallets WHERE NOT EXISTS (SELECT 1 FROM guests) -- first upgrade only: deleted guests stay deleted
  ORDER BY room_or_ref, created_at DESC
  ON CONFLICT DO NOTHING;
COMMIT;


-- ===== append-only audit log =====
BEGIN;
CREATE OR REPLACE FUNCTION audit_log_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'The audit log cannot be changed or deleted'; END $$;
DROP TRIGGER IF EXISTS audit_log_no_change ON audit_log;
CREATE TRIGGER audit_log_no_change BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_frozen();
COMMIT;


-- ===== guest company =====
BEGIN;
ALTER TABLE guests ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
-- Existing guests get the company of their newest card.
UPDATE guests g SET company_id = w.company_id
  FROM (SELECT DISTINCT ON (room_or_ref) room_or_ref, company_id FROM guest_wallets ORDER BY room_or_ref, created_at DESC) w
  WHERE w.room_or_ref = g.id_no AND g.company_id IS NULL;
COMMIT;


-- ===== card numbers =====
-- Gives every card a short number (C-00001...). Existing cards are numbered oldest first. Safe to run more than once.
BEGIN;
ALTER TABLE guest_wallets ADD COLUMN IF NOT EXISTS card_no INTEGER;
CREATE SEQUENCE IF NOT EXISTS guest_wallets_card_no_seq OWNED BY guest_wallets.card_no;
LOCK TABLE guest_wallets IN EXCLUSIVE MODE;
UPDATE guest_wallets w SET card_no = n.no
  FROM (SELECT id, (SELECT COALESCE(MAX(card_no), 0) FROM guest_wallets) + row_number() OVER (ORDER BY created_at, id) AS no
        FROM guest_wallets WHERE card_no IS NULL) n
  WHERE w.id = n.id;
SELECT setval('guest_wallets_card_no_seq', GREATEST((SELECT COALESCE(MAX(card_no), 0) FROM guest_wallets), 1), EXISTS (SELECT 1 FROM guest_wallets));
ALTER TABLE guest_wallets ALTER COLUMN card_no SET DEFAULT nextval('guest_wallets_card_no_seq');
ALTER TABLE guest_wallets ALTER COLUMN card_no SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guest_wallets_card_no_key ON guest_wallets (card_no);
COMMIT;


-- ===== payment link per till =====
-- A new payment on the same till voids that till's earlier unpaid link.
ALTER TABLE payment_requests ADD COLUMN IF NOT EXISTS till_id TEXT;
CREATE INDEX IF NOT EXISTS payment_requests_open_till_idx ON payment_requests (restaurant_id, till_id) WHERE status = 'PENDING';
