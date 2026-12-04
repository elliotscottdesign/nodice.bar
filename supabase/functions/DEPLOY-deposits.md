# Deploying the no-show deposit Edge Functions

These power the table-booking no-show deposit system (save a card, charge
later only if the party doesn't show). Same paste-and-deploy flow as the
other functions — select all → delete → paste → Deploy.

**Nothing works until these are deployed.** The website build is already
live-safe without them: the deposit link button and the online card-save
simply won't succeed until the functions exist.

## Five functions to deploy

Supabase Dashboard → Edge Functions → Deploy a new function. Name each one
**exactly** as below (lowercase, hyphens), paste the matching file, Deploy.

| # | Function name (exact) | Source file                                   | Verify JWT |
|---|-----------------------|-----------------------------------------------|------------|
| 1 | `deposit-create`      | `supabase/functions/deposit-create/index.ts`  | ON (default) |
| 2 | `deposit-prepare`     | `supabase/functions/deposit-prepare/index.ts` | ON (default) |
| 3 | `deposit-confirm`     | `supabase/functions/deposit-confirm/index.ts` | ON (default) |
| 4 | `deposit-cancel`      | `supabase/functions/deposit-cancel/index.ts`  | ON (default) |
| 5 | `deposit-charge`      | `supabase/functions/deposit-charge/index.ts`  | ON (default) |

Leave "Verify JWT" **ON** for all five (they're browser-called with a valid
key — no Stripe webhook here). `deposit-charge` additionally checks that the
caller is a signed-in admin, not the public anon key.

## Secrets — already set (no change needed)

These functions reuse the Stripe + Supabase secrets the existing functions
already use:

- `STRIPE_SECRET_KEY` — the live secret key (already set).
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — auto-injected by Supabase.

No `STRIPE_WEBHOOK_SECRET` needed — the deposit engine doesn't use the
webhook. The existing `stripe-webhook` is **untouched**.

## How it hangs together

- **deposit-create** — makes/reuses a Stripe Customer + a SetupIntent (save a
  card, £0 taken) + a single-use `deposit_token`; stamps the booking,
  `hold_status = 'link_sent'`.
- **deposit-prepare** — the `/deposit?t=…` page calls this to show the booking
  and (when still needed) the card-save form.
- **deposit-confirm** — after the customer saves the card, verifies it with
  Stripe and flips `hold_status = 'held'`.
- **deposit-cancel** — the customer's "cancel my booking" button. 24h+ before
  → released free. Inside 24h → refused with the policy.
- **deposit-charge** — admin-only. Takes the no-show fee off the saved card
  (off-session PaymentIntent). Used by the **No-show deposits** admin page.

## Quick smoke test after deploy (use Stripe test card 4242 4242 4242 4242)

1. Admin → **Table reservations** → open a booking → **💳 Deposit link** →
   type heads → **Create & copy link**.
2. Open that link → save the test card → it should say **Card saved**.
3. Back in admin the booking shows **💳 Card saved**.
4. (For the charge path, you need a booking whose date has passed with the
   card held and no arrival ticked — then **No-show deposits** → **Charge**.)

Do a real £10 end-to-end test with a live card before trusting it with
customers, then refund that test charge in Stripe.
