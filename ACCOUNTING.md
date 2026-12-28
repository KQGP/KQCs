# Accounting in KQCs

## New installation
Run `database.sql` once on an empty database. Then post an opening entry for your bank balance (Books → Manual entry: debit 1000 Bank, credit 3000 Owner capital) and open **Books → Checks**.

## When entries are posted
| Event | Debit | Credit |
|---|---|---|
| Purchase at a partner | 1150 Unbilled receivables | 2000 Partner payables |
| Purchase reversed | 2000 | 1150 |
| Invoice to a company | 1100 Receivables | 1150 |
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
- **Tax**: no tax is charged or recorded. If the business is VAT-registered, this needs to change before invoicing.
- Partial invoice payments, bank reconciliation and year-end closing entries (the balance sheet shows accumulated earnings as one line).
