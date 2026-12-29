# KQCs system documentation

Dec 29, 2026 · @KQG

## Overview

KQCs is a prepaid coupon system: a front desk gives a guest credit in SAR, the guest spends it at partners by QR code or phone tap, and accounting bills the company and pays the partner. It works in English and Arabic.

This document describes version 4.0.0 of the code, including the latest fixes for live refresh, undo rules, device counts and the Arabic chart.

### The problem it solves

A company wants its guests or workers to buy food, groceries or fuel without cash. KQCs controls who can spend, how much, until when and where. It records every riyal in double-entry books.

### Who is involved

| Party | What they do | How they get in |
| --- | --- | --- |
| Owner | Full control, including administrator accounts, archiving and deleting staff | Username `owner`, password from server settings |
| Administrator | Manages partners, companies and staff, and everything below | Staff sign-in |
| Reception (staff) | Issues and manages coupons and guest records | Staff sign-in |
| Accountant | Books, invoices, statements, partner payouts | Staff sign-in |
| Partner cashier | Charges coupons, undoes own charges, sees own sales and payments | Partner ID and password on the cashier page |
| Guest | Holds a coupon on a phone and pays with it | A private link, no account |
| Company | Funds the credit and pays invoices | Does not sign in |

### Glossary

| Term | Meaning |
| --- | --- |
| Coupon (card, wallet) | One guest’s prepaid balance with an expiry date |
| Partner (merchant, restaurant) | A business where coupons are spent: restaurant, grocery, fuel or other |
| Charge (redemption) | Money taken from a coupon by a partner |
| Undo (reversal) | A second entry that cancels a charge. The original is never edited |
| Settlement (payout) | Money paid to a partner |
| Invoice | A bill to a company for what its guests bought |
| Tap payment | The cashier’s display shows a payment link and the guest confirms it on their phone |

## Architecture and technology

KQCs is a single Next.js application backed by one PostgreSQL database. Every device talks to it over HTTPS; only the card display connects by cable or Bluetooth to the browser beside it.

![Diagram: One web app and one database serve every screen (system architecture)](images/chart-60d17342f3a169a3.png)

+ Staff browser · Reception, accounting, administration
+ Cashier page · Camera QR scanner, installable on a phone
+ Guest phone · Card page, My coupons, payment link
+ Card display · ESP32 screen and optional NFC tag
+ Next.js 15 application on Vercel
  + Pages (React 19) · English and Arabic · Live polling of /api/live · In-memory data cache
  + API routes · Middleware role check · Second check in each route · Daily expiry job
  + Domain library · Ledger: charge and undo · Signed tokens and codes · Prisma data access
+ PostgreSQL (Supabase) · Operational tables and double-entry books · Triggers post journals and block edits · Row locks stop double spending
+ Optional services · Google Wallet passes · SMTP email; WhatsApp links
+ Staff browser → Next.js 15 application on Vercel: HTTPS
+ Cashier page → Next.js 15 application on Vercel
+ Guest phone → Next.js 15 application on Vercel
+ Card display ↔ Cashier page: USB or Bluetooth
+ Next.js 15 application on Vercel → PostgreSQL (Supabase)
+ Next.js 15 application on Vercel → Optional services
+ Cashier page — Guest phone

The database, not only the code, protects money: locks, unique keys and triggers hold even if a request is repeated.

### Technology stack

| Layer | Technology | Used for |
| --- | --- | --- |
| Web framework | Next.js 15, React 19, TypeScript | Pages and API |
| Styling and icons | Tailwind CSS, lucide-react | Interface |
| Data access | Prisma 5 and raw SQL | Queries and transactions |
| Database | PostgreSQL on Supabase | Data, locks, triggers |
| Sessions and tokens | jose (HS256 JWT), bcryptjs, HMAC | Sign-in and QR codes |
| QR | qrcode, html5-qrcode | Draw and scan |
| Email and wallet | nodemailer, google-auth-library | Sending cards |
| Hosting | Vercel (region `syd1`), daily cron | Running the app |
| Hardware | ESP32, LovyanGFX, NimBLE, ST25DV16K | Card display |

### Code layout

| Path | Content |
| --- | --- |
| `src/app/(staff)/` | Reception, guests, accounting and administration screens |
| `src/app/cashier/` | Partner cashier page |
| `src/app/pass/`, `cards/`, `p/` | Guest card, My coupons, payment link |
| `src/app/api/` | All server endpoints |
| `src/lib/` | Ledger, auth, tokens, statements, live refresh, device link |
| `src/components/` | Shared interface parts |
| `prisma/schema.prisma`, `database.sql` | Data model and database script |
| `firmware/kqcs-display/` | Card display program |
| `scripts/selftest.ts` | Automated checks |

