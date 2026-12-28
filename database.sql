-- KQCs database for a NEW, EMPTY project. Paste into the Supabase SQL Editor and run once.
BEGIN;

DO $$ BEGIN IF to_regclass('public.restaurants') IS NOT NULL THEN RAISE EXCEPTION 'This database is not empty. Run this file only on a new one.'; END IF; END $$;

CREATE TYPE "WalletStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'SUSPENDED');
CREATE TYPE "TxType"       AS ENUM ('ISSUANCE', 'REDEMPTION', 'REVERSAL', 'EXPIRY_VOID');
CREATE TYPE "TxStatus"     AS ENUM ('APPROVED', 'DECLINED');
CREATE TYPE "MerchantKind" AS ENUM ('RESTAURANT', 'GROCERY', 'FUEL', 'OTHER');
CREATE TYPE "StaffRole"    AS ENUM ('ADMIN', 'ACCOUNTANT', 'STAFF');

-- ===== Companies, guests, coupons =====
CREATE TABLE companies (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  contact_email TEXT NOT NULL DEFAULT '',
  credit_limit  DECIMAL(12,2) NOT NULL DEFAULT 0,   -- unspent coupon credit allowed; 0 = no limit
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE guests (
  id_no      TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  phone      TEXT,
  email      TEXT,
  note       TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE guest_wallets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pass_token      TEXT NOT NULL UNIQUE,
  serial_number   TEXT NOT NULL UNIQUE,
  guest_name      TEXT NOT NULL,
  room_or_ref     TEXT NOT NULL,
  company_id      UUID NOT NULL REFERENCES companies(id),
  initial_balance DECIMAL(12,2) NOT NULL,
  current_balance DECIMAL(12,2) NOT NULL CHECK (current_balance >= 0),
  expires_at      TIMESTAMPTZ(3) NOT NULL,
  status          "WalletStatus" NOT NULL DEFAULT 'ACTIVE',
  stop_reason     TEXT,
  qr_version      INTEGER NOT NULL DEFAULT 1,
  phone           TEXT,
  email           TEXT,
  note            TEXT,
  wallet_added_at TIMESTAMPTZ(3),
  created_at      TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX guest_wallets_company_id_idx ON guest_wallets (company_id);
CREATE INDEX guest_wallets_room_or_ref_idx ON guest_wallets (room_or_ref);
CREATE INDEX guest_wallets_status_expires_at_idx ON guest_wallets (status, expires_at);
CREATE INDEX guest_wallets_created_at_idx ON guest_wallets (created_at DESC);

-- ===== Partners (restaurants, groceries, fuel stations...) =====
CREATE TABLE restaurants (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code            TEXT NOT NULL UNIQUE,             -- the sign-in ID
  name            TEXT NOT NULL,
  kind            "MerchantKind" NOT NULL DEFAULT 'RESTAURANT',
  pin_code        TEXT NOT NULL,                    -- main account password (hashed)
  active          BOOLEAN NOT NULL DEFAULT true,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE partner_users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id   UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  username        TEXT NOT NULL,
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT true,
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  UNIQUE (restaurant_id, username)
);

-- ===== Money: what happened on coupons, and what was paid =====
CREATE TABLE transactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  wallet_id       UUID NOT NULL REFERENCES guest_wallets(id),
  restaurant_id   UUID REFERENCES restaurants(id),
  type            "TxType" NOT NULL,
  amount          DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
  balance_after   DECIMAL(12,2) NOT NULL,
  status          "TxStatus" NOT NULL,
  decline_reason  TEXT,
  actor           TEXT,
  reverses_id     UUID UNIQUE REFERENCES transactions(id),
  created_at      TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);
CREATE INDEX transactions_wallet_id_idx ON transactions (wallet_id);
CREATE INDEX transactions_restaurant_id_created_at_idx ON transactions (restaurant_id, created_at);
CREATE INDEX transactions_created_at_idx ON transactions (created_at);

-- A payment received from a company, or made to a partner. It settles the account up to period_to.
-- Balance owed = approved purchases - reversals - payments that are not voided. Nothing else is stored.
CREATE TABLE payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id    UUID REFERENCES companies(id),
  restaurant_id UUID REFERENCES restaurants(id),
  amount        DECIMAL(12,2) NOT NULL CHECK (amount > 0),
  period_to     DATE NOT NULL,
  reference     TEXT,                               -- the ERP voucher / transfer number
  created_by    TEXT NOT NULL,
  created_at    TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  voided_at     TIMESTAMPTZ(3),
  voided_by     TEXT,
  void_reason   TEXT,
  CHECK (num_nonnulls(company_id, restaurant_id) = 1)
);
CREATE INDEX payments_company_id_idx ON payments (company_id) WHERE company_id IS NOT NULL;
CREATE INDEX payments_restaurant_id_idx ON payments (restaurant_id) WHERE restaurant_id IS NOT NULL;

-- ===== Tap to pay: phones remember their coupons; the cashier creates payment links =====
CREATE TABLE customer_devices (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash     TEXT NOT NULL UNIQUE,
  label        TEXT,
  created_at   TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE device_cards (
  device_id  UUID NOT NULL REFERENCES customer_devices(id) ON DELETE CASCADE,
  wallet_id  UUID NOT NULL REFERENCES guest_wallets(id) ON DELETE CASCADE,
  qr_version INTEGER NOT NULL,
  added_at   TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  PRIMARY KEY (device_id, wallet_id)
);
CREATE INDEX device_cards_wallet_id_idx ON device_cards (wallet_id);

CREATE TABLE payment_requests (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code          TEXT NOT NULL UNIQUE,
  restaurant_id UUID NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  amount        DECIMAL(12,2) NOT NULL CHECK (amount > 0),
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PAID', 'CANCELLED')),
  created_by    TEXT,
  created_at    TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ(3) NOT NULL,
  tx_id         UUID,
  device_id     UUID,
  paid_at       TIMESTAMPTZ(3)
);
CREATE INDEX payment_requests_created_at_idx ON payment_requests (created_at);

-- ===== Staff, audit, sign-in limits =====
CREATE TABLE staff_users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username      TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          "StaffRole" NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ(3) NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now(),
  actor      TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action     TEXT NOT NULL,
  target     TEXT,
  details    JSONB
);
CREATE INDEX audit_log_created_at_idx ON audit_log (created_at);

CREATE TABLE login_attempts (
  key          TEXT PRIMARY KEY,
  count        INTEGER NOT NULL,
  window_start TIMESTAMPTZ(3) NOT NULL
);

-- ===== History cannot be rewritten =====
CREATE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% cannot be changed or deleted', TG_TABLE_NAME; END $$;
CREATE TRIGGER transactions_frozen BEFORE UPDATE OR DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER audit_log_frozen    BEFORE UPDATE OR DELETE ON audit_log    FOR EACH ROW EXECUTE FUNCTION append_only();
CREATE TRIGGER payments_no_delete  BEFORE DELETE ON payments               FOR EACH ROW EXECUTE FUNCTION append_only();

-- The only change a payment accepts is being voided, once.
CREATE FUNCTION payment_void_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL
     OR (to_jsonb(NEW) - ARRAY['voided_at','voided_by','void_reason']) <> (to_jsonb(OLD) - ARRAY['voided_at','voided_by','void_reason'])
  THEN RAISE EXCEPTION 'A payment can only be voided'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER payments_void_only BEFORE UPDATE ON payments FOR EACH ROW EXECUTE FUNCTION payment_void_only();

-- Supabase exposes the public schema through its REST API. The app connects directly (role postgres),
-- so row level security with no policies blocks that API completely.
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

COMMIT;
