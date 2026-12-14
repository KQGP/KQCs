-- Safe to run more than once.
ALTER TABLE "restaurants" ADD COLUMN IF NOT EXISTS "code" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "restaurants_code_key" ON "restaurants"("code");

CREATE TABLE IF NOT EXISTS "settlements" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "restaurant_id" UUID NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "note" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "settlements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "settlements_amount_pos" CHECK ("amount" > 0),
  CONSTRAINT "settlements_restaurant_fkey" FOREIGN KEY ("restaurant_id") REFERENCES "restaurants"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "settlements_restaurant_id_created_at_idx" ON "settlements"("restaurant_id", "created_at");
ALTER TABLE "settlements" ENABLE ROW LEVEL SECURITY;
