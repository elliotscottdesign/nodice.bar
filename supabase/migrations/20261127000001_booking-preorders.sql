-- =============================================================
-- Booking pre-orders — the shared FOUNDATION
-- =============================================================
-- Founder's vision (26 Nov 2026): a booking's pre-ordered items (food, party
-- packages, drinks, Xmas extras) — agreed with the office in the CRM — should
-- flow end-to-end: to the TILL, to a manager SHIFT WARNING 2h before the shift,
-- and to the staff PROFILE "Reservations" view. A booking is then transparent
-- from the moment it's agreed online all the way to the staff-facing profile.
--
-- Key insight: LOCK the order as "confirmed - final" at the moment the
-- confirmation email is sent to the client, because deals change up to the last
-- minute. Once locked it must not DRIFT — so every line SNAPSHOTS its name and
-- price at add-time; a later menu-price change never moves a locked order.
--
-- This migration is the shared DATA MODEL only. Three sibling lanes build the
-- downstream till / shift-warning / profile views against these tables + the
-- read RPCs below.
--
-- Tables:
--   booking_orders       — one order per bar_reservations row (the "ticket")
--   booking_order_items  — the lines, each a snapshot of name + unit price
--
-- A booking = a `bar_reservations` row (table/pool/golf/private-hire). The CRM
-- turns an enquiry into one (enquiries.linked_id = bar_reservations.id), so an
-- order optionally remembers which enquiry it came from.
--
-- menu_catalog (On A Roll food) and xmas_packages (party packages) are JSONB
-- document stores — their items/options have NO stable table row to FK to — so
-- `ref` is just a soft pointer (the live item id / "xmas:<optId>" / null for a
-- custom line) and name+unit_price_pence are copied in. This is deliberate:
-- it is exactly what lets a locked order stay stable when the menu changes.
--
-- Reads for the team-hub till/profile (anon key): NOT via blanket anon SELECT.
-- Two SECURITY DEFINER RPCs (nd_booking_order / nd_booking_orders_for) return a
-- booking's order as JSONB (header + non-PII lines). The admin (a signed-in
-- Supabase-Auth user = `authenticated`) gets full table access via RLS.
--
-- Lock hook: nd_lock_booking_order(reservation_id) flips the order to
-- 'confirmed' + stamps confirmed_at, idempotently. The admin UI calls it the
-- instant the office fires the confirmation email; the CRM email lane can call
-- the same RPC from its confirmation path (don't need to touch each other's
-- code). nd_reopen_booking_order(reservation_id) is the manager override that
-- sets it back to 'draft' so a locked order can be edited again.
--
-- Additive + idempotent. Applied live via the Management API, then PostgREST
-- schema reloaded (NOTIFY pgrst). Safe to re-run.
-- =============================================================

-- ---- Tables -------------------------------------------------

create table if not exists public.booking_orders (
  id             uuid primary key default gen_random_uuid(),
  reservation_id uuid not null references public.bar_reservations(id) on delete cascade,
  enquiry_id     uuid references public.enquiries(id) on delete set null,
  status         text not null default 'draft' check (status in ('draft', 'confirmed')),
  confirmed_at   timestamptz,
  total_pence    integer not null default 0,
  notes          text not null default '',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- One pre-order per booking. The capture UI upserts on this.
  unique (reservation_id)
);

create table if not exists public.booking_order_items (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.booking_orders(id) on delete cascade,
  -- Which lane the line belongs to, for grouping on the till/profile.
  kind             text not null default 'other' check (kind in ('food', 'drink', 'package', 'other')),
  -- Soft pointer back to the source: a live menu_catalog item id, a package
  -- key like 'xmas:open_bar', or NULL for a free-text custom line. Never FK'd.
  ref              text,
  -- SNAPSHOT at add-time — a locked order never drifts when the menu changes.
  name             text not null,
  unit_price_pence integer not null default 0,
  qty              integer not null default 1 check (qty >= 1),
  notes            text not null default '',
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now()
);

create index if not exists booking_order_items_order_id_idx
  on public.booking_order_items (order_id);
create index if not exists booking_orders_reservation_id_idx
  on public.booking_orders (reservation_id);
create index if not exists booking_orders_enquiry_id_idx
  on public.booking_orders (enquiry_id);

-- ---- Keep total_pence + updated_at in step with the lines ----

create or replace function public.nd_recompute_booking_order_total()
returns trigger
language plpgsql
as $$
declare
  v_order_id uuid := coalesce(new.order_id, old.order_id);
begin
  update public.booking_orders o
     set total_pence = coalesce((
           select sum(i.unit_price_pence * i.qty)
             from public.booking_order_items i
            where i.order_id = v_order_id
         ), 0),
         updated_at = now()
   where o.id = v_order_id;
  return null;
end;
$$;

drop trigger if exists trg_booking_order_items_total on public.booking_order_items;
create trigger trg_booking_order_items_total
  after insert or update or delete on public.booking_order_items
  for each row execute function public.nd_recompute_booking_order_total();

-- ---- Enforce the lock at the DB level ------------------------
-- "Confirmed - final" means final: no line may be added, changed or removed
-- while the parent order is 'confirmed'. The manager override
-- (nd_reopen_booking_order) sets it back to 'draft' first, then edits are
-- allowed again. Downstream lanes only READ, so this never affects them.

