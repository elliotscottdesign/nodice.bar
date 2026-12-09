"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  loadCalendarEventsInRange,
  defaultPosterFor,
  type DbCalendarEvent,
} from "@/lib/db/calendarEvents";
import { loadDjNightsInRange, isDjEvent } from "@/lib/db/djNights";
import { loadOpenDecksNightsInRange } from "@/lib/db/openDecksNights";
import {
  loadLeadOrder,
  leadRankFromOrder,
  DEFAULT_LEAD_ORDER,
  type LeadBucket,
} from "@/lib/db/leadPriority";
import { useContent, useImage } from "@/lib/content";
import { mediaUrl } from "@/lib/media";
import { chipDisplay, DJ_PUBLIC } from "@/lib/publicLabels";
import { Editable } from "@/components/Editable";
import PageHero from "@/components/PageHero";
import { useEditMode } from "@/lib/editMode";
import CalendarEventModal from "@/components/CalendarEventModal";
import InstagramFeed from "@/components/InstagramFeed";

// /events — monthly calendar grid. Mon-Sun, 7 cols. Days with events
// show the artwork (4:5) + title + optional body + optional link.
// Founder uploads artwork + copy via /admin/calendar-events.

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAYS_FULL = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// One colour per event subcategory so the calendar reads at a glance
// (founder rule 2026-07-02). Returns Tailwind classes for:
//   - `stripe`  — a 3px accent bar down the left of the artwork
//   - `pill`    — the top-right badge that already showed subcategory
//   - `dot`     — a small round marker for lists/day-detail
//   - `hoverBorder` — desktop hover outline on a clickable card (2026-10-15),
//                     so the lift picks up the colour the card already uses
// Blank / unknown subcategory → neutral cream fallback so the grid
// stays consistent for untagged events.
const CATEGORY_COLOURS: Record<
  string,
  { stripe: string; pill: string; dot: string; hoverBorder: string }
> = {
  // The five event-tag colours, unified across the whole platform (founder
  // 2026-11-25): POOL=teal, FOOD=green, SPECIALS=orange, DJ=blue, DEAL=purple.
  // Keep in step with the admin calendar's GROUP map (DayCalendarClient).
  DJ: {
    stripe: "bg-sky-400",
    pill: "bg-sky-500/90 text-white",
    dot: "bg-sky-400",
    hoverBorder: "group-hover/card:border-sky-400",
  },
  POOL: {
    stripe: "bg-teal-400",
    pill: "bg-teal-500/90 text-white",
    dot: "bg-teal-400",
    hoverBorder: "group-hover/card:border-teal-400",
  },
  FOOD: {
    stripe: "bg-green-400",
    pill: "bg-green-500/90 text-white",
    dot: "bg-green-400",
    hoverBorder: "group-hover/card:border-green-400",
  },
  DEAL: {
    stripe: "bg-purple-400",
    pill: "bg-purple-500/90 text-white",
    dot: "bg-purple-400",
    hoverBorder: "group-hover/card:border-purple-400",
  },
  SPECIALS: {
    stripe: "bg-orange-400",
    pill: "bg-orange-500/90 text-white",
    dot: "bg-orange-400",
    hoverBorder: "group-hover/card:border-orange-400",
  },
};
const CATEGORY_FALLBACK = {
  stripe: "bg-cream/40",
  pill: "bg-ink/80 text-cream/85",
  dot: "bg-cream/50",
  hoverBorder: "group-hover/card:border-cream/40",
};
function categoryColours(subcategory: string | null | undefined) {
  if (!subcategory) return CATEGORY_FALLBACK;
  return CATEGORY_COLOURS[subcategory] ?? CATEGORY_FALLBACK;
}

// The public calendar colours + labels every event by its CATEGORY, using the
// SAME five tags as the admin (founder 26 Oct 2026: "make public facing filters
// the same… POOL / FOOD / SPECIALS / DJ / DEAL", and "CUE IS POOL"). A tag is a
// group over categories: everything pool-shaped (comps, specials, ping pong) is
// POOL; bingo sits under SPECIALS. chipForEvent() maps a category to its tag,
// which keys the colour (CATEGORY_COLOURS) and the default poster
// (defaultPosterFor). DJ-feed events carry no category, so they fall back to DJ.
const CATEGORY_TO_CHIP: Record<string, string> = {
  dj_night: "DJ",
  pool_tournament_doubles: "POOL",
  pool_tournament_singles: "POOL",
  pool_special: "POOL",
  ping_pong: "POOL",
  food_event: "FOOD",
  drink_special: "DEAL",
  special_event: "SPECIALS",
  bingo: "SPECIALS",
  // arcade / golf / other → no chip (neutral fallback, no filter match)
};
// The public filter chips, in the founder's order.
const FILTER_CHIPS = ["POOL", "FOOD", "SPECIALS", "DJ", "DEAL"];
function chipForEvent(ev: DbCalendarEvent): string | null {
  if (isDjEvent(ev)) return "DJ";
  return CATEGORY_TO_CHIP[ev.category ?? ""] ?? null;
}

/** EVERY tag an event answers to, for the filter chips (founder, 9 Dec 2026:
 *  "multiple tagging… with special events still taking the precedence, and
 *  then pool for any other filter listings"). A night is one thing to LOOK at
 *  — chipForEvent above, driven by its category, so SPECIALS still wins the
 *  poster, colour and badge — but it can be findable under several. A pool
 *  special tagged SPECIALS + POOL turns up under both chips instead of
 *  falling out of POOL the moment it is made special. */
function chipsForEvent(ev: DbCalendarEvent): string[] {
  const out = new Set<string>();
  const primary = chipForEvent(ev);
  if (primary) out.add(primary);
  for (const t of ev.tags ?? []) {
    const up = String(t).toUpperCase();
    if (FILTER_CHIPS.includes(up)) out.add(up);
  }
  return [...out];
}

// Where a card goes when you click it.
//
// Every event now opens its own shareable page at /event?o=<id> (founder,
// 12 Nov 2026 — supersedes the earlier "no invented destinations" rule). That
// is a STATIC route reading the id as a query param, so it never 404s on the
// static export — unlike a dynamic [id] path, which the old rule rightly
// warned against. An external organiser link (link_url), when set, still wins.
function eventDestination(ev: DbCalendarEvent): string {
  // A DJ night with an early-bird drinks deal sends you straight to its on-site
  // purchase page — the deal link wins over the DJ's Instagram (link_url).
  // ENTRY IS ALWAYS FREE; what's sold is a pre-bought drinks coupon.
  if (ev.ticket_url) return ev.ticket_url;
  return ev.link_url || `/event?o=${ev.id}`;
}

// A DJ night with a drinks deal renders ONCE: the synthetic DJ card draws (with
// the deal CTA) and its SHADOW events-platform row is suppressed. The shadow
// id rides on the DJ card as `ticket_event_id`, so dropping the matching
// calendar row needs no extra query. (A DJ night the founder flagged but never
// finished setting up has no shadow → nothing to suppress.)
//
// PARTY-DAY CONSOLIDATION (founder, 5 Dec 2026). A named, ticketed DJ party
// (sells tickets + has a night name + is backed by a shadow events row) OWNS
// its night: the whole day reads as ONE clean party card — the hand-made
// poster + the £5 Early Bird drinks deal. So on that date we also suppress the
// noise around it: any OTHER DJ-feed slot the same day (e.g. a nameless
// afternoon warm-up) and any drink_special "FREE DJs / deal" card, which would
// otherwise split the night into three competing posters. Tightly scoped —
// only a genuine ticketed, named party triggers it, so ordinary multi-event
// days are untouched. The party's own card and the night's hand-made poster
// still win the day's lead-poster sort downstream.
function isLeadParty(c: DbCalendarEvent): boolean {
  return Boolean(c.sells_tickets && c.dj_night_name && c.ticket_event_id);
}

