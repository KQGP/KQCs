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
