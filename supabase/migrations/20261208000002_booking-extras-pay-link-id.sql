-- =============================================================
-- Booking extras — persist the Stripe payment-link id
-- =============================================================
-- The office adds extras (pool time, golf tickets, token packs) to a
-- booking incrementally. Every add now sweeps ALL still-unpaid extras
-- into ONE combined Stripe payment link stamped on the parent booking's
-- extras_pay_url (the single source of truth). When a later add replaces
-- that link we must DEACTIVATE the previous one so nobody can double-pay.
--
-- stripe.paymentLinks.update(id, { active: false }) needs the payment-link
-- id (plink_...), which the Buy-link URL does not contain. So we persist
-- the id alongside the URL and read it back on the next add to kill the
-- old link before creating the new one.
--
-- Additive, nullable: existing rows have no stored id (links created
-- before this change can't be auto-deactivated — the office re-combines
-- them, which issues a fresh link whose id IS stored).
-- =============================================================

alter table public.bar_reservations
  add column if not exists extras_pay_link_id text;

comment on column public.bar_reservations.extras_pay_link_id is
  'Stripe payment-link id (plink_...) of the current combined extras link on this parent booking, so it can be deactivated when replaced.';
