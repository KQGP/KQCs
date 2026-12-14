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
