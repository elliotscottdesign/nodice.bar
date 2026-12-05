-- =============================================================
-- Booking arrived headcount — "how many actually turned up"
-- =============================================================
-- Founder (Dec 2026): when a big group booking comes in (say a table for 30),
-- ticking off every name is impractical. Instead the manager keeps a simple
-- running count of how many people they reckon have actually arrived. It's
-- open and editable THROUGHOUT the evening, then LOCKED at the end of the
-- night — manager's discretion on whether the group turned up with as many
-- heads as they booked (it feeds the no-show / "did they honour the booking"
-- judgement).
--
-- This is separate from the existing `arrived_at` tick (a single "the group is
-- here" timestamp). Here we record a NUMBER, with its own end-of-night lock:
--   arrived_count      — how many actually came (manager's count). NULL = not
--                        recorded yet. Editable while arrived_locked_at IS NULL.
--   arrived_locked_at  — when the manager locked the final headcount at end of
--                        night. NULL = still open to edit. Set = frozen; a
--                        manager re-open clears it back to NULL.
--
-- Lives on bar_reservations (the booking) so every surface that already reads
-- the booking — the admin booking views, the floor till, the shift view — can
-- show and (while open) edit it with no new join. Additive + idempotent.
-- Applied live via the Management API, then PostgREST reloaded.
-- =============================================================

alter table public.bar_reservations
  add column if not exists arrived_count integer,
  add column if not exists arrived_locked_at timestamptz;

comment on column public.bar_reservations.arrived_count is
  'Manager''s running count of how many of the party actually arrived. NULL = not recorded. Editable while arrived_locked_at IS NULL.';
comment on column public.bar_reservations.arrived_locked_at is
  'When the manager locked the final arrived headcount at end of night. NULL = still open to edit.';

notify pgrst, 'reload schema';
