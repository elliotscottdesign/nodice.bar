-- No-show deposit: provisional-hold TTL for strict table bookings.
-- A new online /book/table booking is created as a HOLD (status='pending',
-- hold_status='link_sent') that counts toward the concurrent-22 seated cap
-- only while deposit_hold_expires_at is in the future. deposit-confirm
-- clears it when the card is saved (and promotes the row to 'confirmed');
-- create-table-reservation / table-availability sweep lapsed holds to
-- 'cancelled'. Office/CRM + confirmed rows leave this null and are
-- unaffected (a null never matches the sweep's `< now()`).
alter table public.bar_reservations
  add column if not exists deposit_hold_expires_at timestamptz;

-- Helps the sweep + capacity read find live holds for a date quickly.
create index if not exists bar_reservations_hold_expiry_idx
  on public.bar_reservations (reservation_date, kind, status, deposit_hold_expires_at);