function mergeDjAndCalendar(
  cal: DbCalendarEvent[],
  dj: DbCalendarEvent[],
  od: DbCalendarEvent[],
): DbCalendarEvent[] {
  const shadowIds = new Set(
    dj.map((c) => c.ticket_event_id).filter((x): x is string => !!x),
  );
  // Dates owned by a ticketed, named party, and that party's own card ids.
  const partyDates = new Set(dj.filter(isLeadParty).map((c) => c.event_date));
  const partyCardIds = new Set(dj.filter(isLeadParty).map((c) => c.id));

  const deduped = cal.filter((e) => {
    // The shadow events row is drawn by its DJ card instead.
    if (shadowIds.has(e.id)) return false;
    // On a party night, a same-day drinks deal is folded into the party card.
    if (partyDates.has(e.event_date) && e.category === "drink_special") {
      return false;
    }
    return true;
  });
  // On a party night, keep only the party's own DJ card; drop sibling slots.
  const djKept = dj.filter(
    (c) => !partyDates.has(c.event_date) || partyCardIds.has(c.id),
  );
  const odKept = od.filter((c) => !partyDates.has(c.event_date));
  return [...deduped, ...djKept, ...odKept];
}

// When a single day has MULTIPLE events, pick which one leads the calendar
// cell (its poster becomes the day's headline image). Founder rule
// (2026-10-13): the SPECIAL / one-off / limited-edition thing headlines a busy
// night FIRST, then a DJ night — never a recurring regular (a weekly pool
// tournament, a monthly Pingers "Sunday Sports", a standing martini+fries
// deal). Happy Hour always comes dead last.
//
// The priority order is now EDITABLE from /admin/event-priority — see
// lib/db/leadPriority.ts for the buckets, the classification and the saved
// order. This page loads the saved order (falling back to the old hard-coded
// default) and sorts each day's list by leadRankFromOrder(). The badge + full
// list in the cell and the tap/expand view still show EVERY event — only the
// lead-image choice changes.

// Show only the current month + next 3 — per founder direction,
// the scroller stays focused on "what's coming up" rather than
// inviting customers to browse historical events.
function buildMonthRange(): { year: number; month: number }[] {
  const now = new Date();
  const out: { year: number; month: number }[] = [];
  for (let i = 0; i <= 3; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    out.push({ year: d.getFullYear(), month: d.getMonth() });
  }
  return out;
}