### How screens stay current

Open pages ask `/api/live` for a small change stamp every 2 seconds, or every 5 seconds after 5 idle minutes. They reload data only when the stamp changes. Hidden tabs pause. Guest card and My coupons pages check every 2 seconds.

## Roles and use cases

Access is by role. Administrators and the owner can also do everything Reception and Accountant can.

![Diagram: Who can do what in KQCs (use case diagram · 6 actors)](images/chart-4d84843dc0f67de9.png)

*The text below describes the image above and may be incomplete or inexact.*

+ Accountant
+ Admin
+ Cashier
+ Guest
+ Owner
+ Issue a coupon
+ Top up, extend, stop, resume
+ Send by WhatsApp or email
+ Manage guests and reports
+ Invoice companies
+ Pay partners
+ Books, statements, ledger
+ Manage partners and users
+ Manage companies and limits
+ Cancel a coupon
+ Read the audit log
+ Charge by scanning QR
+ Charge by tap or payment link
+ Undo own charge
+ See sales and payouts
+ Open card and show QR
+ Confirm a tap payment
+ Keep cards on the phone
+ Create administrators
+ Delete staff accounts
+ Archive settled parties
+ Restore archived parties
+ Issue a coupon — Manage guests and reports: Reception
+ Issue a coupon — Top up, extend, stop, resume; Send by WhatsApp or email
+ Invoice companies — Pay partners; Books, statements, ledger
+ Manage partners and users — Manage companies and limits; Cancel a coupon; Read the audit log
+ Charge by scanning QR — Charge by tap or payment link; Undo own charge; See sales and payouts
+ Open card and show QR — Confirm a tap payment; Keep cards on the phone
+ Create administrators — Delete staff accounts; Archive settled parties; Restore archived parties

### Permission matrix

| Action | Owner | Admin | Reception | Accountant | Cashier |
| --- | --- | --- | --- | --- | --- |
| Issue, top up, extend, stop, resume, replace QR | Yes | Yes | Yes | No | No |
| Cancel a coupon | Yes | Yes | No | No | No |
| Manage guests | Yes | Yes | Yes | No | No |
| Change a guest ID, delete a guest | Yes | Yes | No | No | No |
| Invoices, payouts, books, statements | Yes | Yes | No | Yes | No |
| Close or reopen a period | Yes | Yes | No | No | No |
| Partners, companies, staff, audit log | Yes | Yes | No | No | No |
| Create or remove administrators | Yes | No | No | No | No |
| Delete staff, archive, restore | Yes | No | No | No | No |
| Charge a coupon | No | No | No | No | Yes |
| Undo a charge | No | No | No | No | Own only |

### Key use cases in detail

**UC-1 Issue a coupon** (Reception)

- Before: the company exists, is enabled and has credit room.
- Steps: pick company, enter guest name and ID, amount and validity (1 to 365 days or an exact date), then issue.
- After: the coupon is Active, the guest is saved, and a QR and link are ready to send.
- Refused when: company disabled, credit limit exceeded, invalid amount, or expiry not in the future.

**UC-2 Charge by QR scan** (Cashier)

- Before: cashier signed in, coupon active.
- Steps: type the amount, press Pay, scan the guest’s code.
- After: balance reduced, partner is owed the amount, books updated.
- Refused when: bad or replaced code, stopped, cancelled, expired, or not enough balance. The cashier never sees the balance.

**UC-3 Pay by tap** (Cashier and Guest)

- Before: a card display is connected and the guest’s phone has a saved card.
- Steps: cashier presses Pay, guest taps or scans the display, picks a card and confirms.
- After: same result as a scan. The link lasts 180 seconds and can be paid once.

**UC-4 Undo a charge** (Cashier)

- Steps: press Undo on the result screen or in History, then confirm.
- Refused when: another cashier made it, over 10 minutes old, already undone, coupon paused, cancelled or expired, or the partner was already paid.

**UC-5 Bill a company** (Accountant)

- Steps: choose the company and a date up to yesterday, preview, create the invoice, later mark it paid.
- After: the purchases are locked to that invoice and cannot be billed again.

**UC-6 Pay a partner** (Accountant)

