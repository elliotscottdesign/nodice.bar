-- =============================================================
-- Booking extras — golf tickets + token packs on a booking
-- =============================================================
-- The office can add GOLF tickets and/or TOKEN packs to a booking from
-- the manual booking form, exactly the way it already adds pool time.
-- Everything the office adds (pool + golf + tokens) rides on ONE
-- single-use Stripe pay-later link and shows as itemised lines in the
-- one confirmation email — no second booking, no second email.
--
-- Golf  = per-person tickets  (£7 each on the till; configurable below).
-- Tokens = packs of 5 tokens  (£4 per pack on the till; configurable).
--
-- These are money-only extras — they do NOT block a slot (unlike pool,
-- which still inserts its own kind='pool' child row). So they live as
-- recipe columns on the booking row itself, plus the one combined
-- pay-later link that covers the whole extras basket.
-- =============================================================

-- ---------- Extras recipe + combined pay link on the booking row ----------
alter table public.bar_reservations
  add column if not exists golf_qty int,            -- number of golf tickets
  add column if not exists golf_unit_pence int,     -- price per golf ticket
  add column if not exists token_packs int,         -- number of 5-token packs
  add column if not exists token_unit_pence int,    -- price per token pack
  -- The ONE single-use Stripe Payment Link covering pool + golf + tokens.
  -- (pool_pay_url stays for legacy pool-only add-ons made from the card.)
  add column if not exists extras_pay_url text,
  -- Sum of every extras line on that one link, in pence.
  add column if not exists extras_total_pence int,
  -- Stamped by stripe-webhook when the combined link is paid.
  add column if not exists extras_paid_at timestamptz;

-- ---------- Configurable, seed-able add-on rates ----------
-- Single source of truth for the default golf / token prices. The
-- booking form auto-fills from here (edit-to-override per booking), and
-- the pool-addon edge function reads the same values when the office
-- doesn't pass an override. Change a price here once and every future
-- booking picks it up — no code change, just like booking_settings.
create table if not exists public.booking_addon_rates (
  id          text primary key,              -- 'golf' | 'token_pack'
  unit_pence  int not null,                  -- price per unit, in pence
  label       text,                          -- human label for the admin UI
  updated_at  timestamptz not null default now()
);

insert into public.booking_addon_rates (id, unit_pence, label)
values
  ('golf', 700, 'Golf ticket (per person)'),
  ('token_pack', 400, 'Token pack (5 tokens)')
on conflict (id) do nothing;

-- Public can read the rates (so the form shows the right default). Only
-- authenticated admins can change them. Mirrors booking_settings.
alter table public.booking_addon_rates enable row level security;

drop policy if exists "booking_addon_rates select public" on public.booking_addon_rates;
create policy "booking_addon_rates select public" on public.booking_addon_rates
  for select to anon using (true);

drop policy if exists "booking_addon_rates full access for auth" on public.booking_addon_rates;
create policy "booking_addon_rates full access for auth" on public.booking_addon_rates
  for all to authenticated using (true) with check (true);

drop trigger if exists booking_addon_rates_touch_updated_at on public.booking_addon_rates;
create trigger booking_addon_rates_touch_updated_at
  before update on public.booking_addon_rates
  for each row execute function public.touch_updated_at();
