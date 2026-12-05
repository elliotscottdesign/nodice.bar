# Deploy checklist — DJ early-bird drinks deals (website half)

What's sold: a pre-bought **early-bird drinks deal** (one special drink from the
day's menu), redeemed once at the bar till by a unique code. **Entry is always
free.** Reuses the special-event purchase model (`event_entries`) + the promoter
portal. The DJ night still shows once on /events, now with a deal button.

Apply in this order (the site is written to degrade gracefully, so a wrong order
won't break the live site — but this order lights everything up cleanly):

## 1. Migrations (Supabase SQL editor — runs as postgres)
Run both, in order. Both are additive + idempotent.
- `supabase/migrations/20261202000001_events-dj-night-key.sql`
  — adds `events.dj_night_key` (links a ticket/deal event to its DJ night).
- `supabase/migrations/20261202000002_event-entries-drink-deal-redemption.sql`
  — adds `event_entries.redemption_code` (unique) + `redeemed` / `redeemed_at` /
  `redeemed_by` (the till reads these).

SQL editor: https://supabase.com/dashboard/project/rntcujcpsozvuxvmlejv/sql/new

## 2. Edge functions (deploy from this repo's `supabase/functions/`)
- **`dj-deal-checkout`** (NEW) — mints the code + inserts the paid-pending
  `event_entries` row + creates the Stripe PaymentIntent (metadata
  `kind: "dj_deal"`). Keep default JWT verification ON (the site calls it with
  the anon key, like the other checkouts).
- **`send-dj-deal-confirmation`** (NEW) — emails (Resend) + texts (Twilio) the
  buyer their code on payment. Keep JWT verification ON (the webhook calls it
  with the service-role key). Email is the primary channel and needs
  `RESEND_API_KEY`. SMS is best-effort (never blocks) and uses
  `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN`; `TWILIO_SMS_FROM` is optional and
  falls back to the `"NoDice"` alphanumeric sender, exactly like the existing
  food-order / kiosk texts. For a sender customers can reply to, set
  `TWILIO_SMS_FROM` to a real Twilio number (not currently set project-wide —
  only `TWILIO_WA_FROM`/WhatsApp exists today).
- **`stripe-webhook`** (CHANGED) — added a `dj_deal` branch that flips the
  `event_entries` row to paid and fires the confirmation. **Redeploy with JWT
  verification OFF** (`--no-verify-jwt`), same as today — see DEPLOY.md.

## 3. Till side (team-hub, NOT this repo)
The `section/till` lane extends its 🎫 tab to read `event_entries` (where the
event has `dj_night_key`, status `paid`, `redemption_code` not null) and adds the
Redeem button. Frozen shape is in this repo's COORDINATION.md.

## How the founder uses it
`/admin/events` → find the DJ night → **🍹 Set up drinks deal** → set the price,
assign a promoter (optional), tick **Registration open**, Save. The deal button
appears on /events and (via the existing `setTickets` write-back) on the DJ
tool's flyer.