- Steps: choose the partner, enter an amount up to what is owed, add a note.
- After: a numbered voucher (PAY-00001) is recorded. A mistaken payout can be voided with a reason.

## Data model

The database has 19 tables. A transaction ties a coupon to a partner, and triggers copy every money event into the books.

### Operational tables

![Chart: Every charge links a coupon to a partner (ER diagram · operational tables)](images/chart-780eb0559fbc1c4a.png)

+ companies · id PK · name, contact\_email · credit\_limit · active, archived\_at
+ guest\_wallets · id PK, company\_id FK · guest\_name, room\_or\_ref · current\_balance, expires\_at · status, stop\_reason, qr\_version
+ device\_cards · device\_id PK FK · wallet\_id PK FK · qr\_version · added\_at
+ invoices · id PK, company\_id FK · number (unique) · period\_from, period\_to · total, status, lines
+ transactions · id PK, wallet\_id FK · restaurant\_id FK · type, amount, status, actor · reverses\_id FK (self)
+ customer\_devices · id PK · key\_hash (unique) · label · last\_seen\_at
+ billed\_transactions · transaction\_id PK FK · invoice\_id FK · one bill per purchase
+ restaurants (partners) · id PK, code (unique) · name, kind, pin\_code · payable\_balance · active, session\_version
+ partner\_users · id PK, restaurant\_id FK · username, name · password\_hash · active, session\_version
+ guests · id\_no PK · name, phone, email · matches room\_or\_ref · (no foreign key)
+ settlements (payouts) · id PK, restaurant\_id FK · number (unique), amount · created\_by · voided\_at, void\_reason
+ payment\_requests · id PK, restaurant\_id FK · code (unique), amount · status, expires\_at · tx\_id, device\_id, created\_by
+ companies — guest\_wallets: 1 · N
+ guest\_wallets — device\_cards: 1 · N
+ device\_cards — customer\_devices: N · 1
+ guest\_wallets — transactions: 1 · N
+ companies — invoices: 1 · N
+ invoices — billed\_transactions: 1 · N
+ transactions — billed\_transactions: 1 · 0..1
+ transactions — restaurants (partners): N · 1
+ restaurants (partners) — partner\_users: 1 · N
+ restaurants (partners) — settlements (payouts): 1 · N
+ restaurants (partners) — payment\_requests: 1 · N

### Accounting tables

![Diagram: Each journal entry holds balanced lines (ER diagram · accounting tables)](images/chart-b15d5ea2dae4b1ef.png)

+ journal\_entries · id PK, number (no gaps) · entry\_date, memo · source + source\_id (unique) · reverses\_id FK, created\_by
+ journal\_lines · id PK, entry\_id FK · account\_code FK · debit or credit · company\_id, restaurant\_id
+ accounts · code PK (4 digits) · name\_en, name\_ar · type · control (system only)
+ books\_state · id PK (single row) · last\_number · lock\_date (closed period)
+ journal\_entries — journal\_lines: 1 · N
+ journal\_lines — accounts: N · 1
+ journal\_entries — books\_state: numbers

### Data dictionary

| Table | Holds | Important rules |
| --- | --- | --- |
| `companies` | Funding companies | Credit limit 0 means no limit |
| `guests` | Guest directory | Keyed by ID number |
| `guest_wallets` | Coupons | Balance can never be negative; serial and token unique |
| `restaurants` | Partners of any kind | Owed balance can never be negative |
| `partner_users` | Extra partner sign-ins | Username unique per partner |
| `transactions` | Credit, charges, voids, undos | Cannot be edited or deleted; one undo per charge; unique request key |
| `payment_requests` | Tap payment links | Pending, Paid or Cancelled |
| `customer_devices` | Guest phones | Only a hash of the cookie key is stored |
| `device_cards` | Cards saved on phones | Removed with its card or phone |
| `invoices` | Bills to companies | Number unique; Issued, Paid or Void |
| `billed_transactions` | What each invoice covers | A transaction can be billed only once |
| `settlements` | Payouts to partners | Amount above zero; voided, not deleted |
| `accounts` | Chart of accounts | Control accounts take no manual entries |
| `journal_entries` | Journal headers | Cannot be edited or deleted |
| `journal_lines` | Debit and credit lines | Entry must balance at commit |
| `books_state` | Entry counter and closing date | Single row |
| `staff_users` | Staff sign-ins | Role: Admin, Accountant or Staff |
| `audit_log` | Who did what | Append-only |
| `login_attempts` | Failed sign-in counters | 5-minute window |

