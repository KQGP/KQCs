# KQCs

KQCs is prepaid credit (SAR) for an organisation's guests or customers (a hotel, for example). The front desk issues a card with a **static QR code**; the holder shows it (phone or saved image) and the merchant's cashier (restaurant, grocery store, fuel station…) scans it in the browser. The central ledger deducts atomically, so there is no double-spending. Accounting invoices the client companies and pays the restaurants from the same ledger.

Stack: Next.js 14 (App Router) · Prisma + PostgreSQL (Supabase) · jose · html5-qrcode · Tailwind.

## Owner, administrators and archiving
- The built-in **owner** account (password `OWNER_PASSWORD`) is above every administrator: only the owner can create, change, disable or delete administrator accounts, **archive/restore** companies and merchants, and delete staff accounts.
- **Why archive instead of delete:** transactions, invoices and payouts are accounting records that must be kept. Archiving hides a company/merchant for good while keeping all its history, and is only allowed once everything is settled (no card balance, no unpaid or missing invoices for companies; nothing owed for merchants). Permanent delete exists only for accounts with no history at all (typos).
- Merchant types: restaurant, grocery store, fuel station, other.

## Card display and NFC (ESP32)
See `firmware/README.md`. The website detects a connected display automatically (Chrome/Edge on a PC) and shows the card you have open.

## Who can do what
| Role | Pages |
|---|---|
| **Administrator** | everything, including restaurants, companies, staff accounts and the audit log |
| **Accountant** | Accounting: overview, ledger, statements, invoices, restaurant payouts |
| **Reception** | Reception: issue passes, top up, extend, stop/resume/cancel cards, replace QR |
| **Restaurant cashier** | `/cashier`: charge, undo (10 min), full history with filters, payments received |

Sign in at `/login`. The built-in account **`owner`** uses `OWNER_PASSWORD` and is always an administrator. Create named accounts in Administration → Staff accounts. Every change is written to the audit log with the person's name.

## Cards
- **Defaults**: 75 SAR, 7 days, both adjustable per card (quick buttons 15/30/45/60 SAR and 1/3/7/14/30 days).
- **Stop / Resume**: temporary, the balance is kept. **Cancel**: permanent, the balance is voided.
- **Replace QR**: the old QR is rejected at once.
- **Disabling a company**: choose to keep its cards working (only block new cards) or stop all of them; enabling can resume the ones that disabling stopped.
- **Restaurant charges can only be cancelled by the restaurant cashier** (10 minutes). A cancelled charge stays one record, marked "Cancelled", on both the cashier and the hotel side.

## Accounting
Overview (KPIs, daily chart, top restaurants/companies) · Ledger (filter/search/export every transaction) · Statements (company or restaurant, printable, CSV) · Invoices (numbered `INV-00001`, VAT, mark paid, void, printable) · Payouts (balances, payment history, numbered `PAY-00001` vouchers). Set `ORG_ADDRESS` and `ORG_VAT_NUMBER` to print them on documents.

## Sending the card to the guest
Reception can save the guest's **WhatsApp number and/or email** (both optional) when issuing, and send from the Send panel (right after issuing, or from any record).
- **WhatsApp**: WhatsApp links can only pre-fill text, so the browser opens WhatsApp with the message and link ready and the person presses send there. The link shows a preview picture of the QR code (WhatsApp reads it from the page). On phones/tablets the **Share image** button sends the QR picture itself through WhatsApp; on a PC use **QR image** to download it and attach it. Fully automatic WhatsApp needs the WhatsApp Business API (not included).
- **Email**: sent by the server automatically, with the QR attached, the link and the Google Wallet button. Needs the `SMTP_*` settings.
- Saudi numbers can be typed as `05xxxxxxxx`; other countries need `+` or `00` and the country code.

## Google Wallet
The guest page has an **Add to Google Wallet** button (Android; Google Wallet on iPhone is only available in some countries). After the guest adds it, every balance change, stop/resume/cancel, extension, QR replacement and expiry updates the pass automatically (Google does not buzz the phone for these updates).
1. Google Pay & Wallet Console → create an issuer → copy the **Issuer ID**.
2. Google Cloud → enable the **Google Wallet API**, create a **service account**, create a **JSON key**.
3. Wallet Console → Users → invite the service account's email as a user of the issuer.
4. Vercel → `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON` (one line), optional `GOOGLE_WALLET_LOGO_URL`. Redeploy.
5. New issuers start in demo mode: only test accounts you list in the console can add passes until Google approves production access. Google also asks for its official button artwork; swap it in before going live.

## Self-test
`npm run selftest` checks phone/email cleanup, the Google Wallet calls, the email, and who may open which page (no database needed).

## Changing the website address (domain)
Nothing about the address is stored in the database: every QR code and link is built when it is shown, from the `APP_URL` setting in Vercel. To move to a new domain: Vercel -> Settings -> Environment Variables -> edit `APP_URL` to the new address (for example `https://kqcs.example.com`) -> Redeploy. All existing cards then show the new links. Links already sent by WhatsApp or email keep the old address, so keep the old address working or send them again. The cashier's code QR contains no address at all, and the cashier scanner ignores the domain in a link, so scanning is never affected.

## Setup
1. Supabase project → copy the pooled (6543) and session (5432) connection strings.
2. Run the SQL files in `prisma/migrations` (or the `update-*-parts.sql` files) in the Supabase SQL Editor.
3. Vercel → import the repo → add the variables from `.env.example`.
4. Sign in as `owner`, then add companies, restaurants and staff.

## Notes
- Failed-login throttling is stored in the database. `GET /api/health` is for uptime monitors. The expiry cron is `GET /api/cron/expire-passes` with `Authorization: Bearer $CRON_SECRET` (daily in `vercel.json`).
- All database transactions use `maxWait 10s / timeout 20s`; never call the global Prisma client from inside a `$transaction` (the pooler allows one connection).
- The QR is static: a screenshot works while the pass is active. Use *Replace QR* if one leaks.
