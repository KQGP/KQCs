-- Safe to run more than once.
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "phone" TEXT;
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "email" TEXT;
ALTER TABLE "guest_wallets" ADD COLUMN IF NOT EXISTS "wallet_added_at" TIMESTAMPTZ(3);
