# KQCs

Prepaid credit (SAR) for an organisation's guests, such as hotel guests. The front desk issues a card with a static QR code, a partner merchant scans it in the browser, and one central ledger handles deductions, invoices and payouts. Deductions are atomic, so a balance can't be spent twice.

**Stack:** Next.js 14 (App Router), Prisma, PostgreSQL (Supabase), jose, html5-qrcode, Tailwind.

## Quick start
1. Create a Supabase project and copy the pooled (6543) and session (5432) connection strings.
2. Run the SQL files in `prisma/migrations`, in order, in the Supabase SQL Editor.
3. Import the repo in Vercel and add the variables from `.env.example`.
4. Sign in at `/login` as `owner` (password: `OWNER_PASSWORD`), then add companies, merchants and staff.

Commands: `npm run dev`, `npm run build`, `npm run typecheck`, `npm run selftest` (phone/email cleanup, Google Wallet calls, email, page access; no database needed).

## Roles
| Role | Can use |
|---|---|
| Owner | Everything. Only the owner manages administrators, archives or restores companies and merchants, and deletes staff accounts |
| Administrator | Everything else, including merchants, companies, staff and the audit log |
| Accountant | Overview, ledger, statements, invoices, payouts |
| Reception | Issue, top up, extend, stop, resume, cancel and re-QR cards |
| Customer (no sign-in) | Card page, **My cards** (`/cards`), confirm a payment (`/p/...`) |
| Merchant cashier (`/cashier`) | Charge, undo within 10 minutes, history, payments received |

Every change is written to the audit log with the person's name.

## Cards
- Default: 75 SAR for 7 days, adjustable per card.
- **Stop / Resume** keeps the balance. **Cancel** voids it permanently.
- **Replace QR** rejects the old code at once. Use it if a screenshot leaks.
- Disabling a company can keep its cards working or stop them all.
- Only the merchant cashier can cancel a charge. It stays on record as "Cancelled".

## Pay by tap (no barcode scanning)
1. Opening a card link saves that card on the phone's browser (a random cookie; the database stores which cards it holds).
2. The cashier types the amount on `/cashier` with the [display](firmware/README.md) (USB or Bluetooth) connected, and presses Tap to pay.
3. The customer taps or scans, picks a card if they have several, and confirms. The cashier page shows APPROVED.

- Cancelled and expired cards are not listed. Stopped cards are listed but cannot pay.
- **Replace QR** also removes the card from every phone. Reception sees how many phones hold a card.
- A payment link works once and for 3 minutes. Anyone who has a card link can save and pay with that card, as with its QR code.
- A phone only finds cards saved in the **same browser**. Links opened inside another app's browser may need to be opened once in Safari or Chrome, or pasted on the payment page.

## Accounting
Dashboard, searchable ledger with export, printable statements with CSV, VAT invoices (`INV-00001`) and payout vouchers (`PAY-00001`). Set `ORG_ADDRESS` and `ORG_VAT_NUMBER` to print them on documents.

## Archiving
Accounting records are never lost. Archiving hides a company or merchant and keeps its history, and needs everything settled first. Permanent delete works only for accounts with no history. Merchant types: restaurant, grocery, fuel station, other.

## Sending cards
- **WhatsApp:** opens with the message and link filled in; staff press send. **Share image** (phone) or **QR image** (PC) sends the picture.
- **Email:** sent automatically with QR, link and Wallet button (needs `SMTP_*`).
- Saudi numbers can be typed as `05xxxxxxxx`; others need `+` or `00` and the country code.

## Google Wallet
1. In the Google Pay & Wallet Console, create an issuer and copy its ID.
2. In Google Cloud, enable the Wallet API, create a service account and a JSON key.
3. In the Wallet Console, invite the service account email as a user.
4. In Vercel, set `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON` (one line) and optionally `GOOGLE_WALLET_LOGO_URL`, then redeploy.

New issuers are in demo mode (listed test accounts only) until Google approves them. Add Google's official button artwork before going live. Balance and status changes update passes automatically, without a phone notification.

## Card display and NFC (ESP32)
See [`firmware/README.md`](firmware/README.md). Chrome or Edge on a PC detects the display and shows the open card.

## Operations
- **Domain change:** edit `APP_URL` in Vercel and redeploy. Links already sent keep the old address, so keep it working or resend. Scanning is unaffected.
- **Health check:** `GET /api/health`.
- **Expiry cron:** `GET /api/cron/expire-passes` with `Authorization: Bearer $CRON_SECRET` (daily, `vercel.json`).
- **Login throttling** is stored in the database.
- **Transactions** use `maxWait 10s / timeout 20s`. Never call the global Prisma client inside `$transaction`, because the pooler allows one connection.
