-- Tax is no longer charged. Remove the tax accounts, unless old invoices already posted to them
-- (journal history is never rewritten). Safe to run more than once.
DELETE FROM "accounts" a WHERE a."code" IN ('1200', '2100')
  AND NOT EXISTS (SELECT 1 FROM "journal_lines" l WHERE l."account_code" = a."code");
