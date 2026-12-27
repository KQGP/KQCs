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
