-- ===== guest company =====
BEGIN;
ALTER TABLE guests ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES companies(id) ON DELETE SET NULL;
-- Existing guests get the company of their newest card.
UPDATE guests g SET company_id = w.company_id
  FROM (SELECT DISTINCT ON (room_or_ref) room_or_ref, company_id FROM guest_wallets ORDER BY room_or_ref, created_at DESC) w
  WHERE w.room_or_ref = g.id_no AND g.company_id IS NULL;
COMMIT;
