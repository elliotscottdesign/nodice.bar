"use client";

import { supabase } from "@/lib/supabase";

// =============================================================
// calendarEvents — shim onto the new events platform
// =============================================================
// What used to be a thin wrapper around the `calendar_events`
// table is now a shim onto the unified `events` table that powers
// /admin/events. The shape (`DbCalendarEvent`) is preserved so the
// /events public page and CalendarEventModal don't need rewriting —
// the field names just get translated as data crosses this boundary:
//
//   title       ↔ events.name
//   body        ↔ events.description
//   image_url   ↔ events.poster_url  (nullable → "")
//   link_url    ↔ events.external_link
//   active      ↔ events.registration_open
//
// Writes set sensible defaults for the fields the calendar UI
// doesn't surface yet (category='dj_night', visible on calendar,
// not on pool/bar, no ticket required). The founder can change any
// of those from /admin/events.
// =============================================================

export type DbCalendarEvent = {
  id: string;
  event_date: string;
  start_time: string | null;
  title: string;
  body: string | null;
  image_url: string;
  link_url: string | null;
  active: boolean;
  subcategory: string | null;   // event type: DJ Night / Match Day / Pool Night / Food Night / Special Event
  // Signals the public calendar uses to pick a day's LEAD poster when a
  // day has several events (one-off/special beats recurring; see /events).
  // Optional because DJ-feed events (djNights.ts) don't carry them.
  category?: string | null;         // underlying events.category (pool_special, dj_night, drink_special, …)
  recurrence_type?: string | null;  // 'none' = one-off/special; weekly/monthly/… = recurring/regular
  /** Ticketed event (events.requires_ticket) — a ticketed night counts as a
   *  "special event" for the homepage rails even when its category is dj_night. */
  requires_ticket?: boolean | null;
  /** events.tags text[] — the five-group taxonomy (POOL/FOOD/SPECIALS/DJ/DEAL).
   *  Lets an event opt into MULTIPLE groups (e.g. a DJ night that's also a
   *  special). Empty/absent for DJ-feed events. */
  tags?: string[] | null;
  /** Show the title/time/body under the poster on the calendar card. */
  show_description?: boolean | null;
  // ── DJ Special Events (djNights.ts / djTickets.ts) — only ever set on
  //    synthetic DJ-feed cards, so the /events calendar can show a ticketed DJ
  //    night ONCE with a Buy-Tickets CTA. Absent on ordinary events-table rows.
  /** Raw feed slot for this DJ night (null for a single-session night). Keeps
   *  two-session Saturdays distinct and is what the team-hub write-back keys on. */
  dj_slot?: string | null;
  /** The night's own name ("BATUKE DE SICLANO"), used as the ticket event name
   *  when provisioning — richer than the DJ handle in `title`. */
  dj_night_name?: string | null;
  /** True when this DJ-feed night is a free OPEN-DECKS jam (feed kind
   *  "opendecks"), not a booked set. It can carry a theme name, so this flag
   *  is what keeps an open-decks night off the homepage Special events rail. */
  dj_open_decks?: boolean;
  /** The founder flagged this DJ night to sell tickets in the team-hub DJ tool. */
  sells_tickets?: boolean;
  /** Public Buy-Tickets URL for a ticketed DJ night — the shadow event's
   *  /event?o=<id> page when provisioned, else the team-hub feed's ticket_url.
   *  null/absent = not selling tickets on-site. */
  ticket_url?: string | null;
  /** The shadow events-platform row id backing this DJ night's tickets (when
   *  provisioned on this site). Drives the on-site checkout link + admin state. */
  ticket_event_id?: string | null;
  created_at: string;
  updated_at: string;
};

// The event-type tags the founder picks when adding/editing an event.
export const EVENT_TYPES = [
  "DJ Night",
  "Match Day",
  "Pool Night",
  "Food Night",
  "Deals",
  "Special Event",
] as const;

