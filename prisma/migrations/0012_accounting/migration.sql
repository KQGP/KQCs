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

-- Last line of defence: balances can never go negative. (NOT VALID: applies to every new change.)
ALTER TABLE "guest_wallets" DROP CONSTRAINT IF EXISTS "guest_wallets_balance_not_negative";
ALTER TABLE "guest_wallets" ADD CONSTRAINT "guest_wallets_balance_not_negative" CHECK ("current_balance" >= 0) NOT VALID;
ALTER TABLE "restaurants" DROP CONSTRAINT IF EXISTS "restaurants_payable_not_negative";
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_payable_not_negative" CHECK ("payable_balance" >= 0) NOT VALID;

ALTER TABLE "billed_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "journal_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "journal_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "books_state" ENABLE ROW LEVEL SECURITY;
COMMIT;
