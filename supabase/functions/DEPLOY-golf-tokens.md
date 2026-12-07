# Deploying golf + token booking extras

The website half (the two new boxes in the booking form + the booking-card
recap) ships automatically when this branch merges to `main`. For the boxes
to actually **create pay links and itemise them in the email**, two backend
steps have to happen as well — you do these once, in your browser.

Do them in this order: **1) run the SQL, then 2) deploy the three functions.**

---

## 1. Run the database migration (adds the columns + seeds the prices)

Open the SQL editor:
https://supabase.com/dashboard/project/rntcujcpsozvuxvmlejv/sql/new

Select-all → delete → paste the **entire** contents of this file, then click
**Run**:

`supabase/migrations/20261207000001_booking-extras-golf-tokens.sql`

It's safe to run more than once (every statement is `if not exists` /
`on conflict do nothing`). It adds the golf/token columns to the booking
table and seeds the two prices you can change any time:

| id           | price   | what it is                 |
|--------------|---------|----------------------------|
| `golf`       | £7.00   | golf ticket, per person    |
| `token_pack` | £4.00   | pack of 5 tokens           |

To change a price later, run (example — golf to £8):

```sql
update public.booking_addon_rates set unit_pence = 800 where id = 'golf';
```

---

## 2. Deploy the three Edge Functions

Supabase Dashboard → **Edge Functions**. For each one below, open it,
**select-all → delete → paste** the whole matching `index.ts`, then
**Deploy**. Keep each function's existing "Verify JWT" setting exactly as it
is (don't change it).

| Function name (exact)       | Source file                                           | What changed |
|-----------------------------|-------------------------------------------------------|--------------|
| `pool-addon`                | `supabase/functions/pool-addon/index.ts`              | Now also takes golf + tokens and builds ONE combined pay link. Old pool-only calls still work unchanged. |
| `send-pool-confirmation`    | `supabase/functions/send-pool-confirmation/index.ts`  | The confirmation email now itemises pool + golf + tokens behind one "Pay now" button. |
| `stripe-webhook`            | `supabase/functions/stripe-webhook/index.ts`          | Marks the golf/token extras paid when the combined link is paid. |

No new secrets, no new webhook endpoints — these reuse everything that's
already set up for pool.

---

## How it hangs together (one link, one email)

- The office ticks 🎱 pool / 🏌️ golf / 🪙 tokens on a booking.
- `pool-addon` makes **one** Stripe pay-later link with a line per extra,
  and records it all on the booking.
- The confirmation email shows every line + a single **Pay now** button.
- When the customer pays, `stripe-webhook` marks it all paid and the
  booking card flips to **Paid**.

### Safe ordering note

If the website ships before step 1/2 are done, nothing breaks destructively:
a booking still saves, and the office just sees "Add-ons failed" on the
booking (no link made) until the backend is deployed. Pool-only adds made
from the card keep working the whole time because the old pool path is
untouched.
