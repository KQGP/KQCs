# Accounting in KQCs

## Upgrading
1. Back up the database.
2. In the Supabase SQL Editor run, in order: `prisma/migrations/0011_partner_users/migration.sql` (if not done yet), then `0012_accounting/migration.sql`.
3. Deploy this version straight away (the old version cannot void payouts or track billed purchases).
4. Open **Books → Checks**. Every line should say OK.
5. Post an opening entry for your bank balance (Books → Manual entry: debit 1000 Bank, credit 3000 Owner capital).

## When entries are posted
| Event | Debit | Credit |
|---|---|---|
| Purchase at a partner | 1150 Unbilled receivables | 2000 Partner payables |
| Purchase reversed | 2000 | 1150 |
| Invoice to a company | 1100 Receivables (total) | 1150 (subtotal), 2100 VAT (VAT) |
| Invoice paid | 1000 Bank | 1100 |
| Payout to a partner | 2000 | 1000 |
| Void / mark unpaid | the original entry, mirrored | |

Issuing, topping up and expiring coupons post nothing, because companies are billed for what is spent, not for what is issued.

## Rules
- Entries are never edited or deleted. Corrections are new, mirrored entries.
- Accounts 1100, 1150 and 2000 are written only by the system, so they always match invoices and partner balances.
- Entry numbers are consecutive. An administrator can close the books up to any past day.
- Dates are Riyadh calendar days.

## Not covered
- **ZATCA e-invoicing**: invoices here are not ZATCA-compliant (no XML, cryptographic stamp, QR or Fatoora link).
- **VAT treatment**: VAT is added on top of purchase amounts. Input VAT on partner purchases is not recorded automatically.
- Partial invoice payments, bank reconciliation and year-end closing entries (the balance sheet shows accumulated earnings as one line).
