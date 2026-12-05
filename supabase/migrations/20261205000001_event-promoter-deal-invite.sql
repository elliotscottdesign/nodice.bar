-- =============================================================
-- Promoter portal — DJ deal invite marker
-- =============================================================
-- When a DJ night's Early Bird Deal goes live, the promoter (a DJ) is emailed a
-- link to their DJ portal's Ticket sales tab (CC the founder) so they can watch
-- deal sales live. This marks when that invite was sent, so it fires ONCE and
-- an edit never re-sends it. Additive; RLS already set on event_promoters.
-- =============================================================

alter table public.event_promoters
  add column if not exists deal_invite_sent_at timestamptz;
