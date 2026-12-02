-- =============================================================
-- DJ early-bird drinks deal — redemption code on event_entries
-- =============================================================
-- A flagged DJ night sells a pre-bought "early-bird drinks deal" (one special
-- drink from the day's menu). ENTRY IS ALWAYS FREE — this is a drinks coupon,
-- not admission. Each online purchase is stored as an ordinary `event_entries`
-- row on the DJ night's shadow events row (the same model the on-site checkout
-- + /events de-dupe already use), PLUS a unique redemption code the team-hub
-- TILL reads to let one drink be claimed at the bar, once.
--
-- The till shows the buyer's name + code under its "special events" tab and
-- taps to redeem; the redeemed flag (set by the till lane) stops double use.
-- This migration only adds the storage — the website mints the code on payment
-- and the till lane builds the redeem view/button against these columns.
--
-- Additive + idempotent. The columns are null/false for every non-drink-deal
-- entry (pool specials, etc.), so nothing else is affected.
-- =============================================================

alter table public.event_entries
  add column if not exists redemption_code text,
  add column if not exists redeemed        boolean not null default false,
  add column if not exists redeemed_at      timestamptz,
  add column if not exists redeemed_by      text;

-- One code can only exist once (a code is how the bar claims the drink). Partial
-- so the column stays null on the many entries that don't carry a code, and only
-- real codes are constrained/indexed.
create unique index if not exists event_entries_redemption_code_idx
  on public.event_entries(redemption_code)
  where redemption_code is not null;

-- Fast "unredeemed codes for this night" read for the till.
create index if not exists event_entries_redeemed_idx
  on public.event_entries(redeemed)
  where redemption_code is not null;

comment on column public.event_entries.redemption_code is
  'Unique code for a DJ early-bird drinks-deal purchase, claimed once at the '
  'bar till. Null for every other kind of entry. Minted by the website on '
  'payment (dj-deal-checkout / stripe-webhook).';
comment on column public.event_entries.redeemed is
  'True once the one drink has been claimed at the till (set by the team-hub '
  'till lane). redeemed_at / redeemed_by stamp when + which staff.';
