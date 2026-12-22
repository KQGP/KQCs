-- Safe to run more than once. Adds composite/covering indexes for overview, ledger, statements, and payouts.
CREATE INDEX IF NOT EXISTS "transactions_created_at_status_type_idx" ON "transactions"("created_at" DESC, "status", "type");
CREATE INDEX IF NOT EXISTS "guest_wallets_created_at_idx" ON "guest_wallets"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "settlements_created_at_idx" ON "settlements"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "invoices_status_idx" ON "invoices"("status");
CREATE INDEX IF NOT EXISTS "invoices_created_at_idx" ON "invoices"("created_at" DESC);