function monthLabel(year: number, month: number): string {
  return new Date(year, month, 1).toLocaleDateString("en-GB", {
    month: "short",
    year: "numeric",
  });
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoFor(year: number, month: number, day: number): string {
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

// Render a Mon-Sun grid for the given month. Cells before the 1st
// (in the same row) and after the last day are padded with nulls so
// the layout always lines up to a 7-col grid.
function buildMonthGrid(
  year: number,
  month: number,
  skipBeforeDay?: number,
): (number | null)[] {
  const firstDow = (new Date(year, month, 1).getDay() + 6) % 7; // 0 = Mon
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  // Collapse fully-past weeks (founder, Oct 2026): for the CURRENT month,
  // drop any leading Mon-Sun week whose days are all before today, so the
  // calendar opens on the current week instead of making you scroll down
  // past the empty past weeks. The week containing today stays.
  if (skipBeforeDay != null) {
    let start = 0;
    while (start + 7 <= cells.length) {
      const week = cells.slice(start, start + 7);
      const lastDay = week.reduce<number>(
        (m, c) => (c != null && c > m ? c : m),
        0,
      );
      if (lastDay > 0 && lastDay < skipBeforeDay) start += 7;
      else break;
    }
    return cells.slice(start);
  }
  return cells;
}

function todayParts() {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

// "19:30:00" -> "7:30pm". Handles both HH:MM and HH:MM:SS as Postgres
// `time` can come back either way depending on the driver.
function formatTime(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(h)) return hhmm;
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`}${ampm}`;
}

export default function EventsPage() {
  const eyebrow = useContent("events.eyebrow", "What's on");
  const title = useContent("events.title", "Events");
  const intro = useContent(
    "events.intro",
    "Every poster on our calendar, gigs, tournaments, residencies, pop-ups, parties.",
  );
  const heroImage = useImage("events.hero_image", "");

  const months = useMemo(buildMonthRange, []);
  const today = useMemo(todayParts, []);

  const [active, setActive] = useState<{ year: number; month: number }>({
    year: today.year,
    month: today.month,
  });
  const [events, setEvents] = useState<DbCalendarEvent[]>([]);
  const [loading, setLoading] = useState(false);
  // The office-set order in which event kinds lead a busy day's poster
  // (/admin/event-priority). Defaults to the old hard-coded order, so the
  // calendar is unchanged until it's edited; loaded once on mount.
  const [leadOrder, setLeadOrder] = useState<LeadBucket[]>(DEFAULT_LEAD_ORDER);

  // Inline-edit state — only relevant when the founder has flipped
  // the admin Edit-mode toggle on the floating AdminBar.
  const editing = useEditMode();
  const [modalEvent, setModalEvent] = useState<DbCalendarEvent | null>(null);
  const [modalDate, setModalDate] = useState<string | null>(null);
  const modalOpen = modalEvent !== null || modalDate !== null;

  // Day-view popup state — opened when the customer clicks a day cell
  // that has multiple events. The popup shows every event for that
  // date at full size so the calendar cell itself stays compact.
  const [openDayIso, setOpenDayIso] = useState<string | null>(null);

  // Category filter — tick which kinds of event to show. All on by default.
  const [selectedCats, setSelectedCats] = useState<Set<string>>(
    () => new Set(FILTER_CHIPS),
  );
  const allCatsOn = selectedCats.size === FILTER_CHIPS.length;
  // "Event types" dropdown open state (founder 2026-09-11: the row of
  // pills was messy — collapse it into one labelled dropdown).
  const [typesOpen, setTypesOpen] = useState(false);
  const toggleCat = (c: string) =>
    setSelectedCats((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });

  function openAdd(dateIso: string) {
    setModalEvent(null);
    setModalDate(dateIso);
  }
  function openEdit(ev: DbCalendarEvent) {
    setModalDate(null);
    setModalEvent(ev);
  }
  function closeModal() {
    setModalEvent(null);
    setModalDate(null);
  }

  // Load events for whichever month is currently active. Extracted
  // into a callback so the post-save handler can re-fetch without
  // duplicating logic.
  const reload = useCallback(async () => {
    setLoading(true);
    const from = isoFor(active.year, active.month, 1);
    const lastDay = new Date(active.year, active.month + 1, 0).getDate();
    const to = isoFor(active.year, active.month, lastDay);
    // Manually-added events (this site's DB) + confirmed DJ nights (team hub
    // feed). allSettled so one source failing never blanks the other — a DB
    // hiccup still shows DJ nights, and a feed hiccup still shows your events.
    const [calRes, djRes, odRes] = await Promise.allSettled([
      loadCalendarEventsInRange(from, to),
      loadDjNightsInRange(from, to),
      loadOpenDecksNightsInRange(from, to),
    ]);
    const cal = calRes.status === "fulfilled" ? calRes.value : [];
    const dj = djRes.status === "fulfilled" ? djRes.value : [];
    const od = odRes.status === "fulfilled" ? odRes.value : [];
    setEvents(mergeDjAndCalendar(cal, dj, od));
    setLoading(false);
  }, [active.year, active.month]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const from = isoFor(active.year, active.month, 1);
    const lastDay = new Date(active.year, active.month + 1, 0).getDate();
    const to = isoFor(active.year, active.month, lastDay);
    Promise.allSettled([
      loadCalendarEventsInRange(from, to),
      loadDjNightsInRange(from, to),
      loadOpenDecksNightsInRange(from, to),
    ]).then((res) => {
      if (cancelled) return;
      const cal = res[0].status === "fulfilled" ? res[0].value : [];
      const dj = res[1].status === "fulfilled" ? res[1].value : [];
      const od = res[2].status === "fulfilled" ? res[2].value : [];
      setEvents(mergeDjAndCalendar(cal, dj, od));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [active.year, active.month]);

  // Load the office-set lead-poster order once. Never throws — on any
  // failure it keeps the default order already in state.
  useEffect(() => {
    let cancelled = false;
    loadLeadOrder().then((order) => {
      if (!cancelled) setLeadOrder(order);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const grid = useMemo(
    () =>
      buildMonthGrid(
        active.year,
        active.month,
        active.year === today.year && active.month === today.month
          ? today.day
          : undefined,
      ),
    [active.year, active.month, today.year, today.month, today.day],
  );

  // Index events by day-of-month for fast cell lookup. Multiple
  // events per day get stacked in the cell in date-add order.
  // Apply the category filter. When everything is selected we show all events
  // (including any category not in the filter list); narrowing filters by
  // subcategory.
  const visibleEvents = useMemo(
    () =>
      allCatsOn
        ? events
        : events.filter((e) => {
            // Match on ANY of the event's chips — its category-derived one
            // plus any extra tags. Events with no chip at all (arcade/golf/
            // other) drop out when the filter is narrowed.
            return chipsForEvent(e).some((c) => selectedCats.has(c));
          }),
    [events, selectedCats, allCatsOn],
  );

  const byDay = useMemo(() => {
    const m: Record<number, DbCalendarEvent[]> = {};
    for (const e of visibleEvents) {
      const d = parseInt(e.event_date.slice(-2), 10);
      (m[d] ??= []).push(e);
    }
    // Founder 2026-09-29 / 2026-10-13: when a night has multiple events /
    // deals, the SPECIAL / one-off thing — or a DJ night — is the primary:
    // its poster is the day's headline image and its link is the click
    // target. A recurring regular (weekly tournament, monthly Pingers,
    // standing deal) never headlines over a special. So sort each day's list
    // by leadRank (stable within a tier, so original order holds).
    for (const day of Object.keys(m)) {
      const list = m[Number(day)];
      list.sort(
        (a, b) =>
          leadRankFromOrder(a, leadOrder) - leadRankFromOrder(b, leadOrder),
      );
    }
    return m;
  }, [visibleEvents, leadOrder]);

  return (
    <main>
      <PageHero
        eyebrow={eyebrow}
        title={title}
        intro={intro}
        image={heroImage}
        eyebrowKey="events.eyebrow"
        titleKey="events.title"
        introKey="events.intro"
        sliderKey="hero.events"
      />

      {/* MONTH SCROLLER — horizontal scroll strip of month buttons.
          Active month highlighted; tap any other to switch. */}
      <section className="px-6 py-6">
        <div className="mx-auto max-w-6xl overflow-x-auto no-scrollbar">
          <div className="flex gap-2 pb-1">
            {months.map((m) => {
              const isActive = m.year === active.year && m.month === active.month;
              return (
                <button
                  key={`${m.year}-${m.month}`}
                  type="button"
                  onClick={() => setActive(m)}
                  className={`shrink-0 rounded-full border px-4 py-2 text-xs font-bold uppercase tracking-[0.18em] transition ${
                    isActive
                      ? "border-plonkPink bg-plonkPink text-white"
                      : "border-cream/15 text-cream/75 hover:border-cream/40 hover:text-cream"
                  }`}
                >
                  {monthLabel(m.year, m.month)}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* EVENT TYPES FILTER — one labelled dropdown (founder 2026-09-11,
          replacing the messy row of pills). Opens to a checklist; the
          calendar loads with every type selected, and the customer
          deselects the ones they don't want to see. */}
      <section className="px-6 pb-2">
        <div className="mx-auto max-w-6xl">
          <div className="relative inline-block">
            <button
              type="button"
              onClick={() => setTypesOpen((o) => !o)}
              aria-haspopup="true"
              aria-expanded={typesOpen}
              className="flex items-center gap-2 rounded-full border border-cream/25 bg-ink/40 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.16em] text-cream/85 transition hover:border-cream/60"
            >
              Event types
              <span className="text-cream/55">
                {allCatsOn
                  ? "· All"
                  : selectedCats.size === 0
                    ? "· None"
                    : `· ${selectedCats.size} of ${FILTER_CHIPS.length}`}
              </span>
              <svg
                width="10"
                height="6"
                viewBox="0 0 10 6"
                fill="none"
                className={`transition-transform ${typesOpen ? "rotate-180" : ""}`}
                aria-hidden="true"
              >
                <path
                  d="M1 1l4 4 4-4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            {typesOpen && (
              <>
                {/* Click-away backdrop — closes the menu on any outside tap. */}
                <button
                  type="button"
                  aria-label="Close event types menu"
                  onClick={() => setTypesOpen(false)}
                  className="fixed inset-0 z-30 cursor-default"
                />
                <div
                  role="menu"
                  className="absolute left-0 z-40 mt-2 w-60 rounded-2xl border border-cream/15 bg-ink/95 p-2 shadow-xl backdrop-blur"
                >
                  <div className="flex items-center justify-between px-2 py-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-cream/45">
                      Show on calendar
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCats(
                          allCatsOn ? new Set() : new Set(FILTER_CHIPS),
                        )
                      }
                      className="text-[10px] font-bold uppercase tracking-[0.14em] text-plonkPink hover:text-plonkPink/80"
                    >
                      {allCatsOn ? "Clear all" : "Select all"}
                    </button>
                  </div>
                  <ul className="mt-1">
                    {FILTER_CHIPS.map((c) => {
                      const on = selectedCats.has(c);
                      return (
                        <li key={c}>
                          <button
                            type="button"
                            onClick={() => toggleCat(c)}
                            role="menuitemcheckbox"
                            aria-checked={on}
                            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm text-cream/85 transition hover:bg-cream/5"
                          >
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] ${
                                on
                                  ? "border-plonkPink bg-plonkPink text-white"
                                  : "border-cream/30 text-transparent"
                              }`}
                            >
                              ✓
                            </span>
                            {chipDisplay(c)}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </>
            )}
          </div>
        </div>
      </section>

      {/* CALENDAR GRID — 1 col on mobile (each day full-width, scroll
          vertically), 7 cols Mon-Sun on tablet+. The weekday header row
          and padding cells are hidden on mobile because they only make
          sense in the 7-col grid layout. */}
      <section className="px-3 pb-24 sm:px-6">
        <div className="mx-auto max-w-7xl">
          {/* Sticky weekday header — sits above whichever week you're
              looking at as the month scrolls. Hidden on mobile where
              the grid is one column (the day-of-week label moves into
              each card instead — see below). */}
          <div className="sticky top-0 z-20 hidden -mx-1 bg-ink/95 px-1 py-3 backdrop-blur sm:block">
            <div className="grid grid-cols-7 gap-2">
              {WEEKDAYS.map((w) => (
                <div
                  key={w}
                  className="text-center text-xs font-bold uppercase tracking-[0.22em] text-cream/55"
                >
                  {w}
                </div>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-7 sm:gap-2">

            {grid.map((day, i) => {
              if (day === null) {
                // Padding cell — only renders on desktop where it
                // matters for grid alignment. Hidden on mobile single-
                // column where it would just create empty gaps.
                return <div key={`pad-${i}`} className="hidden min-h-[110px] sm:block" />;
              }
              const isToday =
                day === today.day &&
                active.year === today.year &&
                active.month === today.month;
              // Past days in the CURRENT month (the month range never
              // includes earlier months, so this only fires here).
              // Founder 2026-09-11: the calendar should start at today —
              // a DJ night earlier this month must not appear above the
              // current date. Past days are treated as empty: skipped on
              // mobile, shown as a dimmed empty cell on desktop so the
              // 7-col grid alignment survives. Edit mode still shows all.
              const isPastDay =
                !editing &&
                active.year === today.year &&
                active.month === today.month &&
                day < today.day;
              const dayEvents = isPastDay ? [] : byDay[day] ?? [];
              const dayIso = isoFor(active.year, active.month, day);

              // Mobile FOMO rule (founder 2026-07-02): dead dates
              // create a massive black void on phones. Skip empty
              // days entirely on mobile so the calendar scrolls
              // straight to the next real event. Desktop keeps
              // empty cells so the 7-col grid alignment stays.
              // Edit mode always shows every day so admin can add.
              const skipOnMobile = dayEvents.length === 0 && !editing;
              return (
                <article
                  key={`d-${day}`}
                  className={`group relative flex-col overflow-hidden rounded-md border bg-ink/40 sm:flex sm:rounded-xl ${
                    skipOnMobile ? "hidden" : "flex"
                  } ${
                    /* Today = a clear WHITE ring (founder 7 Aug 2026) — the
                       old thin pink border vanished against a page full of
                       pink event chrome. */
                    isToday
                      ? "border-cream ring-2 ring-cream"
                      : "border-cream/10"
                  } ${isPastDay ? "opacity-30" : ""} ${editing && !isToday ? "ring-1 ring-cream/10" : ""}`}
                >
                  {/* Day-number header — DESKTOP only. Sits ABOVE the poster
                      in normal flow so the date never covers the artwork
                      (founder 19 Oct 2026 — the old absolute badge sat on top
                      of the poster). On mobile the dedicated header strip below
                      carries the date instead. */}
                  <div className="hidden items-center px-2 pt-2 pb-1 sm:flex">
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                        isToday ? "bg-cream text-ink" : "bg-ink/80 text-cream/85"
                      }`}
                    >
                      {day}
                    </span>
                  </div>

                  {/* Mobile date header — dedicated strip so the day
                      number, full weekday name and month all get
                      breathing room. Bigger + clearer per founder
                      request; today's date highlights in plonkPink. */}
                  {(() => {
                    const dow =
                      new Date(dayIso + "T00:00:00").getDay() === 0
                        ? 6
                        : new Date(dayIso + "T00:00:00").getDay() - 1;
                    return (
                      <div
                        className={`flex items-baseline gap-3 border-b px-4 py-3 sm:hidden ${
                          isToday
                            ? "border-cream/50 bg-cream/10"
                            : "border-cream/10 bg-ink/60"
                        }`}
                      >
                        <span
                          className={`font-display text-3xl leading-none ${
                            isToday ? "text-cream" : "text-cream"
                          }`}
                        >
                          {day}
                        </span>
                        <span className="text-sm font-bold uppercase tracking-[0.22em] text-cream/80">
                          {WEEKDAYS_FULL[dow]}
                        </span>
                        <span className="ml-auto text-xs font-bold uppercase tracking-widest text-cream/50">
                          {MONTHS_SHORT[active.month]}
                        </span>
                      </div>
                    );
                  })()}

                  {/* In-cell "+ Add event" overlay button — visible only
                      in admin Edit mode, sits in the top-right corner so
                      it doesn't fight the day-number badge. */}
                  {editing && (
                    <button
                      type="button"
                      onClick={() => openAdd(dayIso)}
                      title="Add event to this day"
                      className="absolute right-1 top-1 z-20 rounded-full bg-plonkPink px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white opacity-90 transition hover:opacity-100 sm:right-2 sm:top-2"
                    >
                      + Add
                    </button>
                  )}

                  {/* Stack of events for this day.
                      RULES:
                      - 0 events  → empty 4:5 placeholder (keeps grid rhythm)
                      - 1 event   → full DayEventCard (existing layout)
                      - 2+ events → condensed MultiEventStack, capped at
                        roughly 1.5× the height of a single card, with
                        click-to-expand into a full-size popup. Prevents a
                        busy day (e.g. 27 Jun with 4 listings) blowing out
                        the whole grid row. */}
                  <div className="flex flex-1 flex-col gap-1">
                    {dayEvents.length === 0 ? (
                      editing ? (
                        <button
                          type="button"
                          onClick={() => openAdd(dayIso)}
                          className="aspect-[4/5] w-full cursor-pointer bg-transparent transition hover:bg-cream/5"
                          aria-label="Add event to this day"
                        />
                      ) : (
                        <div className="aspect-[4/5] w-full" />
                      )
                    ) : dayEvents.length === 1 ? (
                      <DayEventCard
                        key={dayEvents[0].id}
                        ev={dayEvents[0]}
                        editing={editing}
                        onEdit={() => openEdit(dayEvents[0])}
                        onOpen={() => setOpenDayIso(dayIso)}
                      />
                    ) : (
                      <MultiEventStack
                        events={dayEvents}
                        onOpen={() => setOpenDayIso(dayIso)}
                      />
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {loading && (
            <p className="mt-6 text-center text-xs text-cream/45">Loading…</p>
          )}

          {visibleEvents.length === 0 && !loading && (
            <p className="mt-12 text-center text-sm text-cream/55">
              {events.length > 0 && !allCatsOn ? (
                <>
                  No matching events for {monthLabel(active.year, active.month)}.
                  Try showing more types above.
                </>
              ) : (
                <Editable k="events.empty_state">
                  Nothing yet for {monthLabel(active.year, active.month)}, check
                  back soon.
                </Editable>
              )}
            </p>
          )}
        </div>
      </section>

      {/* ─── Join our Community ─── one uniform block under the calendar
          (founder, 26 Oct 2026): Open Decks sign-up, the pro-DJ open call and
          the Record Stores list, stacked as consistent cards. Each row keeps its
          own destination / behaviour — just restyled, reordered and grouped. */}
      <section className="px-6 pb-8 pt-4">
        <div className="mx-auto max-w-3xl">
          <h2 className="font-display text-3xl uppercase tracking-wide text-cream sm:text-4xl">
            Join our Community
          </h2>
          <div className="mt-4 flex flex-col gap-3">
            {/* 1 · Open Decks sign-up */}
            <a
              href="/open-decks/"
              className="group flex flex-wrap items-center gap-4 rounded-2xl border border-cream/12 bg-ink/40 px-5 py-5 transition hover:border-plonkPink/60 sm:px-6"
            >
              <div className="min-w-[200px] flex-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-plonkTeal">
                  {DJ_PUBLIC.recruitEyebrow}
                </p>
                <p className="mt-0.5 font-display text-xl uppercase tracking-wide text-cream sm:text-2xl">
                  Wanna play open decks?
                </p>
                <p className="mt-1 text-sm leading-snug text-cream/70">
                  Free 1-hour slots on our quiet nights, grab a date and come play.
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-plonkPink px-6 py-3 text-xs font-bold uppercase tracking-[0.18em] text-white transition group-hover:opacity-90">
                Sign up here
              </span>
            </a>

            {/* 2 · Professional DJ access */}
            <a
              href="https://team.nodice.bar/dj/join"
              className="group flex flex-wrap items-center gap-4 rounded-2xl border border-cream/12 bg-ink/40 px-5 py-5 transition hover:border-plonkPink/60 sm:px-6"
            >
              <div className="min-w-[200px] flex-1">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-plonkTeal">
                  Professionals only
                </p>
                <p className="mt-0.5 font-display text-xl uppercase tracking-wide text-cream sm:text-2xl">
                  Want to play at No Dice?
                </p>
                <p className="mt-1 text-sm leading-snug text-cream/70">
                  {DJ_PUBLIC.recruitProfile} and our booking team will be in touch, no need to know anyone.
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-plonkPink px-6 py-3 text-xs font-bold uppercase tracking-[0.18em] text-white transition group-hover:opacity-90">
                {DJ_PUBLIC.recruitCta}
              </span>
            </a>

            {/* 3 · Record Stores We Love (keeps its expander behaviour) */}
            <RecordStores />
          </div>
        </div>
      </section>

      {/* Live @nodice.bar feed under the calendar. Same Behold widget
          as the homepage; copy is independently editable via its own
          CMS keys so the wording can vary between pages. */}
      <InstagramFeed
        eyebrowKey="events.instagram.eyebrow"
        eyebrowFallback="@nodice.bar"
        headingKey="events.instagram.heading"
        headingFallback="What's been going on."
      />

      {/* Inline create/edit modal — only mounted when something is
          open. Save / delete refresh the month's events. */}
      {modalOpen && (
        <CalendarEventModal
          event={modalEvent}
          defaultDate={modalDate ?? undefined}
          onClose={closeModal}
          onSaved={async () => {
            closeModal();
            await reload();
          }}
        />
      )}

      {/* Day-view popup — opens when the customer clicks a calendar
          cell that has multiple events. Shows every event for that
          date at full size so the grid cell can stay compact. */}
      {openDayIso && (
        <DayEventsPopup
          dateIso={openDayIso}
          events={byDay[parseInt(openDayIso.slice(-2), 10)] ?? []}
          editing={editing}
          onEditEvent={(ev) => {
            setOpenDayIso(null);
            openEdit(ev);
          }}
          onClose={() => setOpenDayIso(null)}
        />
      )}
    </main>
  );
}

// Single event card inside a day cell. Image is 4:5 per brief.
// Title + optional body + optional link sit beneath the image.
//
// In admin Edit mode (`editing=true`), the whole card becomes a
// button that calls onEdit instead of opening the public link. A
// small pencil pill in the top-right hints at the click target.
//
// CLICK AFFORDANCE (founder 2026-10-15). A card with a link used to look
// IDENTICAL to one without, so customers couldn't tell which posters opened
// anything. Now a linked card says so, in this order of importance:
//   1. A ↗ glyph on the title line, ALWAYS visible — never hover-only.
//      Load-bearing: most of these customers are on a phone, where there is
//      no hover, so a hover-only hint just reads as a dead card. It sits on
//      the title line and NOT on the artwork — the posters are the point of
//      this page, and both poster corners are already taken (category chip
//      top-right, EDIT pill bottom-right in edit mode).
//   2. The whole card is the hit target, not just the title.
//   3. The title underlines and lightens on hover, like any other link.
//   4. Desktop-only lift: the poster brightens a touch and a 1px outline
//      picks up the card's own category colour. A bonus on top of 1, never
//      the only signal.
// A card with no link gets NONE of this — that's the point: the glyph is
// what tells the two apart. No glyph in edit mode either, where the EDIT
// pill is the affordance and the card opens the editor instead.
function DayEventCard({
  ev,
  editing,
  onEdit,
  onOpen,
}: {
  ev: DbCalendarEvent;
  editing: boolean;
  onEdit: () => void;
  /** When set (and not editing), a public click opens the big day popup instead
   *  of navigating to the event's own link — so EVERY event opens large first,
   *  the way a multi-event day already does (founder, 18 Oct 2026). The event's
   *  own link is still reachable from the copy of this card rendered INSIDE the
   *  popup, which is given no onOpen and so keeps its normal link behaviour. */
  onOpen?: () => void;
}) {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
  // No artwork of its own → fall back to the category default so a customer
  // never sees a blank tile.
  // An event can carry several tags; the primary (highest-priority) one drives
  // its single colour swatch, default poster and grid badge.
  const primary = chipForEvent(ev);
  const raw = ev.image_url || defaultPosterFor(primary);
  const src = mediaUrl(
    raw && raw.startsWith("/") ? `${base}${raw}` : raw,
    { w: 800 },
  );
  // DJ nights are auto-fed from the team hub — shown everywhere but never
  // editable from this site's admin (the DJ system owns them).
  const dj = isDjEvent(ev);
  // The description (title / time / body) under the poster is a per-event
  // toggle — off for deals and DJ nights whose poster already says it all, on
  // for events that want the extra context. DJ-fed nights are always off.
  const showDesc = !dj && (ev.show_description ?? true);

  const cc = categoryColours(primary);

  // Edit mode wins over the public link (see the return below), so a card is
  // only "clickable" in the public sense when we're NOT editing it.
  const editable = editing && !dj;
  // When onOpen is provided (the grid's single-event card), a public click opens
  // the big day popup rather than following the event's own link. In that case
  // the ↗ new-tab affordance is suppressed and the whole card is that button —
  // the link itself lives on the card INSIDE the popup.
  const opensPopup = !editable && !!onOpen;
  const href = editable || opensPopup ? null : eventDestination(ev);
  // A link typed as root-relative ("/bingo") gets the same basePath prefix the
  // artwork above does, so it survives a future move onto a subpath. Absolute
  // links (the usual case) pass through untouched.
  const resolvedHref =
    href && href.startsWith("/") ? `${base}${href}` : href;

  const inner = (
    <div className="relative flex h-full flex-col">
      {/* Desktop hover outline in the card's own category colour. Absolute +
          pointer-events-none so it costs no layout and never eats a click;
          `group-hover/card` only matches the <a> below, so a non-clickable
          card never lights up (the day cell itself carries a plain `group`,
          which is why this variant is NAMED). */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-20 border border-transparent transition-colors duration-200 ${cc.hoverBorder}`}
      />
      {/* 4:5 artwork slot. object-contain (founder rule 2026-07-02)
          so uploaded posters are shown WHOLE — portrait DJ flyers,
          square Deals cards, landscape food shots all fit without
          mid-image cropping. Any letterbox space fills against bg-ink
          so the card still reads clean. */}
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-ink">
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={ev.title}
            loading="lazy"
            className="h-full w-full object-contain transition duration-200 group-hover/card:brightness-110"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[10px] uppercase tracking-widest text-cream/40">
            no artwork
          </div>
        )}
        {/* The category label used to sit here, ON the poster. Founder
            19 Oct 2026: nothing covers the artwork — it's moved into the
            caption below (the left-edge colour stripe still flags the
            category for poster-only cards that have no caption). */}
        {editing && !dj && (
          <span className="absolute bottom-1 right-1 z-10 rounded-full bg-cream/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ink">
            Edit
          </span>
        )}
      </div>
      {/* Early-bird drinks-deal flag — a DJ night selling a pre-bought drinks
          coupon shows a clear pill so customers know this poster has a deal to
          buy. ENTRY IS ALWAYS FREE; this is a drinks coupon, not admission. The
          whole card routes to the on-site purchase page (eventDestination →
          ticket_url). Under the poster, never on it (founder rule 19 Oct 2026). */}
      {ev.ticket_url && (
        <div className="px-1.5 pt-1.5 sm:px-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-plonkPink px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-white transition group-hover/card:bg-plonkPink/90 sm:text-[10px]">
            🍹 Early Bird Deal
          </span>
        </div>
      )}
      {/* Title + time + body — a per-event toggle (showDesc). When off, the
          poster stands alone and the whole card is still the link. */}
      {showDesc && (
        <div className="px-1.5 py-1.5 sm:px-2 sm:py-2">
          {/* Category chip — moved OFF the poster (founder 19 Oct 2026) so the
              artwork is never covered. Sits above the title in the caption. */}
          {primary && (
            <span
              className={`mb-1 inline-block rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider ${cc.pill}`}
            >
              {chipDisplay(primary)}
            </span>
          )}
          {/* Title line doubles as the link affordance: the ↗ is pinned to its
              right edge (off the poster, see the note above the component) and
              the title underlines + lightens on hover like any other link. */}
          <div className="flex items-start gap-1">
            <p className="line-clamp-2 min-w-0 flex-1 text-[10px] font-bold uppercase tracking-wider text-cream transition-colors group-hover/card:text-white group-hover/card:underline sm:text-[11px]">
              {ev.title}
            </p>
            {resolvedHref && (
              <span
                aria-hidden="true"
                className="mt-px shrink-0 text-[10px] leading-none text-cream/70 transition-colors group-hover/card:text-cream sm:text-[11px]"
              >
                ↗
              </span>
            )}
          </div>
          {ev.start_time && (
            <p className="mt-1 text-[9px] font-bold uppercase tracking-[0.18em] text-plonkPink sm:text-[10px]">
              {formatTime(ev.start_time)}
            </p>
          )}
          {ev.body && (
            <p className="mt-1 line-clamp-2 text-[9px] leading-snug text-cream/65 sm:text-[10px]">
              {ev.body}
            </p>
          )}
        </div>
      )}
      {/* Poster-only cards have NO title line to hang the ↗ on — and DJ nights
          are always poster-only (showDesc is forced off for them above). They
          can still be links, and a link that looks identical to a dead card is
          the very problem the affordance note above exists to fix. So give
          them their own slim ↗ row UNDER the poster. Deliberately not ON the
          artwork: founder rule 19 Oct 2026 is that nothing covers the poster. */}
      {!showDesc && resolvedHref && !ev.ticket_url && (
        <div className="flex justify-end px-1.5 py-1 sm:px-2">
          <span
            aria-hidden="true"
            className="text-[10px] leading-none text-cream/70 transition-colors group-hover/card:text-cream sm:text-[11px]"
          >
            ↗
          </span>
        </div>
      )}
    </div>
  );

  // Edit mode wins over the public link — clicking always opens the
  // editor instead of navigating away. DJ nights are read-only (managed
  // in the team hub), so they fall through to the normal display.
  if (editable) {
    return (
      <button
        type="button"
        onClick={onEdit}
        className="flex-1 cursor-pointer overflow-hidden text-left transition hover:opacity-90"
      >
        {inner}
      </button>
    );
  }

  // Public single-event card asked to open the day popup — the whole card is a
  // button that opens it large (same destination as a multi-event day). group/card
  // keeps the hover lift so it still reads as clickable.
  if (opensPopup) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className="group/card block flex-1 cursor-pointer overflow-hidden text-left transition hover:opacity-90"
      >
        {inner}
      </button>
    );
  }

  // The whole card is the hit target, and it opens in a new tab per the
  // founder's brief, so a customer browsing the diary never loses their
  // place in it.
  return resolvedHref ? (
    <a
      href={resolvedHref}
      target="_blank"
      rel="noopener noreferrer"
      className="group/card block flex-1 overflow-hidden"
    >
      {inner}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  ) : (
    // No link on the event — stays a plain, honestly non-clickable card with
    // no ↗ and no hover lift. Add a link in /admin/events to change that.
    <div className="flex-1">{inner}</div>
  );
}

// =============================================================
// MultiEventStack — condensed multi-event cell
// =============================================================
// Renders inside a day cell when 2+ events fall on the same date.
// Caps the visual footprint at roughly 1.5× a single DayEventCard
// regardless of how many events there are (2 or 20), so a busy day
// can never blow out the row's height.
//
// Layout:
//   • Top half: the first event's artwork (or a "stack" badge if
//     no artwork) at a shorter aspect than a normal card
//   • Bottom: a vertical list of small chips — one per event — with
//     title + start_time
//   • Top-right pill: "N EVENTS"
//
// The whole cell is one button — clicking anywhere opens the
// DayEventsPopup with the full list at original card size.
// =============================================================
function MultiEventStack({
  events,
  onOpen,
}: {
  events: DbCalendarEvent[];
  onOpen: () => void;
}) {
  const base = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const first = events[0];
  const headlineRaw = first.image_url || defaultPosterFor(chipForEvent(first));
  const headlineSrc = mediaUrl(
    headlineRaw && headlineRaw.startsWith("/")
      ? `${base}${headlineRaw}`
      : headlineRaw,
    { w: 1200 },
  );
  // Founder 2026-07-02: on mobile, show every event's thumbnail side-
  // by-side so DJs / food residencies / promos get visible artwork
  // instead of being buried under a single headline. Cap at 4 so a
  // busy day doesn't shrink each poster to nothing; overflow becomes
  // "+N more".
  const MOBILE_THUMB_CAP = 4;
  const mobileThumbs = events.slice(0, MOBILE_THUMB_CAP);
  const mobileOverflow = Math.max(0, events.length - MOBILE_THUMB_CAP);
  function thumbSrc(ev: DbCalendarEvent): string {
    const raw = ev.image_url || defaultPosterFor(chipForEvent(ev));
    if (!raw) return "";
    return mediaUrl(raw.startsWith("/") ? `${base}${raw}` : raw, { w: 400 });
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${events.length} events on this day`}
      className="group flex flex-1 cursor-pointer flex-col overflow-hidden text-left transition hover:opacity-90"
    >
      {/* MOBILE — every poster shown side-by-side. object-contain so
          portrait posters aren't cropped weirdly. Founder rule: no
          hidden DJ artwork behind a "tap to expand". */}
      <div className="relative flex w-full gap-0.5 overflow-hidden bg-ink sm:hidden">
        {mobileThumbs.map((ev) => {
          const src = thumbSrc(ev);
          return (
            <div
              key={ev.id}
              className="relative aspect-square flex-1 overflow-hidden bg-ink"
            >
              {/* No colour stripe here — founder 20 Oct 2026: the artwork stands
                  alone on mobile; the category is shown by the dot in the list
                  below, not a line over the poster. */}
              {src ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={src}
                  alt={ev.title}
                  loading="lazy"
                  className="h-full w-full object-contain"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[9px] uppercase tracking-widest text-cream/40">
                  {ev.title.slice(0, 3)}
                </div>
              )}
            </div>
          );
        })}
        {mobileOverflow > 0 && (
          <div className="flex aspect-square w-10 shrink-0 items-center justify-center bg-ink/70 text-[11px] font-bold uppercase tracking-widest text-plonkPink">
            +{mobileOverflow}
          </div>
        )}
      </div>

      {/* DESKTOP — single headline poster, uncovered (the count moved to the
          caption below, founder 19 Oct 2026). Hidden on mobile via
          `hidden sm:block`. */}
      <div className="relative hidden aspect-square w-full overflow-hidden bg-ink sm:block">
        {headlineSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={headlineSrc}
            alt={first.title}
            loading="lazy"
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-[9px] uppercase tracking-widest text-cream/40">
            multi-event
          </div>
        )}
      </div>

      {/* Chip stack — one chip per event. Limited to the first 4 so
          the cell can't grow further; "+N more" if there are extras.
          A small subcategory-coloured dot leads each row so the
          founder / customer can eyeball the day's mix at a glance. */}
      <div className="flex flex-col gap-0.5 px-1.5 py-1.5 sm:px-2 sm:py-2">
        {/* Event count — moved OFF the poster into the caption (founder 19 Oct
            2026) so the artwork is never covered. */}
        <span className="mb-0.5 text-[9px] font-bold uppercase tracking-widest text-plonkPink">
          {events.length} events
        </span>
        {events.slice(0, 4).map((ev) => {
          const c = categoryColours(chipForEvent(ev));
          return (
            <div
              key={ev.id}
              className="flex items-center justify-between gap-1.5 truncate"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${c.dot}`}
                />
                <span className="line-clamp-1 text-[10px] font-bold uppercase tracking-wider text-cream sm:text-[11px]">
                  {ev.title}
                </span>
              </span>
              {ev.start_time && (
                <span className="shrink-0 text-[9px] font-bold uppercase tracking-[0.18em] text-plonkPink sm:text-[10px]">
                  {formatTime(ev.start_time)}
                </span>
              )}
            </div>
          );
        })}
        {events.length > 4 && (
          <span className="text-[9px] font-bold uppercase tracking-wider text-plonkPink sm:text-[10px]">
            + {events.length - 4} more
          </span>
        )}

        <span className="mt-1 text-[9px] font-bold uppercase tracking-widest text-cream/55 group-hover:text-cream/85">
          Tap to expand →
        </span>
      </div>
    </button>
  );
}

// =============================================================
// DayEventsPopup — full-size view of every event on one date
// =============================================================
// Opens from a MultiEventStack click. Centred modal with the date
// heading at the top and the day's events stacked at their full
// DayEventCard size (artwork + title + body + time + link). In
// admin Edit mode, tapping a card opens the inline edit form
// (reuses the existing CalendarEventModal flow upstream).
// =============================================================
function DayEventsPopup({
  dateIso,
  events,
  editing,
  onEditEvent,
  onClose,
}: {
  dateIso: string;
  events: DbCalendarEvent[];
  editing: boolean;
  onEditEvent: (ev: DbCalendarEvent) => void;
  onClose: () => void;
}) {
  // Close on Escape — standard modal behaviour. Mounting listener
  // only while the popup is open avoids leaks.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const heading = new Date(dateIso + "T00:00:00").toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/80 p-4 sm:p-8"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl rounded-2xl border border-cream/15 bg-ink p-6 text-cream"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={`Events on ${heading}`}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="absolute right-3 top-3 rounded-full border border-cream/20 px-3 py-1 text-xs font-bold uppercase tracking-widest text-cream/75 transition hover:border-cream/45"
        >
          ×
        </button>

        <div className="mb-1 text-[11px] font-bold uppercase tracking-[0.28em] text-plonkPink">
          {events.length} event{events.length === 1 ? "" : "s"}
        </div>
        <h2 className="font-display text-2xl uppercase tracking-wider sm:text-3xl">
          {heading}
        </h2>

        {/* Grid of full-size event cards. A single event gets the full modal
            width so its poster opens BIG (founder 19 Oct 2026); 2+ events go
            1 column on mobile, 2 on tablet+ so the popup stays compact. */}
        <div
          className={`mt-6 grid gap-4 ${
            events.length === 1 ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2"
          }`}
        >
          {events.map((ev) => (
            <div
              key={ev.id}
              className="overflow-hidden rounded-xl border border-cream/10 bg-ink/40"
            >
              <DayEventCard
                ev={ev}
                editing={editing}
                onEdit={() => onEditEvent(ev)}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// =============================================================
// Record Stores We Love — founder-curated digging list
// =============================================================
// Collapsible section between the calendar and the Instagram feed.
// 12 shops with Instagram handles; Hackney/East London first, then
// two flagged worth-the-trip entries. Collapsed by default so the
// page length stays calendar-first. (Founder list, 6 Aug 2026.)
const RECORD_STORES: {
  name: string;
  handle: string;
  area: string;
  note: string;
  flag?: string;
}[] = [
  { name: "Oca Records", handle: "oca_records_ldn", area: "115 High St, Walthamstow E17", note: "The E17 stop, right on Walthamstow High Street, mid-market. Make a day of it with the stalls." },
  { name: "Rook Records", handle: "rookrecords", area: "Hackney Wick, E3", note: "Jazz, soul, disco into house. Reggae and hip hop. Heavy on US and Japanese second-hand imports." },
  { name: "Stranger Than Paradise", handle: "strangerthanparadiserecords", area: "Mare Street Market, E8", note: "New releases and leftfield. The tastemaker shop." },
  { name: "Kingsland Records", handle: "kingsland_records", area: "492 Kingsland Rd, E8", note: "Reggae, jazz, African, Latin, highlife, soukous, funk, soul, jungle, hip hop. Custom soundsystem in store." },
  { name: "Eldica Records", handle: "eldica_records", area: "Bradbury St, Dalston", note: "Funk, soul, hip hop, jazz, calypso, African grooves. Second-hand, running since 2001." },
  { name: "Kristina Records", handle: "kristinarecords", area: "Stoke Newington Rd", note: "New and used across most genres, plus coffee, wine and in-store events." },
  { name: "Hidden Sounds", handle: "hiddensounds_london", area: "89 Ridley Rd, first floor, E8", note: "House, techno, ambient, experimental, disco, synth and proper obscurities." },
  { name: "The BBE Store", handle: "the_bbe_store", area: "Helmsley Place, London Fields", note: "Practically neighbours. BBE releases plus second-hand soul, disco, jazz, rap, breaks, reggae." },
  { name: "Tome Records", handle: "tomerecords", area: "234 Graham Rd, Hackney Central", note: "All genres, new and used, vinyl and cassettes. Open seven days." },
  { name: "Atlantis Records", handle: "atlantis_records_hackney", area: "8 Clarence Rd, Lower Clapton", note: "Collectible second-hand. They buy collections too." },
  { name: "Yoyo Records", handle: "yoyorecordslondon", area: "501 Cambridge Heath Rd, E2", note: "Soul, funk, jazz and hip hop, US original pressings a speciality. Split off Cosmos Records in 2020." },
  { name: "Caravan Records", handle: "caravan_worldwide", area: "260 Globe Rd, Bethnal Green", note: "Japanese vintage record and book shop, every record hand-cleaned, plus art mags and zines." },
  { name: "Rough Trade East", handle: "roughtradeeast", area: "Brick Lane", note: "The flagship. Big new-release racks, venue and bar attached." },
  { name: "Next Door Records", handle: "nextdoorrecords_", area: "W12 and N16", flag: "N16 site is the close one", note: "Contemporary, jazz, broken beat, dub, reggae, house, techno, garage. Shop, bar and venue." },
  { name: "Cigarette Records", handle: "cigarette_records", area: "Old Street Records, 350 Old St", flag: "Residency, check IG before you go", note: "Currently set up inside Old Street Records. Strong on afro, reggae and soul rarities." },
];

// The record-shop cycle crawl — an efficient one-way ride through the
// fixed-address shops. Starts at BBE (one minute from the No Dice door),
// sweeps London Fields → Hackney Central → Clapton → Dalston → Stokey,
// rolls back south through Cambridge Heath (Yoyo) and Bethnal Green
// (Caravan) and ends at Rook in Hackney Wick, a 10-minute ride back to
// the bar. Next Door (multiple sites) and Cigarette (residency) are on
// the list but off the route; Rough Trade East is off the mapped route
// too — Google's URL API caps at 9 waypoints and Brick Lane is an
// out-and-back spur, so it gets a note instead (it's the one shop
// everyone can find anyway).
// Hidden per founder direction 7 Aug 2026 — flip to true to restore the
// Plan-a-trip cycle-route block inside the Record Stores dropdown.
const SHOW_CRAWL = false;

const CRAWL_URL = (() => {
  const wp = [
    "Stranger Than Paradise Records, Mare Street Market, London",
    "Tome Records, 234 Graham Road, London",
    "Atlantis Records, 8 Clarence Road, London",
    "Eldica Records, Bradbury Street, London",
    "Kingsland Records, 492 Kingsland Road, London",
    "Hidden Sounds, 89 Ridley Road, London",
    "Kristina Records, Stoke Newington Road, London",
    "Yoyo Records, 501 Cambridge Heath Road, London",
    "Caravan Records, 260 Globe Road, London",
  ];
  const p = new URLSearchParams({
    api: "1",
    origin: "The BBE Store, Helmsley Place, London",
    destination: "Rook Records, Hackney Wick, London",
    travelmode: "bicycling",
    waypoints: wp.join("|"),
  });
  return `https://www.google.com/maps/dir/?${p.toString()}`;
})();

// Approximate ride times between consecutive stops, in minutes. Shown as
// a leg-by-leg strip under the Plan-a-trip button. ~57 min riding total.
const CRAWL_LEGS: { stop: string; mins?: number }[] = [
  { stop: "BBE", mins: 3 },
  { stop: "Stranger Than Paradise", mins: 4 },
  { stop: "Tome", mins: 5 },
  { stop: "Atlantis", mins: 8 },
  { stop: "Eldica", mins: 2 },
  { stop: "Kingsland", mins: 2 },
  { stop: "Hidden Sounds", mins: 4 },
  { stop: "Kristina", mins: 12 },
  { stop: "Yoyo", mins: 4 },
  { stop: "Caravan", mins: 13 },
  { stop: "Rook" },
];

function RecordStores() {
  const [open, setOpen] = useState(false);
  return (
    <div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="group flex w-full flex-wrap items-center gap-4 rounded-2xl border border-cream/12 bg-ink/40 px-5 py-5 text-left transition hover:border-plonkPink/60 sm:px-6"
        >
          <div className="min-w-[200px] flex-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-plonkTeal">
              For the diggers
            </p>
            <p className="mt-0.5 font-display text-xl uppercase tracking-wide text-cream sm:text-2xl">
              Record Stores We Love
            </p>
            <p className="mt-1 text-sm leading-snug text-cream/70">
              {RECORD_STORES.length} local shops we rate.
            </p>
          </div>
          <span className="flex shrink-0 items-center gap-2 rounded-full bg-plonkPink px-6 py-3 text-xs font-bold uppercase tracking-[0.18em] text-white transition group-hover:opacity-90">
            {open ? "Hide" : "Browse"}
            <span className={`inline-block transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>▸</span>
          </span>
        </button>

        {/* Plan-a-trip cycle crawl — HIDDEN per founder direction 7 Aug 2026.
            The route URL + leg times (CRAWL_URL / CRAWL_LEGS above) are kept
            intact; flip SHOW_CRAWL to true to bring the block back. */}
        {SHOW_CRAWL && open && (
          <div className="mt-3 rounded-2xl border border-plonkPink/30 bg-plonkPink/5 px-5 py-4">
            <a
              href={CRAWL_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block rounded-full bg-plonkPink px-5 py-2.5 text-xs font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
            >
              🚲 Plan a trip, cycle route in Google Maps
            </a>
            <p className="mt-3 font-mono text-[11px] leading-relaxed text-cream/60">
              {CRAWL_LEGS.map((l, i) => (
                <span key={l.stop}>
                  <span className="text-cream/85">{l.stop}</span>
                  {l.mins != null && (
                    <span className="text-plonkPink"> →{l.mins}m→ </span>
                  )}
                </span>
              ))}
            </p>
            <p className="mt-2 text-[11px] text-cream/45">
              ~1 hr riding, one way. Starts 1 min from our door, ends in
              Hackney Wick, a 10-minute roll back to the bar for a pint.
              Fancy Rough Trade East too? It&apos;s a 7-minute spur from
              Caravan down to Brick Lane. Times are estimates; check shop
              opening hours before setting off.
            </p>
          </div>
        )}

        {open && (
          <div className="mt-3 overflow-hidden rounded-2xl border border-cream/10">
            {RECORD_STORES.map((s) => (
              <a
                key={s.handle}
                href={`https://www.instagram.com/${s.handle}/`}
                target="_blank"
                rel="noopener noreferrer"
                className="group block border-b border-cream/10 bg-ink/30 px-5 py-4 transition last:border-b-0 hover:bg-ink/60"
              >
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-[15px] font-bold text-cream">{s.name}</span>
                  <span className="font-mono text-[13px] text-plonkPink group-hover:underline">
                    @{s.handle}
                  </span>
                  {s.flag && (
                    <span className="rounded border border-plonkPink/50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-plonkPink">
                      {s.flag}
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[13px] text-cream/60">
                  <span className="text-cream/80">{s.area}</span>, {s.note}
                </div>
              </a>
            ))}
          </div>
        )}
    </div>
  );
}
