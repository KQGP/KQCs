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