### Enumerations

| Name | Values |
| --- | --- |
| Coupon status | `ACTIVE`, `SUSPENDED`, `EXPIRED` |
| Stop reason | `MANUAL`, `COMPANY`, `CANCELLED` |
| Transaction type | `ISSUANCE`, `REDEMPTION`, `REVERSAL`, `EXPIRY_VOID` |
| Transaction status | `APPROVED`, `DECLINED` |
| Invoice status | `ISSUED`, `PAID`, `VOID` |
| Partner kind | `RESTAURANT`, `GROCERY`, `FUEL`, `OTHER` |
| Staff role | `ADMIN`, `ACCOUNTANT`, `STAFF` |

Money is stored as `DECIMAL(12,2)` (journal lines `DECIMAL(14,2)`). Times are stored with time zone, and business days are Riyadh days (UTC+3).

## Coupon lifecycle and business rules

A coupon can pay only while it is Active and before its expiry time.

![Diagram: Stopped coupons can return; cancelled and expired ones cannot (state diagram · coupon lifecycle)](images/chart-b338f9131139ba9c.png)

+ Active · Can pay, top up, undo 🟢
+ Stopped · Balance kept, no payments 🟡
+ Expired · Remaining credit voided
+ Cancelled · Remaining credit voided 🔴
+ ● → Active: issue
+ Active → Stopped: Stop, or company disabled
+ Stopped → Active: Resume
+ Active → Expired: time runs out
+ Stopped → Cancelled: admin cancels
+ Active → Cancelled: cancel
+ Stopped → Expired: time out

A coupon past its time counts as expired at once. The stored status changes when the daily job runs at 00:00 Riyadh time.

### Rules by action

| Action | Allowed when | Effect |
| --- | --- | --- |
| Issue | Company enabled and within credit limit | New coupon and credit entry |
| Top up | Active and not past expiry | Balance rises; limit checked again |
| Extend | Not Cancelled or Expired status | Adds 1 to 365 days from the later of now or old expiry |
| Stop | Active | Payments and undo refused |
| Resume | Stopped and not past expiry | Back to Active |
| Cancel | Admin only; not already closed | Balance set to zero and recorded as void |
| Replace QR | Not cancelled | Old codes, links and saved phones stop working |
| Disable company | Admin | Optionally stops all its active cards; enabling can resume them |

### Payment checks, in order

1. The amount is above zero with at most two decimals.
2. The code is genuine and its QR version is current.
3. The request key is new. A repeat returns the first result and charges once.
4. The coupon is not stopped or cancelled.
5. The coupon is not expired.
6. The balance covers the amount.

A tap payment also needs an unexpired payment link, an enabled partner and a card saved on that phone.

### Undo checks

1. The charge exists, was approved and belongs to this partner.
2. The signed-in cashier is the one who made it.
3. It is at most 10 minutes old.
4. It has not been undone already.
5. The coupon is Active and not expired.
6. The partner has not already been paid for the amount.

### Credit limit

A company’s limit caps its unspent credit on live coupons, including stopped ones. Cancelled and expired coupons do not count. A limit of 0 means no cap.

### Archiving and deleting

- A company is archived only with no coupon balance, no unpaid invoice and nothing left to invoice.
- A partner is archived only when nothing is owed.
- Companies with coupons or invoices, partners with history and guests with cards cannot be deleted.

## Core flows

Three flows cover daily work: issuing a coupon, paying by scan and paying by tap.

### Issue and deliver a coupon

![Chart: Opening the link saves the card and updates reception (sequence · issue a coupon)](images/chart-04b89bc74d5c37d5.png)

*The text below describes the image above and may be incomplete or inexact.*

+ Receptionist
+ Reception page
+ Server
+ Guest phone
+ Receptionist → Reception page: 1. Fill the issue form
+ Reception page → Server: 2. Check limit, create coupon
+ Server ⇢ Reception page: 3. Link and QR
+ Reception page → Guest phone: 4. Send by WhatsApp, email or QR
+ Guest phone → Server: 5. Open link: card saved on phone
+ Server ⇢ Guest phone: 6. Balance, QR and history
+ Reception page → Server: 7. Change stamp differs: reload list

### Pay by QR scan

![Chart: A scan payment is one locked database transaction (sequence · pay by QR scan)](images/chart-9cce60d755fffcd6.png)

*The text below describes the image above and may be incomplete or inexact.*

