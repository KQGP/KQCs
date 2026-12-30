-- ===== card numbers =====
-- Gives every card a short number (C-00001...). Existing cards are numbered oldest first. Safe to run more than once.
BEGIN;
ALTER TABLE guest_wallets ADD COLUMN IF NOT EXISTS card_no INTEGER;
CREATE SEQUENCE IF NOT EXISTS guest_wallets_card_no_seq OWNED BY guest_wallets.card_no;
LOCK TABLE guest_wallets IN EXCLUSIVE MODE;
UPDATE guest_wallets w SET card_no = n.no
  FROM (SELECT id, (SELECT COALESCE(MAX(card_no), 0) FROM guest_wallets) + row_number() OVER (ORDER BY created_at, id) AS no
        FROM guest_wallets WHERE card_no IS NULL) n
  WHERE w.id = n.id;
SELECT setval('guest_wallets_card_no_seq', GREATEST((SELECT COALESCE(MAX(card_no), 0) FROM guest_wallets), 1), EXISTS (SELECT 1 FROM guest_wallets));
ALTER TABLE guest_wallets ALTER COLUMN card_no SET DEFAULT nextval('guest_wallets_card_no_seq');
ALTER TABLE guest_wallets ALTER COLUMN card_no SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guest_wallets_card_no_key ON guest_wallets (card_no);
COMMIT;
