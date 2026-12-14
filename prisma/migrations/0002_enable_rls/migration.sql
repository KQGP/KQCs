-- Supabase exposes the public schema through its REST API using the anon key.
-- This app talks to Postgres directly (Prisma, role postgres bypasses RLS), so enabling RLS with
-- NO policies blocks all anon/authenticated API access to these tables.
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "guest_wallets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "restaurants" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY;
