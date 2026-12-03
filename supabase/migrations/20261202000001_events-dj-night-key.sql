-- =============================================================
-- DJ Special Events — link a ticketed event to its DJ night
-- =============================================================
-- Selected DJ nights (chosen per-date in the team-hub DJ tool) can sell
-- online tickets with a promoter, reusing the EXISTING special-event
-- ticketing + promoter portal. The DJ night stays the single source of
-- truth for identity (date, DJ, artwork) and renders ONCE on /events as a
-- synthetic read-only card fed from the team hub. The ticketed `events`
-- row created for that night is a SHADOW: it exists only to carry the
-- ticket tiers, the promoter and the /event?o=<id> checkout page.
--
-- `dj_night_key` ties a shadow events row to its DJ night using the SAME
-- synthetic id `lib/db/djNights.ts` already builds — `dj-<date>-<slot>`
-- (the same key `dj_night_overrides` keys per-night off). It lets the
-- public calendar suppress the shadow (the DJ card draws instead) and
-- lets the admin tell which DJ nights already have tickets set up, so the
-- founder never lists a night twice.
--
-- Additive + idempotent. Nothing reads the column until the website code
-- that ships alongside this migration goes live, and every code path that
-- touches it degrades gracefully when the column is absent — so the order
-- of (run this / deploy code) does not matter.
-- =============================================================

alter table public.events
  add column if not exists dj_night_key text;

-- One shadow events row per DJ night. Partial unique index so ordinary
-- (non-DJ) events are unaffected and only non-null keys must be unique.
create unique index if not exists events_dj_night_key_idx
  on public.events(dj_night_key)
  where dj_night_key is not null;

comment on column public.events.dj_night_key is
  'When set, this events row is the ticket SHADOW of a team-hub DJ night, '
  'keyed by its synthetic id dj-<date>-<slot>. The DJ night (not this row) '
  'draws on /events; this row only carries tickets + promoter + the '
  '/event?o=<id> checkout page. See lib/db/djTickets.ts.';