+ Cashier
+ Cashier page
+ API and ledger
+ Database
+ Cashier → Cashier page: 1. Type amount, scan QR
+ Cashier page → API and ledger: 2. POST /api/redeem
+ API and ledger → Database: 3. Lock the coupon row
+ API and ledger → Database: 4. Check key, code, status, balance
+ API and ledger → Database: 5. Deduct, add to partner, record
+ Database ⇢ API and ledger: 6. Commit with journal entry
+ API and ledger ⇢ Cashier page: 7. Approved or declined
+ Cashier page ⇢ Cashier: 8. Green or red screen, sound

The row lock makes two scans of the same card wait in line, so a balance cannot be spent twice. If the network drops, Retry reuses the same request key and charges once.

### Pay by tap or payment link

![Chart: Tap payment: the guest confirms on their own phone (sequence · pay by tap)](images/chart-f4768cc1a8e9ad81.png)

*The text below describes the image above and may be incomplete or inexact.*

+ Cashier page
+ Card display
+ Server
+ Guest phone
+ Link lasts 180 seconds and can be paid once
+ Cashier page → Server: 1. Press Pay: create payment request
+ Cashier page → Card display: 2. Send link to show (USB or Bluetooth)
+ Guest phone → Card display: 3. Tap or scan the display
+ Guest phone → Server: 4. Open link, choose a card, confirm
+ Server ⇢ Guest phone: 5. Paid, with remaining balance
+ Cashier page → Server: 6. Check the request every second
+ Server ⇢ Cashier page: 7. Paid: show approved
+ Cashier page → Card display: 8. Clear the display

The camera and the display run together after Pay. Scanning a card first closes the tap link before charging.

### Undo a charge

1. The cashier presses Undo and confirms.
2. The server locks the coupon, then the partner.
3. It runs the six undo checks.
4. It returns the credit, lowers what the partner is owed and adds a reversal entry linked to the charge.
5. The books get a mirror journal entry, and an audit record is written.

## Accounting and money

Every purchase, undo, invoice, payment and payout is journalled by database triggers in the same commit, so money cannot move without a balanced entry.

![Diagram: The operator sits between the company and the partner (money flow and journal entries)](images/chart-c0818a0204a68c95.png)

+ Company · funds guest credit
+ 1\. Coupon issued (highlighted) · no journal entry yet
+ Guest · holds the balance
+ 2\. Purchase at partner · partner is now owed
+ 3\. Invoice the company (highlighted) · then record payment
+ 4\. Pay the partner · payout voucher
+ Dr 2000, Cr 1000 · Dr 1100, Cr 1150; paid: Dr 1000, Cr 1100 · Dr 1150, Cr 2000
+ Company → 1. Coupon issued
+ 1\. Coupon issued → Guest
+ Guest → 2. Purchase at partner
+ 2\. Purchase at partner → 3. Invoice the company
+ 3\. Invoice the company → 4. Pay the partner

Issuing credit posts nothing to the books. The company owes money only when its guests buy.

### Journal entries

| Event | Debit | Credit |
| --- | --- | --- |
| Purchase | 1150 Unbilled receivables | 2000 Partner payables |
| Undo | 2000 Partner payables | 1150 Unbilled receivables |
| Invoice created | 1100 Accounts receivable | 1150 Unbilled receivables |
| Invoice paid | 1000 Bank | 1100 Accounts receivable |
| Partner payout | 2000 Partner payables | 1000 Bank |
| Void or unpay | Mirror of the original entry | Mirror of the original entry |

### Chart of accounts

| Code | Account | Type | Manual entries |
| --- | --- | --- | --- |
| 1000 | Bank | Asset | Yes |
| 1100 | Accounts receivable | Asset | No |
| 1150 | Unbilled receivables | Asset | No |
| 2000 | Partner payables | Liability | No |
| 3000 | Owner capital | Equity | Yes |
| 4000 | Service fee income | Revenue | Yes |
| 4900 | Other income | Revenue | Yes |
| 5000 | Bank charges | Expense | Yes |
| 5900 | Other expenses | Expense | Yes |

Tax is no longer charged. Accounts 1200 and 2100 remain only if old invoices used them.

### Invoices

- Numbered `INV-00001` onwards. Billing runs up to yesterday at the latest.
- A purchase undone before billing nets to nothing. An undo of an already billed purchase appears as a negative line.
- Issued can become Paid or Void. Paid can return to Issued. Both corrections need a reason.

### Books and reports

