-- Extra sign-ins for a partner (restaurant, grocery, fuel station...). Safe to run more than once.
CREATE TABLE IF NOT EXISTS "partner_users" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "restaurant_id" UUID NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "username" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "password_hash" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "session_version" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "partner_users_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "partner_users_restaurant_id_username_key" ON "partner_users"("restaurant_id", "username");
ALTER TABLE "partner_users" ENABLE ROW LEVEL SECURITY;

-- Who created a tap/scan payment link, so the sale is recorded under that person.
ALTER TABLE "payment_requests" ADD COLUMN IF NOT EXISTS "created_by" TEXT;
