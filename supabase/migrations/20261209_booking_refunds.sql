-- booking_refunds — audit trail + idempotency source for in-app Stripe refunds
-- issued from the admin bookings area (founder, 9 Dec 2026). One row per refund
-- (partial refunds allowed, so a payment can have several). The refund-booking
-- edge function (service role) is the only writer; the admin reads them to show
-- "£X refunded" against each booking line.
create table if not exists public.booking_refunds (
  id uuid primary key default gen_random_uuid(),
  -- which booking this refund belongs to
  source_table text not null check (source_table in ('bar_reservations','tournament_entries','event_entries','bookings')),
  source_id uuid not null,
  -- which payment line of that booking: the booking fee/deposit, the paid extras
  -- (golf/tokens), or a single entry payment.
  line text not null default 'payment' check (line in ('fee','extras','entry','payment')),
  payment_intent_id text not null,
  amount_pence integer not null check (amount_pence > 0),
  stripe_refund_id text,
  reason text,
  created_by text,            -- admin email, when the session carries it
  created_at timestamptz not null default now()
);

create index if not exists booking_refunds_source_idx on public.booking_refunds (source_table, source_id);
create index if not exists booking_refunds_pi_idx on public.booking_refunds (payment_intent_id);

alter table public.booking_refunds enable row level security;

-- Logged-in admins (Supabase Auth → role 'authenticated') may READ the refund
-- history. No insert/update/delete policy exists, so only the service role (the
-- edge function) can write — the browser can never fabricate a refund row.
drop policy if exists booking_refunds_read on public.booking_refunds;
create policy booking_refunds_read on public.booking_refunds
  for select using (auth.role() = 'authenticated');