- Reports: journal, general ledger, trial balance, income statement, balance sheet and statements, with CSV or print output.
- Manual entries must balance, use 2 to 40 lines and avoid system accounts. They are corrected by reversal.
- A closed period rejects any new entry dated on or before the closing date.

### Integrity checks

The Books page proves six things: entries balance, every charge is journalled, partner payables match, receivables match unpaid invoices, unbilled matches uninvoiced purchases, and coupon balances match their history.

## User guide, screen by screen

Staff screens sit in a sidebar grouped as Front desk, Accounting and Administration. Each person sees only the groups their role allows. The language button switches English and Arabic.

### Front desk

| Screen | Address | What you do there |
| --- | --- | --- |
| Reception | `/reception` | Issue coupons; search and filter them; open one to top up, extend, stop, resume, cancel, replace its QR, edit contacts, send it, and see its history and saved phones |
| Guests | `/guests` | Search by name, ID, phone or company; add or edit guests; view a guest statement by period; print or email it |

### Accounting

| Screen | Address | What you do there |
| --- | --- | --- |
| Overview | `/erp` | Totals and the daily chart for a period |
| Books | `/erp/books` | Journal, ledger, trial balance, income statement, balance sheet, checks, manual entries, period closing |
| Transactions | `/erp/ledger` | Every operation with filters by type, status, partner, company or guest; CSV export |
| Statements | `/erp/statements` | Company or partner statement for a period; create an invoice |
| Invoices | `/erp/invoices` | Open, print, mark paid or unpaid, void |
| Partner payouts | `/erp/payouts` | See what is owed, record payouts, print vouchers, void mistakes |

### Administration

| Screen | Address | What you do there |
| --- | --- | --- |
| Partners | `/admin/partners` | Add partners, set ID and password, type, enable or disable, manage their users |
| Companies | `/admin/companies` | Add companies, set credit limits, enable or disable, archive |
| Staff accounts | `/admin/staff` | Create accounts, set roles, reset passwords |
| Audit log | `/admin/audit` | See who did what and when |
| My account | `/account` | Change your own password |

### Partner cashier (`/cashier`)

- **Sign in** with the partner ID and password. An extra user also enters their username. Remember me lasts 30 days, otherwise 12 hours.
- **Pay:** type the amount and press Pay, then scan the guest’s QR or let them tap the display.
- **History:** filter by period. Undo appears only on your own charges that can still be undone.
- **Payments:** payouts received from the operator.
- The page can be installed on a phone like an app.

### Guest

| Page | Address | What the guest sees |
| --- | --- | --- |
| Card | `/pass/…` | Balance, QR, expiry, history, Add to Google Wallet |
| My coupons | `/cards` | Every card saved on this phone; cancelled, expired and replaced cards leave by themselves |
| Payment | `/p/…` | The amount and partner; choose a card and confirm |

## API reference

The server has 46 endpoints. All exchange JSON unless noted, and errors return an `error` message with a 4xx status.

### Sign-in and system

| Endpoint | Methods | Access | Purpose |
| --- | --- | --- | --- |
| `/api/auth/login` | POST | Public | Staff sign-in |
| `/api/auth/logout` | POST | Public | Sign out |
| `/api/auth/me` | GET | Public | Current user |
| `/api/auth/password` | POST | Staff | Change own password |
| `/api/live` | GET | Staff or cashier | Change stamp |
| `/api/health` | GET | Public | Health check |
| `/api/cron/expire-passes` | GET | Cron secret | Nightly expiry |

### Coupons, guests and companies

| Endpoint | Methods | Access | Purpose |
| --- | --- | --- | --- |
| `/api/passes/create` | POST | Admin, Reception | Issue |
| `/api/passes/list` | GET | Admin, Reception | Search coupons |
| `/api/passes/detail` | GET | Admin, Reception | One coupon with history |
| `/api/passes/adjust` | POST | Admin, Reception | Top up, extend, stop, resume, cancel, replace QR |
| `/api/passes/contact` | POST | Admin, Reception | Update phone, email, note |
| `/api/passes/send` | POST | Admin, Reception | Email, or log a WhatsApp send |
| `/api/passes/[token]/state` | GET | Card link | Live balance and status |
| `/api/passes/[token]/qr` | GET | Card link | QR image |
| `/api/passes/[token]/google` | GET | Card link | Google Wallet |
| `/api/guests` | GET, POST, DELETE | Admin, Reception | Guest directory; delete is Admin only |
| `/api/guests/send` | POST | Admin, Reception | Email a guest statement |
| `/api/companies` | GET, POST, PATCH, DELETE | Read: staff; write: Admin | Companies |