// A drinks DEAL — category drink_special OR a "Deals" calendar chip. Its poster
// is built page-shaped so it fills the team-hub drinks zine's front cover (the
// zine pulls the deal event's poster_url). Matches the zine edge function's own
// "deal" test. Lives here, next to EVENT_TYPES, because BOTH admin tabs build
// deal posters and each needs the same answer.
export function isDealEvent(
  category: string | null | undefined,
  subcategory: string | null | undefined,
): boolean {
  const subs = (subcategory ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  return category === "drink_special" || subs.includes("Deals");
}

// Fallback poster shown on the PUBLIC calendar when an event has no artwork of
// its own — keyed by category, so a customer never sees a blank tile (e.g. a
// recurring pool night nobody added art to). The admin still shows the real
// state, so you know which events are using the default. Swap any of these for
// bespoke default art by uploading a 4:5 image and changing the URL here.
const MEDIA =
  "https://rntcujcpsozvuxvmlejv.supabase.co/storage/v1/object/public/media/";
export const CATEGORY_DEFAULT_POSTERS: Record<string, string> = {
  // The five public tags (founder 26 Oct 2026 — POOL / FOOD / SPECIALS / DJ /
  // DEAL). The older long names below are kept for the events scroller, which
  // still resolves art from an event's free-text subcategory.
  DJ: MEDIA + "gallery/hero.events/1780755968715-red-decks-bitmap.png",
  POOL: MEDIA + "gallery/hero.pool/1780752253680-pool-bitmap.png",
  FOOD: MEDIA + "library/1781565605067-food-night-burger.jpg",
  DEAL: MEDIA + "gallery/hero.deals/1780768681209-deal-header-bitmap.png",
  SPECIALS: MEDIA + "library/1781564278755-happy-hour-pics.png",
  "DJ Night": MEDIA + "gallery/hero.events/1780755968715-red-decks-bitmap.png",
  "Match Day": MEDIA + "page/1780867523626-football-300x-colour.png",
  "Pool Night": MEDIA + "gallery/hero.pool/1780752253680-pool-bitmap.png",
  // No bespoke ping-pong fallback art yet — reuse the pool bitmap (only shows
  // when a ping-pong event has no poster of its own, which is rare).
  "Ping Pong": MEDIA + "gallery/hero.pool/1780752253680-pool-bitmap.png",
  "Food Night": MEDIA + "library/1781565605067-food-night-burger.jpg",
  "Deals": MEDIA + "gallery/hero.deals/1780768681209-deal-header-bitmap.png",
  "Special Event": MEDIA + "library/1781564278755-happy-hour-pics.png",
};
export function defaultPosterFor(subcategory: string | null): string {
  return (subcategory && CATEGORY_DEFAULT_POSTERS[subcategory]) || "";
}

export type NewCalendarEvent = Omit<
  DbCalendarEvent,
  "id" | "created_at" | "updated_at"
>;

// Internal row type for SELECTs against `events`.
type EventsRow = {
  id: string;
  event_date: string;
  start_time: string | null;
  name: string;
  description: string | null;
  poster_url: string | null;
  external_link: string | null;
  registration_open: boolean;
  subcategory: string | null;
  category: string | null;
  recurrence_type: string | null;
  requires_ticket: boolean | null;
  tags: string[] | null;
  show_description: boolean | null;
  created_at: string;
  updated_at: string;
};

const SELECT =
  "id, event_date, start_time, name, description, poster_url, external_link, registration_open, subcategory, category, recurrence_type, requires_ticket, tags, show_description, created_at, updated_at";

function toCalendar(r: EventsRow): DbCalendarEvent {
  return {
    id: r.id,
    event_date: r.event_date,
    start_time: r.start_time,
    title: r.name,
    body: r.description,
    image_url: r.poster_url ?? "",
    link_url: r.external_link,
    active: r.registration_open,
    subcategory: r.subcategory,
    category: r.category,
    recurrence_type: r.recurrence_type,
    requires_ticket: r.requires_ticket ?? false,
    tags: r.tags ?? [],
    show_description: r.show_description ?? true,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function fromCalendar(input: Partial<NewCalendarEvent>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.event_date !== undefined) out.event_date = input.event_date;
  if (input.start_time !== undefined) out.start_time = input.start_time;
  if (input.title !== undefined) out.name = input.title;
  if (input.body !== undefined) out.description = input.body;
  if (input.image_url !== undefined) out.poster_url = input.image_url || null;
  if (input.link_url !== undefined) out.external_link = input.link_url;
  if (input.active !== undefined) out.registration_open = input.active;
  if (input.subcategory !== undefined) out.subcategory = input.subcategory || null;
  return out;
}

// Reads — the public events calendar shows everything that's
// flagged show_on_events_calendar=true. The new admin can opt an
// event out of the calendar, but rows authored through this shim
// always get show_on_events_calendar=true on insert so the founder
// gets the "make it appear" behaviour they expect.
export async function loadCalendarEventsInRange(
  fromIso: string,
  toIso: string,
): Promise<DbCalendarEvent[]> {
  const { data, error } = await supabase()
    .from("events")
    .select(SELECT)
    .eq("show_on_events_calendar", true)
    // Paused events (a deal switched off from the deals admin) keep their rows
    // but drop off every public calendar surface — /events, the homepage
    // scroller and UpcomingEvents all read through here.
    .eq("paused", false)
    .gte("event_date", fromIso)
    .lte("event_date", toIso)
    .order("event_date", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as EventsRow[]).map(toCalendar);
}

export async function loadAllCalendarEvents(): Promise<DbCalendarEvent[]> {
  const { data, error } = await supabase()
    .from("events")
    .select(SELECT)
    .eq("show_on_events_calendar", true)
    // A paused deal is switched off — hidden from the calendar views too. It
    // stays fully visible + resumable in the deals admin (loadAllEvents).
    .eq("paused", false)
    .order("event_date", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as EventsRow[]).map(toCalendar);
}

export async function createCalendarEvent(
  row: NewCalendarEvent,
): Promise<DbCalendarEvent> {
  const payload = {
    ...fromCalendar(row),
    // Sensible defaults for fields the inline calendar modal doesn't
    // currently expose. The founder can refine via /admin/events.
    // Category defaults to the neutral "other" — it used to default to
    // "dj_night", which silently mis-tagged every hand-added event (pool
    // comps, food takeovers, chess…) as a DJ night and polluted the admin
    // category filter (founder 19 Oct 2026, taxonomy unification).
    category: "other",
    recurrence_type: "none",
    show_on_pool_schedule: false,
    show_on_events_calendar: true,
    show_on_bar_page: false,
    requires_ticket: false,
    bookable: true,
  };
  const { data, error } = await supabase()
    .from("events")
    .insert(payload)
    .select(SELECT)
    .single();
  if (error) throw error;
  return toCalendar(data as EventsRow);
}

export async function updateCalendarEvent(
  id: string,
  patch: Partial<NewCalendarEvent>,
): Promise<DbCalendarEvent> {
  const { data, error } = await supabase()
    .from("events")
    .update(fromCalendar(patch))
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error) throw error;
  return toCalendar(data as EventsRow);
}

export async function deleteCalendarEvent(id: string): Promise<void> {
  const { error } = await supabase().from("events").delete().eq("id", id);
  if (error) throw error;
}

// Apply one poster to many events at once — used to keep a recurring series'
// artwork in sync (change the artwork on one, they all follow).
export async function setPosterForEvents(
  ids: string[],
  imageUrl: string,
): Promise<void> {
  if (!ids.length) return;
  const { error } = await supabase()
    .from("events")
    .update({ poster_url: imageUrl || null })
    .in("id", ids);
  if (error) throw error;
}