create or replace function public.nd_guard_locked_order_items()
returns trigger
language plpgsql
as $$
declare
  v_order_id uuid := coalesce(new.order_id, old.order_id);
  v_status   text;
begin
  select status into v_status from public.booking_orders where id = v_order_id;
  if v_status = 'confirmed' then
    raise exception 'Booking order is confirmed (locked). Re-open it before editing lines.'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_booking_order_items_guard on public.booking_order_items;
create trigger trg_booking_order_items_guard
  before insert or update or delete on public.booking_order_items
  for each row execute function public.nd_guard_locked_order_items();

-- ---- RLS ----------------------------------------------------
-- admin = signed-in Supabase-Auth user (`authenticated`) → full access.
-- anon (team-hub till/profile) → NO table access; reads go through the
-- SECURITY DEFINER RPCs below (non-PII projection only).

alter table public.booking_orders enable row level security;
alter table public.booking_order_items enable row level security;

drop policy if exists "booking_orders auth full" on public.booking_orders;
create policy "booking_orders auth full" on public.booking_orders
  for all to authenticated using (true) with check (true);

drop policy if exists "booking_order_items auth full" on public.booking_order_items;
create policy "booking_order_items auth full" on public.booking_order_items
  for all to authenticated using (true) with check (true);

-- ---- Read contract for the team hub (till / shift / profile) -
-- Returns one booking's order as JSONB: header + ordered, non-PII lines.
-- Shape (stable contract the downstream lanes code against):
--   {
--     "reservation_id": uuid,
--     "status": "draft" | "confirmed",
--     "confirmed_at": timestamptz | null,
--     "total_pence": int,
--     "item_count": int,          -- sum of qty across lines
--     "notes": text,
--     "updated_at": timestamptz,
--     "items": [ { "kind", "ref", "name", "unit_price_pence", "qty",
--                  "line_pence", "notes" }, ... ]
--   }
-- Returns NULL when the booking has no order. No customer PII is exposed here
-- (names/emails live on bar_reservations / enquiries, which the hub already
-- reads); this is purely the "what did they pre-order" ticket.

create or replace function public.nd_booking_order(p_reservation_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case when o.id is null then null else jsonb_build_object(
    'reservation_id', o.reservation_id,
    'status',         o.status,
    'confirmed_at',   o.confirmed_at,
    'total_pence',    o.total_pence,
    'item_count',     coalesce((select sum(i.qty) from public.booking_order_items i where i.order_id = o.id), 0),
    'notes',          o.notes,
    'updated_at',     o.updated_at,
    'items',          coalesce((
      select jsonb_agg(jsonb_build_object(
               'kind',             i.kind,
               'ref',              i.ref,
               'name',             i.name,
               'unit_price_pence', i.unit_price_pence,
               'qty',              i.qty,
               'line_pence',       i.unit_price_pence * i.qty,
               'notes',            i.notes
             ) order by i.sort_order, i.created_at)
        from public.booking_order_items i
       where i.order_id = o.id
    ), '[]'::jsonb)
  ) end
  from public.booking_orders o
  where o.reservation_id = p_reservation_id;
$$;

-- Batch variant for the shift-warning view (all bookings on a shift at once).
-- Returns a JSONB object keyed by reservation_id → the same order object.
-- Bookings with no order simply aren't in the object.
create or replace function public.nd_booking_orders_for(p_reservation_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_object_agg(o.reservation_id::text, public.nd_booking_order(o.reservation_id)),
    '{}'::jsonb)
  from public.booking_orders o
  where o.reservation_id = any(p_reservation_ids);
$$;

-- ---- Lock hook + manager override ---------------------------
-- The founder's "confirmed - final food purchase" moment. Idempotent: locking
-- an already-locked order is a no-op (keeps the original confirmed_at). Returns
-- the resulting order JSONB (or NULL if the booking has no order yet).
-- Called by the admin UI the instant the confirmation email is sent, and safe
-- for the CRM email lane to call from its own confirmation path.

create or replace function public.nd_lock_booking_order(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.booking_orders
     set status = 'confirmed',
         confirmed_at = coalesce(confirmed_at, now()),
         updated_at = now()
   where reservation_id = p_reservation_id
     and status <> 'confirmed';
  return public.nd_booking_order(p_reservation_id);
end;
$$;

-- Manager override — re-open a locked order so the deal can change again.
create or replace function public.nd_reopen_booking_order(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.booking_orders
     set status = 'draft',
         confirmed_at = null,
         updated_at = now()
   where reservation_id = p_reservation_id;
  return public.nd_booking_order(p_reservation_id);
end;
$$;

-- Reads: the team-hub till/profile use the anon key → grant anon + authenticated.
grant execute on function public.nd_booking_order(uuid)        to anon, authenticated;
grant execute on function public.nd_booking_orders_for(uuid[]) to anon, authenticated;
-- Lock: callable from the admin UI (authenticated) and the CRM email lane.
grant execute on function public.nd_lock_booking_order(uuid)   to anon, authenticated;
-- Re-open is a manager action from the signed-in admin only.
grant execute on function public.nd_reopen_booking_order(uuid) to authenticated;

-- Reload PostgREST so the new tables + RPCs are exposed immediately.
notify pgrst, 'reload schema';
