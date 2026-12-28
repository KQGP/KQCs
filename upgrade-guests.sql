BEGIN;
ALTER TABLE guest_wallets ADD COLUMN IF NOT EXISTS note TEXT;
CREATE TABLE IF NOT EXISTS guests (
  id_no TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, note TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL DEFAULT now());
ALTER TABLE guests ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS guest_wallets_ref_idx ON guest_wallets (room_or_ref);
UPDATE guest_wallets SET room_or_ref = trim(room_or_ref) WHERE room_or_ref <> trim(room_or_ref);
INSERT INTO guests (id_no, name, phone, email, created_at)
  SELECT DISTINCT ON (room_or_ref) room_or_ref, guest_name, phone, email, created_at
  FROM guest_wallets ORDER BY room_or_ref, created_at DESC
  ON CONFLICT DO NOTHING;
COMMIT;