### Cashier, guest phone and display

| Endpoint | Methods | Access | Purpose |
| --- | --- | --- | --- |
| `/api/cashier/login` | POST | Public | Partner sign-in |
| `/api/cashier/me` | GET, DELETE | Cashier | Session and sign out |
| `/api/redeem` | POST | Cashier | Charge a scanned code |
| `/api/cashier/undo` | POST | Cashier | Undo own charge |
| `/api/cashier/history` | GET | Cashier | Own partner’s sales |
| `/api/cashier/payments` | GET | Cashier | Payouts received |
| `/api/terminal/login` | POST | Public | Token for a terminal |
| `/api/terminal/charge` | POST | Terminal | Create payment request |
| `/api/terminal/charge/[id]` | GET, DELETE | Terminal | Check or cancel it |
| `/api/terminal/undo` | POST | Terminal | Undo own charge |
| `/api/p/[code]/pay` | POST | Saved phone | Confirm a tap payment |
| `/api/wallet/link` | GET, POST, DELETE | Saved phone | List, save, remove cards |

### Accounting (Admin, Accountant)

| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/api/accounting/overview` | GET | Dashboard figures |
| `/api/accounting/ledger` | GET | Transaction list and CSV |
| `/api/accounting/books` | GET, POST | Reports; entries, accounts, closing |
| `/api/accounting/statement` | GET | Statements |
| `/api/accounting/invoices` | GET, POST, PATCH | List, create, pay or void |
| `/api/accounting/invoices/[id]` | GET | One invoice |
| `/api/accounting/restaurants` | GET | Partner balances |
| `/api/accounting/settle` | POST | Record a payout |
| `/api/accounting/payouts` | GET | Payout list |
| `/api/accounting/payouts/[id]` | GET, DELETE | Voucher; void |

### Administration (Admin)

| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/api/admin/restaurants` | GET, POST, PATCH, DELETE | Partners |
| `/api/admin/restaurants/users` | GET, POST, PATCH, DELETE | Partner users |
| `/api/admin/staff` | GET, POST, PATCH, DELETE | Staff accounts |
| `/api/admin/archive` | POST | Check, archive, restore (owner only) |
| `/api/admin/audit` | GET | Audit log |

### Main request: charge a scanned code

```json
POST /api/redeem
{ "token": "KQ.…", "amount": "25.00", "idempotencyKey": "unique-request-id" }
```

The key may instead be sent as an `Idempotency-Key` header. A repeated request with the same key charges only once. The reply never includes the card’s balance.

## Security

Access is checked twice for staff, and money rules are enforced inside the database.

| Area | Protection |
| --- | --- |
| Staff sessions | Signed HttpOnly cookie, 12 hours or 30 days; middleware and each route check the role |
| Partner sessions | Separate signed cookie; disabling a partner or resetting its password ends sessions |
| Terminals | Separate token type, valid 365 days, ended by the same partner reset |
| Passwords | bcrypt hashes; owner password compared in constant time |
| Sign-in attempts | Failures counted in the database; blocked for 5 minutes after repeated tries |
| Card QR | Short HMAC code that is not a web link; replacing the QR kills old codes |
| Guest phones | Random cookie, only its hash stored |
| Double spending | Row locks and a unique request key |
| History | Transactions, journals and audit log cannot be edited or deleted |
| Database exposure | Row level security enabled on tables |
| Browser | Frame blocking, HSTS, no content sniffing, camera limited to this site |
| Privacy | Cashiers never see a guest’s balance in a decline message |

Anyone holding a card link can open that card, so send links only to the guest. Replace the QR if a phone is lost.

Staff sessions of a disabled account are rejected by the server checks, which use a short cache, so allow a few seconds.

## Card display hardware and firmware

The display is an optional ESP32 board with a 240 × 320 screen that shows the card or payment QR and can write the link to an NFC tag. The website draws the whole picture, so Arabic needs no fonts on the device.

### Parts and wiring

| Part | Detail |
| --- | --- |
| Board | ESP32-2432S028R (“Cheap Yellow Display”); custom pins can be set in the sketch |
| Screen driver | ST7789 or ILI9341, chosen from the website |
| NFC tag (optional) | ST25DV16K over I2C: SDA GPIO 27, SCL GPIO 22 on the CN1 connector |
| Libraries | LovyanGFX, NimBLE-Arduino 2.x |
| Firmware version | 1.4.0 |

