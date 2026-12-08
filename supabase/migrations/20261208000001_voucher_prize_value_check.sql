-- =============================================================
-- Vouchers: allow a £0 value ONLY for prize/auction vouchers
-- =============================================================
-- An auction / activity voucher has no cash value — the prize itself is what's
-- redeemed (prize_description), so value_pence is 0. The old
-- vouchers_value_pence_check (value_pence > 0) rejected those with
-- "new row for relation vouchers violates check constraint". Relaxed so a £0
-- value is allowed when there's a prize_description, while a £0 CASH voucher
-- (no prize) is still blocked. Applied live via the Management API 8 Dec 2026.
-- =============================================================

alter table public.vouchers drop constraint if exists vouchers_value_pence_check;
alter table public.vouchers add constraint vouchers_value_pence_check
  check (value_pence > 0 or prize_description is not null);
