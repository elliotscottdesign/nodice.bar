-- Golf pay-link (office) — founder 1 Jan 2027.
-- The manual golf booking form gains a third settlement option, "Send pay
-- link", mirroring the CRM's enquiry-payment flow: the office creates the
-- booking as PENDING and Stripe mints a Payment Link the customer pays in
-- their own time. These two columns stamp that link on the booking so the
-- office can re-copy it and the bookings list can show "awaiting payment".
--
-- Safe to run more than once.

alter table public.bookings
  add column if not exists pay_url text;

alter table public.bookings
  add column if not exists pay_link_id text;