### Connection

- **USB:** serial at 921600 baud, through a browser that supports Web Serial.
- **Bluetooth:** Nordic UART service with a 6-digit passkey shown on the screen.
- Each message is one line of JSON with a `cmd` and a `seq` number, and the board answers with `ok`.

### Commands

| Command | What the board does |
| --- | --- |
| `hello` | Reports its name, version, NFC presence and settings |
| `show` | Draws a card picture and writes or clears the NFC link |
| `pay` | Draws the payment amount and QR, writes the link to NFC |
| `nfc` | Updates the tag only |
| `clear` | Returns to idle and empties the tag, for privacy |
| `test` | Draws a test pattern |
| `getconfig`, `config` | Reads or saves screen settings, then restarts |

### Flashing

1. Open `firmware/kqcs-display/kqcs-display.ino` in the Arduino IDE.
2. Install the two libraries and choose the board ESP32 Dev Module.
3. Upload, then connect from the card display control in the sidebar.
4. If colours are wrong or letters reversed, change the display setup and use the test pattern.

## Setup, deployment and operations

The app needs a PostgreSQL database, a few secrets and a Node.js host; Vercel is what the project is configured for.

### Settings

| Variable | Required | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Pooled connection (port 6543) |
| `DIRECT_URL` | Yes | Direct or session connection (port 5432) |
| `JWT_SECRET` | Yes | Signs sessions and codes; at least 12 characters, 64 hex recommended |
| `OWNER_PASSWORD` | Yes | Password of the `owner` account |
| `APP_URL` | Recommended | Public address used in card links |
| `CRON_SECRET` | Yes | Protects the nightly job |
| `ORG_ADDRESS` | No | Printed on invoices and vouchers |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | No | Email sending |
| `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_WALLET_LOGO_URL` | No | Google Wallet |

Changing `JWT_SECRET` signs everyone out and invalidates issued QR codes and links.

### First installation

1. Create the database, then run `database.sql` in its SQL editor after deleting the stray last line.
2. Copy `.env.example` to `.env` and fill it in.
3. Run `npm install`, then `npm run dev` to try it locally.
4. Deploy to Vercel with the same settings. The build runs `prisma generate && next build`.
5. Sign in as `owner`, then create staff, companies and partners.

`npm run db:seed` adds demo data with a weak password. Do not run it on the live database.

### Daily operations

| Task | How |
| --- | --- |
| Expire old coupons | Automatic daily at 21:00 UTC (00:00 Riyadh) |
| Uptime monitoring | Point a monitor at `/api/health` |
| Backups | Use the database provider’s backups and test a restore |
| Month end | Bill companies, record payouts, run the checks, close the period |

## Testing, troubleshooting and known limits

The built-in self-test passed on the current code, but it does not cover charging or undoing against a real database.

### Commands

| Command | Checks |
| --- | --- |
| `npm run selftest` | Phones and email, QR tokens, Google Wallet, email content, page access, display picture; no database needed |
| `npm run typecheck` | TypeScript errors |

### Acceptance checklist after deploying

- [ ] Issue a coupon and open its link on a second phone; the device count rises on Reception
- [ ] Charge it by scan and by tap
- [ ] Undo as the same cashier; confirm another cashier cannot
- [ ] Stop the coupon; payment and Undo are refused
- [ ] Cancel it; it leaves My coupons without a reload
- [ ] Check the Overview chart dates in Arabic
- [ ] Run the Books checks; every row shows no differences

### Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Sign-in blocked | Too many failures; wait 5 minutes |
| QR refused | The QR was replaced; send the new card |
| No Undo button | Another cashier’s charge, over 10 minutes old, or coupon not active |
| “Partner already paid” on undo | Void the payout first, if it was a mistake |
| Email not sending | Set the SMTP settings; Gmail needs an app password |
| Changes appear late | Allow 2 to 5 seconds; check the connection |
| Display not found | Check the cable or pairing, then reconnect from the sidebar |

### Known limits

- Screens update by polling, so changes are fast but not instant, and many open screens add database load.
- The server region is Sydney (`syd1`). If users and the database are in or near Saudi Arabia, a closer region would likely be faster.
- Undo ownership is matched by the cashier’s name. Partner users who already share a name should be recreated with different ones.
- After 10 minutes a charge cannot be undone from any screen.
- `database.sql` ends with a stray line 574 that causes a syntax error.
- The code refers to a README and firmware notes that are not in the project.
