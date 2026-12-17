# Coordination — shared-resource claims (nodice.bar)

Announce a claim before editing a shared file or running global DDL on the
Supabase project (rntcujcpsozvuxvmlejv). Clear your claim when done.

## Active claims

- **`app/(public)/events/page.tsx` + `app/(public)/deals/page.tsx`** (card link
  routing only) — _event-share-page session_, 12 Nov 2026. Back-fill: point
  every event/deal card at its `/event?o=<id>` page (additive link fallback;
  link_url still wins). No other logic touched. Clear when shipped.

## Done (claim cleared)

- **Promoter portal** — tables `promoters` / `event_promoters` /
  `promoter_notes` (additive, RLS-locked), edge fn `promoter`,
  `app/(public)/promoter/page.tsx`, `lib/db/promoter.ts`, and the additive
  Promoter panel in `app/admin/events/EventsAdminClient.tsx`. SHIPPED 25 Nov.
  DJ-portal panel (team-hub `dj` lane) + Phase 2 food→On A Roll follow on.

- **events.page_style column (DDL)** + `EventsAdminClient.tsx` (ticketing
  fields) + `app/(public)/event/page.tsx`, `lib/db/shareEvent.ts`,
  `components/EventTicketBooking.tsx` — PAGE / POP UP per-event selector.
  SHIPPED 12 Nov (origin/main 7cb56c1).

- **DJ Special Events — website half** (`dj-tickets` session, 2 Dec 2026).
  Touching: `lib/db/djNights.ts`, `lib/db/calendarEvents.ts` (add optional DJ
  ticket fields to DbCalendarEvent), NEW `lib/db/djTickets.ts`, NEW migration
  `…_events-dj-night-key.sql` (additive column `events.dj_night_key`),
  `app/(public)/events/page.tsx` (DJ-night de-dupe + Buy-Tickets CTA only —
  does not touch the 12 Nov card-link routing), `app/admin/events/
  EventsAdminClient.tsx` (DJ-row "Set up ticket sales" + hide shadow row +
  setTickets write-back). Reuses the existing special-event ticketing + the
  promoter portal unchanged. SHIPPED to main 2 Dec 2026 (91ade34); both
  migrations applied + all 3 edge functions deployed. Claim cleared.

- **FROZEN — DJ drinks-deal redemption on `event_entries`** (`dj-tickets`,
  2 Dec 2026). A DJ early-bird drinks-deal purchase is an ordinary
  `event_entries` row on the DJ night's shadow events row, plus these ADDITIVE
  columns (migration `20261202000002_event-entries-drink-deal-redemption.sql`):
    · `redemption_code text`  — UNIQUE (partial idx where not null); the code the
       bar claims the drink with. Minted by the website on payment.
    · `redeemed boolean not null default false`
    · `redeemed_at timestamptz`
    · `redeemed_by text`
  Till reads: drink-deal entries = `event_entries` JOIN `events` on event_id
  where `events.dj_night_key is not null` AND `event_entries.status='paid'` AND
  `redemption_code is not null`. deal_label = `ticket_types.name` (via
  ticket_type_id). buyer = attendee_name/email/phone. night = events.dj_night_key.
  Redeem (TILL lane owns): `update event_entries set redeemed=true,
  redeemed_at=now(), redeemed_by=<staff> where id=<entry> and redeemed=false`
  (conditional → 0 rows = already claimed). RLS unchanged (event_entries select
  is auth-only; service role bypasses) — buyer PII stays non-anon.
  Website still to deploy: `dj-deal-checkout` edge fn (mints code + inserts the
  entry) + stripe-webhook dj_deal handler (mark paid + email/SMS the code).

- **SHIPPED — darts scoreboard at `nodice.bar/score`** (`tournament` lane,
  3 Dec 2026). The QR by the dartboard points here: customers scan it and
  score their own game, up to six players, 301 / 501 / killer. New files only:
  `app/score/page.tsx` + `app/score/layout.tsx`, deliberately OUTSIDE the
  `(public)` group so the page carries no header, no footer, no admin bar and
  nothing to click through to. It imports nothing from `lib/` — the one server
  it talks to is the `darts` edge function (team repo owns it), which reads and
  writes one game's scores and touches no other table and no key. State lives
  in `darts_games` (code → jsonb), one row per board; `?g=<code>` opens a
  second board.
  **Shared file touched:** `components/CookieConsent.tsx` — five lines adding
  `/score` to the existing admin + kiosk skip list (it is one screen with no
  room for an overlay and sets no cookies of its own). Claim cleared; if you
  have that file open, merge rather than overwrite.

- **SHIPPED — multiple tags per event (POOL on a SPECIALS night)**
  (`tournament` lane, 9–10 Dec 2026). An event is ONE thing to LOOK at and
  several things to FIND: `events.category` still drives presentation (poster,
  colour, badge — SPECIALS wins), and the previously-unused `events.tags`
  text[] carries the extra filter tags. Why: picking SPECIALS in the admin
  rewrote the category, and `/pool` only ever accepted the three pool
  categories — so CUE KILLER NIGHT (9 Dec) and CUE 9 BALL NIGHT (16 Dec)
  dropped off /pool entirely, posters and all, and `tournament-checkout` would
  have refused the booking at the final step.
  Touched: `lib/db/tournaments.ts` (`loadOpenTournaments` accepts a night by
  category OR a POOL tag), `supabase/functions/tournament-checkout/index.ts`
  (same rule on the paying side — deployed), `app/(public)/events/page.tsx`
  (filter chips match every tag a night carries, not just the category's).
  `lib/db/calendarEvents.ts` needed nothing in the end — the `dj-tickets`
  session had already plumbed `tags` through.
  **Shared file claimed and cleared: `app/admin/events/EventsAdminClient.tsx`**
  — the tag picker was single-select, so the founder could not add POOL to a
  special himself (December's three were tagged by hand). Reassigned to the
  `tournament` lane by the founder on 10 Dec; the picker is now multi-select,
  one tag stays primary (it is what writes `category`), the rest write
  `events.tags`. If you have that file open, merge rather than overwrite.
