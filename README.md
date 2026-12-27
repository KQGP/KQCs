# KQCs

Prepaid credit (SAR) for an organisation's guests, employees or anyone else. The front desk issues a coupon with a static QR code, a partner scans it in the browser, and one central ledger handles deductions, invoices and payouts. Deductions are atomic, so a balance can't be spent twice.

**Stack:** Next.js 14 (App Router), Prisma, PostgreSQL (Supabase), jose, html5-qrcode, Tailwind.

## Quick start
1. Create a Supabase project and copy the pooled (6543) and session (5432) connection strings.
2. Run the SQL files in `prisma/migrations`, in order, in the Supabase SQL Editor.
3. Import the repo in Vercel and add the variables from `.env.example`.
4. Sign in at `/login` as `owner` (password: `OWNER_PASSWORD`), then add companies, partners and staff.

Commands: `npm run dev`, `npm run build`, `npm run typecheck`, `npm run selftest` (phone/email cleanup, Google Wallet calls, email, page access; no database needed).

## Roles
| Role | Can use |
|---|---|
| Owner | Everything. Only the owner manages administrators, archives or restores companies and partners, and deletes staff accounts |
| Administrator | Everything else, including partners, companies, staff and the audit log |
| Accountant | Overview, ledger, statements, invoices, payouts |
| Reception | Issue, top up, extend, stop, resume, cancel and re-QR coupons |
| Customer (no sign-in) | Coupon page, **My coupons** (`/cards`), confirm a payment (`/p/...`) |
| Partner cashier (`/cashier`) | Charge, undo within 10 minutes, history, payments received |

Every change is written to the audit log with the person's name.

## Partner users
Admin → **Partners** → **Users** adds any number of sign-ins to one partner. Each person signs in at `/cashier` with the partner ID, their username and their own password, and their name is recorded on each charge and undo. Leaving the username empty uses the partner's main password, as before. All users of a partner can do the same things.

Upgrading an existing installation: run `prisma/migrations/0011_partner_users/migration.sql` **before** deploying this version.

## Accounting
Double-entry books, upgrade steps and limits: see [ACCOUNTING.md](ACCOUNTING.md).

## Coupons
- Default: 75 SAR for 7 days, adjustable per coupon.
- **Stop / Resume** keeps the balance. **Cancel** voids it permanently.
- **Replace QR** rejects the old code at once. Use it if a screenshot leaks.
- Disabling a company can keep its coupons working or stop them all.
- Only the partner cashier can cancel a charge. It stays on record as "Cancelled".

## Pay by tap (no barcode scanning)
1. Opening a coupon link saves that coupon on the phone's browser (a random cookie; the database stores which coupons it holds).
2. The cashier types the amount on `/cashier` with the [display](firmware/README.md) (USB or Bluetooth) connected, and presses Tap to pay.
3. The customer taps or scans, picks a coupon if they have several, and confirms. The cashier page shows APPROVED.

- Cancelled and expired coupons are not listed. Stopped coupons are listed but cannot pay.
- **Replace QR** also removes the coupon from every phone. Reception sees how many phones hold a coupon.
- A payment link works once and for 3 minutes. Anyone who has a coupon link can save and pay with that coupon, as with its QR code.
- A phone only finds coupons saved in the **same browser**. Links opened inside another app's browser may need to be opened once in Safari or Chrome, or pasted on the payment page.

## Accounting
Dashboard, searchable ledger with export, printable statements with CSV, VAT invoices (`INV-00001`) and payout vouchers (`PAY-00001`). Set `ORG_ADDRESS` and `ORG_VAT_NUMBER` to print them on documents.

## Archiving
Accounting records are never lost. Archiving hides a company or partner and keeps its history, and needs everything settled first. Permanent delete works only for accounts with no history. Partner types: restaurant, grocery, fuel station, other.

## Sending coupons
- **WhatsApp:** opens with the message and link filled in; staff press send. **Share image** (phone) or **QR image** (PC) sends the picture.
- **Email:** sent automatically with QR, link and Wallet button (needs `SMTP_*`).
- Saudi numbers can be typed as `05xxxxxxxx`; others need `+` or `00` and the country code.

## Google Wallet
1. In the Google Pay & Wallet Console, create an issuer and copy its ID.
2. In Google Cloud, enable the Wallet API, create a service account and a JSON key.
3. In the Wallet Console, invite the service account email as a user.
4. In Vercel, set `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON` (one line) and optionally `GOOGLE_WALLET_LOGO_URL`, then redeploy.

New issuers are in demo mode (listed test accounts only) until Google approves them. Add Google's official button artwork before going live. Balance and status changes update passes automatically, without a phone notification.

## Coupon display and NFC (ESP32)
See [`firmware/README.md`](firmware/README.md). Chrome or Edge on a PC detects the display and shows the open coupon.

## Operations
- **Domain change:** edit `APP_URL` in Vercel and redeploy. Links already sent keep the old address, so keep it working or resend. Scanning is unaffected.
- **Health check:** `GET /api/health`.
- **Expiry cron:** `GET /api/cron/expire-passes` with `Authorization: Bearer $CRON_SECRET` (daily, `vercel.json`).
- **Login throttling** is stored in the database.
- **Transactions** use `maxWait 10s / timeout 20s`. Never call the global Prisma client inside `$transaction`, because the pooler allows one connection.
