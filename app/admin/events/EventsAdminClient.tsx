"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirmDialog } from "@/lib/dialog";
import {
  adminGetPromoters,
  adminAssignPromoter,
  adminUnassignPromoter,
  adminResendPromoter,
  adminReplyPromoterNote,
  adminGetPromoterMenu,
  adminPublishPromoterMenu,
  type AdminEventPromoters,
  type MenuState,
} from "@/lib/db/promoter";
import { createPortal } from "react-dom";
import MediaPicker from "@/components/admin/MediaPicker";
import EventPosterStudio from "@/components/admin/EventPosterStudio";
import PosterDownloads from "@/components/admin/PosterDownloads";
import DatePickerInput from "@/components/admin/DatePickerInput";
import Notice from "@/components/Notice";
import { isDealEvent } from "@/lib/db/calendarEvents";
import { shortPathFor } from "@/lib/eventSlug";
import {
  rebuildPosterFromRecipe,
  recipeIsRebuildable,
} from "@/lib/poster/rebuild";

// Category colour swatches — used by the dropdown and list-row
// left-stripe so the palette in the calendar view is discoverable
// everywhere at once. Keep in sync with chipClass() inside
// CalendarView below.
// 2026-07-02 palette rework: every category gets its own colour so
// the filter dropdown, calendar chip, and list stripe all agree.
// Previously three pool_* categories + dj_night ALL returned
// bg-plonkPink and arcade/golf fell through to a grey fallback —
// visually indistinguishable in the "Filter by category" dropdown.
function adminCategoryDot(cat: string): string {
  if (cat === "dj_night")                return "bg-plonkPink";
  if (cat === "pool_tournament_doubles") return "bg-red-500";
  if (cat === "pool_tournament_singles") return "bg-rose-400";
  if (cat === "pool_special")            return "bg-purple-400";
  if (cat === "ping_pong")               return "bg-sky-400";
  if (cat === "food_event")              return "bg-orange-400";
  if (cat === "drink_special")           return "bg-plonkYellow";
  if (cat === "special_event")           return "bg-sky-500";
  if (cat === "bingo")                    return "bg-fuchsia-400";
  if (cat === "arcade")                  return "bg-cyan-400";
  if (cat === "golf")                    return "bg-emerald-500";
  return "bg-cream/40"; // "other" / unknown
}
function adminEventLeftStripe(ev: { category: string }): string {
  // Coloured by CATEGORY — the one tag (founder 19 Oct 2026). The old
  // subcategory "chips" are retired.
  return adminCategoryDot(ev.category);
}
import {
  loadAllEvents,
  loadAllTicketTypes,
  createEvent,
  createTicketType,
  updateEvent,
  updateEventSeries,
  resetChildToSeries,
  updateTicketType,
  deleteTicketType,
  deleteEvent,
  generateRecurrenceDates,
  nthWeekdayForDate,
  type DbEvent,
  type NewEvent,
  type DbTicketType,
  type EventCategory,
  type RecurrenceType,
} from "@/lib/db/eventsPlatform";
import { loadDjNightsInRange, isDjEvent } from "@/lib/db/djNights";
import { buyTicketsUrl, publishDjTicketsWriteBack } from "@/lib/db/djTickets";
import type { DbCalendarEvent } from "@/lib/db/calendarEvents";

import { Hint } from "@/components/admin/InfoMode";
// DJ nights live in the DJ booking system and auto-feed onto the public
// calendar — they're NOT rows in the events table. For the backend CRM view we
// pull that feed in READ-ONLY so "All events" really shows everything live
// (founder 20 Oct 2026). Mapped to DbEvent shape; the "dj-" id (isDjEvent) marks
// them so they can't be edited/deleted here (the DJ portal owns them).
function djNightToDbEvent(dj: DbCalendarEvent): DbEvent {
  return {
    id: dj.id,
    name: dj.title,
    description: dj.body,
    external_link: dj.link_url,
    poster_url: dj.image_url || null,
    category: "dj_night",
    subcategory: dj.subcategory,
    event_date: dj.event_date,
    start_time: dj.start_time,
    end_time: null,
    recurrence_type: "none",
    recurrence_parent_id: null,
    recurrence_overridden: false,
    recurrence_nth: null,
    recurrence_weekday: null,
    show_on_pool_schedule: false,
    show_on_events_calendar: true,
    show_on_bar_page: false,
    requires_ticket: false,
    bookable: false,
    max_attendees: null,
    registration_open: false,
    paid_entries_count: 0,
    blocks_table_bookings: false,
    created_at: dj.created_at || "",
    updated_at: dj.updated_at || "",
  };
}

// =============================================================
// EventsAdminClient — the "Create Event" workbench
// =============================================================
// Two halves: the list of upcoming/recent events at the top, and
// an inline create form below. The form materialises recurring
// series as N concrete child events on save so the calendar can
// stay "one row per date" and individual instances can be edited
// or cancelled later without touching the parent.
//
// Poster upload runs through the existing MediaPicker. GIFs land
// in Supabase storage just like JPEG/PNG and animate inline because
// we render them with <img> (not next/image's optimiser).
// =============================================================

function describe(err: unknown, fallback: string): string {
  if (err instanceof Error) return err.message;
  return fallback;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatPence(p: number): string {
  if (p % 100 === 0) return `£${p / 100}`;
  return `£${(p / 100).toFixed(2)}`;
}

// Which event posters also render the print-ready black-on-transparent flyer
// (→ flyer_poster_url) so the zine cover + events flyer print clean black ink
// on paper with NO CSS inversion (founder print directive, relayed by the
// print lane 22 Oct 2026). Deals already export it; these "made" tournament /
// special posters are authored dark (black bg, white art) and otherwise flood
// ink printed as-is — the engine's "negative" mode re-renders the same artwork
// as black-on-transparent. flyer_poster_url is a CASCADE field, so saving it on
// a series ROOT flows to every date. DJ posters already print clean so they're
// left out; a poster only gains its flyer once re-saved through the maker.
const PRINT_FLYER_CATEGORIES: EventCategory[] = [
  "pool_tournament_doubles",
  "pool_tournament_singles",
  "pool_special",
  "special_event",
  "food_event",
  "ping_pong",
  // Comedy Bingo is tagged SPECIALS and goes in the same printed zine, but its
  // category was missing here, so saving it never produced a flyer and it came
  // out as a flood-ink block on the coloured paper.
  "bingo",
];
function wantsPrintFlyer(
  category: EventCategory,
  subcategory: string | null,
): boolean {
  return (
    isDealEvent(category, subcategory) ||
    PRINT_FLYER_CATEGORIES.includes(category)
  );
}

// There are exactly FIVE tags and nothing else (founder 26 Oct 2026: "i will
// only accept categories and tags as the same thing… POOL / FOOD / SPECIALS /
// DJ / DEAL", and "CUE IS POOL"). A tag is a GROUP over the internal
// categories: a weekly pool comp, a pool special and ping pong are all just
// POOL. The category still backs behaviour (deal pricing, the pool event page,
// pool-schedule routing) — the founder only ever sees the five words.
const TAG_KEYS = ["POOL", "FOOD", "SPECIALS", "DJ", "DEAL"] as const;
type TagKey = (typeof TAG_KEYS)[number];

// Which tag does a category belong to? Everything pool-shaped is POOL; the
// odds and ends (bingo, arcade, golf, other) sit under SPECIALS.
function tagForCategory(cat: EventCategory): TagKey {
  switch (cat) {
    case "pool_tournament_doubles":
    case "pool_tournament_singles":
    case "pool_special":
    case "ping_pong":
      return "POOL";
    case "food_event":
      return "FOOD";
    case "dj_night":
      return "DJ";
    case "drink_special":
      return "DEAL";
    default:
      return "SPECIALS"; // special_event, bingo, arcade, golf, other
  }
}

// When the founder PICKS a tag, which category to store. If the event is
// already in that tag's group we keep its exact category (so re-saving CUE as
// POOL leaves it a doubles comp, not a special); only a genuine tag CHANGE
// swaps in the group's default category.
const TAG_DEFAULT_CATEGORY: Record<TagKey, EventCategory> = {
  POOL: "pool_special",
  FOOD: "food_event",
  SPECIALS: "special_event",
  DJ: "dj_night",
  DEAL: "drink_special",
};
function categoryForPickedTag(
  tag: TagKey,
  current: EventCategory,
): EventCategory {
  return tagForCategory(current) === tag ? current : TAG_DEFAULT_CATEGORY[tag];
}

// ── Several tags per event (founder, 9 Dec 2026) ───────────────────────────
// An event is ONE thing to LOOK at and can be SEVERAL things to FIND. The MAIN
// tag is the one `category` encodes and it decides how the night looks, so
// "special events still taking the precedence"; the extras only add the night
// to another filter listing.
//
// Why this exists: before today picking SPECIALS on a pool night rewrote the
// category and that was the whole story, so CUE KILLER NIGHT and CUE 9 BALL
// NIGHT dropped off /pool altogether — posters, prices and all — and the
// booking would have failed at the final step. The extras are kept in
// `events.tags`, MAIN first.
function tagsToStore(main: TagKey, extras: readonly TagKey[]): string[] {
  return [main, ...TAG_KEYS.filter((t) => t !== main && extras.includes(t))];
}

// The extras an existing row carries, main tag excluded. An older row with no
// tags at all simply has none.
function extrasOf(
  tags: readonly string[] | null | undefined,
  main: TagKey,
): TagKey[] {
  const have = new Set((tags ?? []).map((t) => String(t).toUpperCase()));
  return TAG_KEYS.filter((t) => t !== main && have.has(t));
}

// Every tag a row is findable under — its category's tag plus whatever extras
// it stores. Used by the admin list filter so it agrees with /events.
function tagsOf(e: DbEvent): TagKey[] {
  const main = tagForCategory(e.category);
  return [main, ...extrasOf(e.tags, main)];
}

// POOL events must always appear on the /pool schedule (founder, 20 Dec 2026).
// Tagging an event POOL — by its category OR as an "also list under" extra — is
// all it should take; the separate `show_on_pool_schedule` flag is forced on at
// save so a pool night can never be left off /pool by accident (what stranded
// CUE SINGLES FINAL on 20 Dec). To hide a pool night, close its registration or
// drop the POOL tag — not this flag.
function poolTagged(category: EventCategory, extras: readonly TagKey[]): boolean {
  return tagForCategory(category) === "POOL" || extras.includes("POOL");
}

// The tag control: one MAIN tag (how it looks) plus "also list under" for the
// rest. Changing the main tag keeps the old one as an extra — that is exactly
// the case that bit us, a doubles comp turned into a special that should still
// sit on the pool schedule.
function TagChoice({
  category,
  onCategory,
  extras,
  onExtras,
  selectCls,
}: {
  category: EventCategory;
  onCategory: (c: EventCategory) => void;
  extras: readonly TagKey[];
  onExtras: (t: TagKey[]) => void;
  selectCls: string;
}) {
  const main = tagForCategory(category);
  return (
    <div className="space-y-2.5">
      <select
        value={main}
        onChange={(e) => {
          const picked = e.target.value as TagKey;
          if (picked === main) return;
          onCategory(categoryForPickedTag(picked, category));
          onExtras(
            TAG_KEYS.filter(
              (t) => t !== picked && (t === main || extras.includes(t)),
            ),
          );
        }}
        className={selectCls}
      >
        {TAG_KEYS.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <div>
        <span className="mb-1.5 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
          Also list under
        </span>
        <div className="flex flex-wrap gap-2">
          {TAG_KEYS.filter((t) => t !== main).map((t) => {
            const on = extras.includes(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() =>
                  onExtras(
                    on
                      ? extras.filter((x) => x !== t)
                      : TAG_KEYS.filter((x) => x === t || extras.includes(x)),
                  )
                }
                className={`rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
                  on
                    ? "border-plonkTeal bg-plonkTeal/20 text-cream"
                    : "border-cream/15 bg-ink/40 text-cream/55 hover:border-cream/30 hover:text-cream/80"
                }`}
              >
                {on ? "✓ " : ""}
                {t}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-[11px] leading-snug text-cream/45">
          <strong className="text-cream/70">{main}</strong> is how the night
          looks — its poster, its colour, its badge. Anything ticked here just
          adds it to that filter as well, so a special that is also POOL keeps
          its place on the pool schedule.
        </p>
      </div>
    </div>
  );
}

const RECURRENCE_OPTIONS: { value: RecurrenceType; label: string }[] = [
  { value: "none", label: "One-off (no repeat)" },
  { value: "weekly", label: "Repeats weekly" },
  { value: "fortnightly", label: "Repeats fortnightly" },
  { value: "monthly_nth_weekday", label: "Repeats monthly (on a set weekday)" },
  { value: "monthly", label: "Repeats monthly (same date each month)" },
];

// Position within the month for the "set weekday" monthly option.
const NTH_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "First" },
  { value: 2, label: "Second" },
  { value: 3, label: "Third" },
  { value: 4, label: "Fourth" },
  { value: -1, label: "Last" },
];
// Weekday values are 0=Sun..6=Sat (JS getUTCDay); listed Mon-first.
const WEEKDAY_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 0, label: "Sunday" },
];

// Draft shape for a ticket type in the create form. Mirrors
// NewTicketType but everything is editable strings so the inputs
// behave naturally; coerced to numbers on save.
type TicketDraft = {
  name: string;
  description: string;
  price: string;       // pounds, e.g. "12.50"
  capacity: string;    // optional, blank = unlimited within event max
};

const blankTicket = (): TicketDraft => ({
  name: "",
  description: "",
  price: "",
  capacity: "",
});

export default function EventsAdminClient() {
  const [events, setEvents] = useState<DbEvent[]>([]);
  // Raw DJ-feed cards (not the DbEvent-mapped copies in `events`), kept so the
  // "Set up ticket sales" flow can read a night's own name / slot / existing
  // shadow id when provisioning a ticketed DJ Special Event.
  const [djCards, setDjCards] = useState<DbCalendarEvent[]>([]);
  const [ticketTypes, setTicketTypes] = useState<DbTicketType[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  // ID of the event currently being edited (modal open if non-null).
  const [editingEventId, setEditingEventId] = useState<string | null>(null);

  // ---- List filters & view mode ----
  // Live search across event name + description.
  const [search, setSearch] = useState("");
  // Sort key — see SORT_OPTIONS below for the dropdown labels.
  type SortKey =
    | "upcoming"
    | "past"
    | "date-desc"
    | "sold-desc"
    | "sold-asc"
    | "revenue-desc"
    | "name-asc"
    | "created-desc";
  const [sortBy, setSortBy] = useState<SortKey>("upcoming");
  // Category filter — multi-select. Empty set = "all categories"
  // (default). Tick one or more to narrow both the list and the
  // calendar grid. Combines naturally with related types — e.g.
  // tick Doubles + Singles + Special to see every pool tournament.
  const [categoryFilter, setCategoryFilter] = useState<Set<TagKey>>(
    () => new Set(),
  );
  // "Edited instances only" filter — narrows to series instances that have
  // been edited on their own (recurrence_overridden). Marked with a ⭐ in
  // the list/calendar so staff can find them for corrections.
  const [editedOnly, setEditedOnly] = useState(false);
  // "Series masters only" filter — the ROOT of each repeating series
  // (recurrence set + not itself an instance). Marked with a 🔁.
  const [rootsOnly, setRootsOnly] = useState(false);
  // List ↔ calendar toggle. Calendar shows a month grid with event
  // chips on each date; click a chip to open the same edit modal.
  const [view, setView] = useState<"list" | "calendar">("list");
  // Which month the calendar view is currently showing. Stored as
  // (year, monthIndex 0-11) so the prev/next chevrons can just
  // increment without juggling Date object construction edge cases.
  const [calMonth, setCalMonth] = useState<{ year: number; month: number }>(
    () => {
      const d = new Date();
      return { year: d.getFullYear(), month: d.getMonth() };
    },
  );

  // ----- Form state -----
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [externalLink, setExternalLink] = useState("");
  const [posterUrl, setPosterUrl] = useState<string>("");
  // Deal/special poster data (written by the poster maker's "Save" for a deal,
  // sent on createEvent). Empty on a plain event.
  const [flyerPosterUrl, setFlyerPosterUrl] = useState<string>("");
  const [posterSubcopy, setPosterSubcopy] = useState<string>("");
  const [posterFooter, setPosterFooter] = useState<string>("");
  const [posterImageUrl, setPosterImageUrl] = useState<string>("");
  // How the poster was built, so reopening restores it instead of a blank maker.
  const [posterRecipe, setPosterRecipe] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [posterQrUrl, setPosterQrUrl] = useState<string>("");
  const [posterDayLabel, setPosterDayLabel] = useState<string>("");
  // The deal's price as its own cell (numeric £). Kept as a string for the
  // input; parsed on save. Empty = no price.
  const [ticketPrice, setTicketPrice] = useState<string>("");
  const [showPicker, setShowPicker] = useState(false);
  const [category, setCategory] = useState<EventCategory>("dj_night");
  // Extra tags beyond the main one — see TagChoice.
  const [extraTags, setExtraTags] = useState<TagKey[]>([]);
  // Subcategory drives the FILTER CHIPS on the public /events calendar
  // (EVENT_TYPES: DJ Night, Match Day, Pool Night, Food Night, Deals,
  // Special Event). Blank = no subcategory tag, event still shows on
  // the calendar but doesn't count toward any chip.
  const [subcategory, setSubcategory] = useState<string>("");
  // Auto-tick "Closes /book/table reservations" when the admin
  // picks a category that almost always needs the dining tables.
  // They can still untick manually for the rare exception.
  useEffect(() => {
    if (category === "food_event") {
      setBlocksTableBookings(true);
    }
  }, [category]);
  const [eventDate, setEventDate] = useState<string>(todayIso());
  const [startTime, setStartTime] = useState<string>("19:00");
  const [endTime, setEndTime] = useState<string>("");
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>("none");
  const [occurrences, setOccurrences] = useState<number>(8);
  // For 'monthly_nth_weekday': the position (1..4, -1=last) + weekday.
  const [recurrenceNth, setRecurrenceNth] = useState<number>(1);
  const [recurrenceWeekday, setRecurrenceWeekday] = useState<number>(2); // Tue
  // Pre-select the pattern from the chosen date whenever the date changes
  // or the founder switches to the set-weekday option — so "first Tuesday"
  // is picked automatically when they enter a first-Tuesday date. They can
  // still override the dropdowns afterwards.
  useEffect(() => {
    if (recurrenceType !== "monthly_nth_weekday") return;
    const { nth, weekday } = nthWeekdayForDate(eventDate);
    setRecurrenceNth(nth);
    setRecurrenceWeekday(weekday);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventDate, recurrenceType]);
  const [showOnPool, setShowOnPool] = useState(false);
  const [showOnCalendar, setShowOnCalendar] = useState(true);
  // Show the title/time/description under the poster on the /events card.
  const [showDescription, setShowDescription] = useState(true);
  const [showOnBar, setShowOnBar] = useState(false);
  // "Blocks /book/table" — closes free dining-table reservations
  // for the event's date. Auto-defaults to true when the category
  // implies it (a food residency needs the dining tables); admin can toggle.
  const [blocksTableBookings, setBlocksTableBookings] = useState(false);
  // "Pause /book/pool" — closes online pool-table bookings for the
  // event's date, across a manual window, because the tables are used
  // for the event (cue queue night = both tables). Shown only for POOL
  // events and auto-ticked when the event becomes POOL (founder, 22 Dec
  // 2026). The window pre-fills from the event hours but is editable so
  // it can cover late starts / early finishes.
  const [blocksPool, setBlocksPool] = useState(false);
  const [poolBlockStart, setPoolBlockStart] = useState<string>("");
  const [poolBlockEnd, setPoolBlockEnd] = useState<string>("");
  // How many of the two pool tables this event takes — 2 closes online
  // booking, 1 leaves the other bookable (founder, 23 Dec 2026).
  const [poolBlockTables, setPoolBlockTables] = useState<number>(2);
  // Auto-tick the pool pause (and pre-fill its window from the event
  // hours) the moment the event becomes POOL-tagged; untick it if the
  // tag is removed. The window is only pre-filled on the transition, so
  // a hand-edited window survives later start/end-time tweaks.
  const createPoolTag = poolTagged(category, extraTags);
  const prevCreatePoolTag = useRef(false);
  useEffect(() => {
    if (createPoolTag && !prevCreatePoolTag.current) {
      setBlocksPool(true);
      setPoolBlockStart((s) => s || startTime || "");
      setPoolBlockEnd((e) => e || endTime || "");
    } else if (!createPoolTag) {
      setBlocksPool(false);
    }
    prevCreatePoolTag.current = createPoolTag;
  }, [createPoolTag, startTime, endTime]);
  const [requiresTicket, setRequiresTicket] = useState(true);
  // Public face: 'popup' (the compact /event?o= share card) or 'page' (the
  // full long-form layout). Deals are always a pop-up.
  const [pageStyle, setPageStyle] = useState<"popup" | "page">("popup");
  const [maxAttendees, setMaxAttendees] = useState<string>("");
  const [tickets, setTickets] = useState<TicketDraft[]>([
    { name: "General entry", description: "", price: "", capacity: "" },
  ]);

  // Price wording suggested to the poster maker — the cheapest ticket price,
  // "£8+" when the tiers differ, "Free entry" at zero. Blank when there's no
  // ticket price to go on, so the poster just doesn't carry a price line.
  const posterPriceHint = (() => {
    if (!requiresTicket) return "";
    const nums = tickets
      .map((t) => parseFloat(t.price))
      .filter((n) => !isNaN(n) && n >= 0);
    if (!nums.length) return "";
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    if (lo === 0 && hi === 0) return "Free entry";
    const money = lo % 1 === 0 ? `£${lo}` : `£${lo.toFixed(2)}`;
    return hi > lo ? `${money}+` : money;
  })();

  function resetForm() {
    setName("");
    setDescription("");
    setExternalLink("");
    setPosterUrl("");
    setFlyerPosterUrl("");
    setPosterSubcopy("");
    setPosterFooter("");
    setPosterImageUrl("");
    setPosterRecipe(null);
    setPosterQrUrl("");
    setPosterDayLabel("");
    setTicketPrice("");
    setCategory("dj_night");
    setExtraTags([]);
    setSubcategory("");
    setEventDate(todayIso());
    setStartTime("19:00");
    setEndTime("");
    setRecurrenceType("none");
    setOccurrences(8);
    setShowOnPool(false);
    setShowOnCalendar(true);
    setShowDescription(true);
    setShowOnBar(false);
    setBlocksTableBookings(false);
    setBlocksPool(false);
    setPoolBlockStart("");
    setPoolBlockEnd("");
    setPoolBlockTables(2);
    prevCreatePoolTag.current = false;
    setRequiresTicket(true);
    setPageStyle("popup");
    setMaxAttendees("");
    setTickets([{ name: "General entry", description: "", price: "", capacity: "" }]);
  }

  async function reload() {
    setLoading(true);
    setErr("");
    try {
      // DJ feed over a wide window (6 months back → 15 ahead) so the backend
      // tracks past + upcoming DJ nights alongside the events table. The feed
      // never throws (returns [] on failure), so it can't break the page.
      const today = new Date();
      const from = new Date(today.getFullYear(), today.getMonth() - 6, 1);
      const to = new Date(today.getFullYear(), today.getMonth() + 15, 1);
      const iso = (d: Date) => d.toISOString().slice(0, 10);
      const [e, t, dj] = await Promise.all([
        loadAllEvents(),
        loadAllTicketTypes(),
        loadDjNightsInRange(iso(from), iso(to)),
      ]);
      setEvents([...e, ...dj.map(djNightToDbEvent)]);
      setDjCards(dj);
      setTicketTypes(t);
    } catch (e) {
      setErr(describe(e, "Failed to load events"));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    reload();
  }, []);

  // Group ticket types by event for the row summary.
  const ticketsByEvent = useMemo(() => {
    const m = new Map<string, DbTicketType[]>();
    for (const tt of ticketTypes) {
      const arr = m.get(tt.event_id) ?? [];
      arr.push(tt);
      m.set(tt.event_id, arr);
    }
    return m;
  }, [ticketTypes]);

  // The team-hub DJ Sessions poster for each night, keyed by its dj_night_key
  // (= the synthetic DJ-feed id dj-<date>-<slot>). The hub is the ONE place a
  // DJ night's poster is edited, so for any shadow event carrying a
  // dj_night_key the editor shows THIS image (read-only) instead of letting
  // someone build a second poster here. image_url is the hub's finished image.
  const djImageByKey = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of djCards) {
      if (c.id && c.image_url) m.set(c.id, c.image_url);
    }
    return m;
  }, [djCards]);

  // Search-filtered + sorted list driving both views. Sort is stable
  // (events with no ticket data tie-break by name) so the order
  // doesn't shuffle on every refresh.
  const visibleEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    // 0) Hide the ticket SHADOW rows of DJ Special Events — the founder manages
    //    each from its DJ night's own row, so it never shows as a second event.
    //    Also hide PAUSED events: a paused night/deal is switched off everywhere
    //    on the public site, so it shouldn't clutter the admin calendar or list
    //    either — it's resumed from its own page (deals from /admin/deals), not
    //    from here (founder, 26 Dec 2026). Deleted events are removed outright,
    //    so they never reach this list.
    const notShadow = events.filter((e) => !e.dj_night_key && !e.paused);
    // 1) Category filter — usually narrows by the most.
    const byCategory =
      categoryFilter.size === 0
        ? notShadow
        : // Matches on ANY tag the night carries, not just its main one, so
          // the admin list finds a POOL-tagged special exactly where /events
          // and /pool now do.
          notShadow.filter((e) => tagsOf(e).some((t) => categoryFilter.has(t)));
    // 2) Then the live search.
    const searched = q
      ? byCategory.filter((e) => {
          const name = e.name.toLowerCase();
          const desc = (e.description ?? "").toLowerCase();
          return name.includes(q) || desc.includes(q);
        })
      : byCategory;
    // 3) Edited-instances-only filter.
    const edited = editedOnly
      ? searched.filter((e) => e.recurrence_overridden)
      : searched;
    // 4) Series-masters-only filter.
    const filtered = rootsOnly
      ? edited.filter(
          (e) => e.recurrence_type !== "none" && !e.recurrence_parent_id,
        )
      : edited;

    function revenueOf(ev: DbEvent): number {
      const tts = ticketsByEvent.get(ev.id) ?? [];
      // Per-ticket: price × paid count. Sum across all tiers.
      return tts.reduce(
        (sum, t) => sum + t.price_pence * (t.paid_count ?? 0),
        0,
      );
    }

    const sorted = [...filtered];
    switch (sortBy) {
      case "upcoming": {
        // Next upcoming event at the very top: everything today-or-later comes
        // first (nearest date first), then past events below (most recent past
        // first) so the list opens on what's coming, not on old nights
        // (founder, 26 Dec 2026). event_date is YYYY-MM-DD, so string compare
        // is date order.
        const today = new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD
        const future = (d: string) => d >= today;
        sorted.sort((a, b) => {
          const af = future(a.event_date);
          const bf = future(b.event_date);
          if (af !== bf) return af ? -1 : 1;
          return af
            ? a.event_date.localeCompare(b.event_date)
            : b.event_date.localeCompare(a.event_date);
        });
        break;
      }
      case "past": {
        // Only the events that have already happened, most recent first — for
        // looking back over past nights (founder, 26 Dec 2026). Future and
        // today's events are left out entirely.
        const today = new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD
        return sorted
          .filter((e) => e.event_date < today)
          .sort((a, b) => b.event_date.localeCompare(a.event_date));
      }
      case "date-desc":
        sorted.sort((a, b) => b.event_date.localeCompare(a.event_date));
        break;
      case "sold-desc":
        sorted.sort(
          (a, b) =>
            (b.paid_entries_count ?? 0) - (a.paid_entries_count ?? 0) ||
            a.event_date.localeCompare(b.event_date),
        );
        break;
      case "sold-asc":
        sorted.sort(
          (a, b) =>
            (a.paid_entries_count ?? 0) - (b.paid_entries_count ?? 0) ||
            a.event_date.localeCompare(b.event_date),
        );
        break;
      case "revenue-desc":
        sorted.sort(
          (a, b) =>
            revenueOf(b) - revenueOf(a) ||
            a.event_date.localeCompare(b.event_date),
        );
        break;
      case "name-asc":
        sorted.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case "created-desc":
        sorted.sort((a, b) => b.created_at.localeCompare(a.created_at));
        break;
    }
    return sorted;
  }, [events, ticketsByEvent, search, sortBy, categoryFilter, editedOnly, rootsOnly]);

  // Count of edited (overridden) instances — drives the filter pill label.
  const editedCount = useMemo(
    () => events.filter((e) => e.recurrence_overridden).length,
    [events],
  );
  // Count of series masters (roots) — drives the roots filter pill label.
  const rootCount = useMemo(
    () =>
      events.filter(
        (e) => e.recurrence_type !== "none" && !e.recurrence_parent_id,
      ).length,
    [events],
  );

  // Preview the dates that will be created when the form is saved.
  // Updates live as the founder changes the recurrence settings so
  // there's no guesswork about how many rows will be written.
  const previewDates = useMemo(() => {
    return generateRecurrenceDates(
      eventDate,
      recurrenceType,
      recurrenceType === "none" ? 1 : Math.max(1, occurrences),
      recurrenceNth,
      recurrenceWeekday,
    );
  }, [eventDate, recurrenceType, occurrences, recurrenceNth, recurrenceWeekday]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setErr("Event name is required.");
      return;
    }
    if (requiresTicket && tickets.length === 0) {
      setErr("Add at least one ticket type — or untick 'Requires ticket'.");
      return;
    }
    if (requiresTicket) {
      for (const t of tickets) {
        if (!t.name.trim()) {
          setErr("Every ticket type needs a name.");
          return;
        }
        if (t.price === "" || isNaN(parseFloat(t.price))) {
          setErr(`Ticket "${t.name}" needs a price.`);
          return;
        }
      }
    }

    setBusy(true);
    setErr("");
    try {
      const dates = previewDates;

      // Create the parent first (when recurring), then materialised
      // child rows. For a one-off the "parent" IS the only row.
      let parentId: string | null = null;
      for (let i = 0; i < dates.length; i++) {
        const d = dates[i];
        const created = await createEvent({
          name: name.trim(),
          description: description.trim() || null,
          external_link: externalLink.trim() || null,
          poster_url: posterUrl || null,
          flyer_poster_url: flyerPosterUrl || null,
          poster_subcopy: posterSubcopy || null,
          poster_footer: posterFooter || null,
          poster_image_url: posterImageUrl || null,
          poster_qr_url: posterQrUrl || null,
          poster_day_label: posterDayLabel || null,
          ticket_price: ticketPrice ? Number(ticketPrice) : null,
          category,
          tags: tagsToStore(tagForCategory(category), extraTags),
          subcategory: subcategory || null,
          event_date: d,
          start_time: startTime || null,
          end_time: endTime || null,
          recurrence_type: i === 0 ? recurrenceType : "none",
          recurrence_parent_id: i === 0 ? null : parentId,
          recurrence_nth:
            i === 0 && recurrenceType === "monthly_nth_weekday"
              ? recurrenceNth
              : null,
          recurrence_weekday:
            i === 0 && recurrenceType === "monthly_nth_weekday"
              ? recurrenceWeekday
              : null,
          show_on_pool_schedule: showOnPool || poolTagged(category, extraTags),
          show_on_events_calendar: showOnCalendar,
          show_description: showDescription,
          show_on_bar_page: showOnBar,
          requires_ticket: requiresTicket,
          page_style: isDealEvent(category, subcategory) ? "popup" : pageStyle,
          bookable: true,
          max_attendees: maxAttendees ? parseInt(maxAttendees, 10) : null,
          registration_open: true,
          blocks_table_bookings: blocksTableBookings,
          blocks_pool_bookings: poolTagged(category, extraTags)
            ? blocksPool
            : false,
          pool_block_start: blocksPool ? poolBlockStart || null : null,
          pool_block_end: blocksPool ? poolBlockEnd || null : null,
          pool_block_tables: blocksPool ? poolBlockTables : null,
        });
        if (i === 0) parentId = created.id;

        // Same ticket types on every instance.
        if (requiresTicket) {
          for (let ti = 0; ti < tickets.length; ti++) {
            const t = tickets[ti];
            await createTicketType(created.id, {
              name: t.name.trim(),
              description: t.description.trim() || null,
              price_pence: Math.round(parseFloat(t.price) * 100),
              capacity: t.capacity ? parseInt(t.capacity, 10) : null,
              available_from: null,
              available_until: null,
              sort_order: ti * 10,
              active: true,
            });
          }
        }
      }

      resetForm();
      setCreating(false);
      await reload();
    } catch (e) {
      setErr(describe(e, "Couldn't save the event"));
    } finally {
      setBusy(false);
    }
  }

  // Clone an event into a brand-new standalone row (same poster, info, price,
  // tags, tickets) then open it so the founder just sets the new date. The copy
  // is NOT part of the original's recurrence series — it stands on its own.
  async function handleDuplicate(event: DbEvent) {
    setBusy(true);
    setErr("");
    try {
      const created = await createEvent({
        name: event.name,
        description: event.description,
        external_link: event.external_link,
        poster_url: event.poster_url,
        flyer_poster_url: event.flyer_poster_url ?? null,
        poster_subcopy: event.poster_subcopy ?? null,
        poster_footer: event.poster_footer ?? null,
        poster_image_url: event.poster_image_url ?? null,
        poster_qr_url: event.poster_qr_url ?? null,
        poster_day_label: event.poster_day_label ?? null,
        poster_recipe: event.poster_recipe ?? null,
        ticket_price: event.ticket_price ?? null,
        category: event.category,
        tags: tagsOf(event),
        subcategory: event.subcategory,
        event_date: event.event_date,
        start_time: event.start_time,
        end_time: event.end_time,
        recurrence_type: "none",
        recurrence_parent_id: null,
        recurrence_nth: null,
        recurrence_weekday: null,
        show_on_pool_schedule:
          event.show_on_pool_schedule || tagsOf(event).includes("POOL"),
        show_on_events_calendar: event.show_on_events_calendar,
        show_description: event.show_description ?? true,
        show_on_bar_page: event.show_on_bar_page,
        requires_ticket: event.requires_ticket,
        page_style: event.page_style ?? "popup",
        bookable: event.bookable,
        max_attendees: event.max_attendees,
        registration_open: true,
        blocks_table_bookings: event.blocks_table_bookings,
        blocks_pool_bookings: event.blocks_pool_bookings ?? null,
        pool_block_start: event.pool_block_start ?? null,
        pool_block_end: event.pool_block_end ?? null,
      });
      // Copy any ticket types onto the new event.
      const srcTickets = ticketsByEvent.get(event.id) ?? [];
      for (let i = 0; i < srcTickets.length; i++) {
        const t = srcTickets[i];
        await createTicketType(created.id, {
          name: t.name,
          description: t.description,
          price_pence: t.price_pence,
          capacity: t.capacity,
          available_from: null,
          available_until: null,
          sort_order: t.sort_order ?? i * 10,
          active: t.active,
        });
      }
      await reload();
      // Open the copy straight away so the date can be changed.
      setEditingEventId(created.id);
    } catch (e) {
      setErr(describe(e, "Couldn't duplicate the event"));
    } finally {
      setBusy(false);
    }
  }

  // ── DJ Special Events ──────────────────────────────────────────────────────
  // Map a DJ night (read-only feed row) to its ticket SHADOW events row, if one
  // has been set up. Prefer the key carried on the card (events.dj_night_key,
  // once the migration has run); fall back to a date+time match so a shadow
  // created before the migration is still recognised (no double set-up).
  function findDjShadowId(dj: DbCalendarEvent): string | null {
    if (dj.ticket_event_id) return dj.ticket_event_id;
    const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");
    const hit = events.find(
      (e) =>
        !isDjEvent(e) &&
        e.category === "dj_night" &&
        e.requires_ticket &&
        e.event_date === dj.event_date &&
        hhmm(e.start_time) === hhmm(dj.start_time),
    );
    return hit ? hit.id : null;
  }

  // Turn a DJ night into a ticketed "DJ Special Event" — create the SHADOW
  // events row (keyed to the night), seeded from the night's own name / date /
  // poster, with ONE starter ticket tier and sales held CLOSED. Then open the
  // normal event editor so the founder sets the real price, picks a promoter and
  // ticks "Registration open" — the same ticket + promoter flow every special
  // event uses. If a shadow already exists, just open it. No second calendar
  // listing is ever created: the DJ card keeps drawing on /events (now with a
  // Buy-Tickets CTA) and the shadow is suppressed there and in this list.
  async function handleSetUpDjTickets(dj: DbCalendarEvent) {
    const existing = findDjShadowId(dj);
    if (existing) {
      setEditingEventId(existing);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const created = await createEvent({
        name: (dj.dj_night_name && dj.dj_night_name.trim()) || dj.title,
        description: dj.body,
        external_link: null,
        poster_url: dj.image_url || null,
        category: "dj_night",
        subcategory: "DJ Night",
        event_date: dj.event_date,
        start_time: dj.start_time,
        end_time: null,
        recurrence_type: "none",
        recurrence_parent_id: null,
        recurrence_nth: null,
        recurrence_weekday: null,
        show_on_pool_schedule: false,
        // Needed so anon can read the /event?o=<id> checkout page (events RLS
        // requires a visible flag) — the calendar still shows it ONCE because
        // the DJ card suppresses this shadow by its key.
        show_on_events_calendar: true,
        show_description: false,
        show_on_bar_page: false,
        requires_ticket: true,
        page_style: "page",
        bookable: true,
        max_attendees: null,
        // Held closed until the founder sets a price + (optionally) a promoter
        // and ticks "Registration open" — stops £0 tickets selling by accident.
        registration_open: false,
        blocks_table_bookings: false,
        dj_night_key: dj.id,
      });
      await createTicketType(created.id, {
        name: "Early Bird Deal",
        description: null,
        price_pence: 0,
        capacity: null,
        available_from: null,
        available_until: null,
        sort_order: 0,
        active: true,
      });
      await reload();
      setEditingEventId(created.id);
    } catch (e) {
      setErr(describe(e, "Couldn't set up ticket sales for this DJ night"));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(event: DbEvent) {
    if (
      !(await confirmDialog(
        `Delete "${event.name}" on ${formatDate(event.event_date)}? This removes its tickets too and can't be undone.`,
      ))
    )
      return;
    setBusy(true);
    try {
      await deleteEvent(event.id);
      await reload();
    } catch (e) {
      setErr(describe(e, "Couldn't delete"));
    } finally {
      setBusy(false);
    }
  }

  // ----- Render -----
  return (
    <div className="space-y-6">
      {err && <Notice variant="error">{err}</Notice>}

      <div className="flex items-center justify-between">
        <h2 className="font-display text-xl uppercase tracking-wider text-cream">
          {creating ? "Create new event" : "All events"}
        </h2>
        <div className="flex items-center gap-2">
          {/* Monthly EVENTS LIST — the A4-portrait print sheet of the month's
              one-off specials + named DJ parties. It lives on the team hub
              (team.nodice.bar), which loads its own data, so this is just a
              link out — must be the full absolute URL, a relative one would
              404 on the customer site. (Relayed from the events-zine/dj lane,
              Dec 2026.) */}
          <button
            type="button"
            onClick={() =>
              window.open("https://team.nodice.bar/events-list", "_blank")
            }
            title="Open the month's printable events list (team hub)"
            className="rounded-full border border-cream/20 px-5 py-2.5 text-xs font-bold uppercase tracking-wider text-cream/85 transition hover:bg-cream/5"
          >
            📋 Events list
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className={`rounded-full px-5 py-2.5 text-xs font-bold uppercase tracking-wider transition ${
              creating
                ? "border border-cream/20 text-cream/85 hover:bg-cream/5"
                : "bg-plonkTeal text-ink hover:brightness-110"
            }`}
          >
            {creating ? "Cancel" : "+ Create event"}
          </button>
        </div>
      </div>

      {creating && (
        <form
          onSubmit={handleSave}
          className="space-y-6 rounded-2xl border border-plonkTeal/30 bg-ink/40 p-6"
        >
          {/* Identity */}
          <Section title="Identity">
            <Field label="Event name">
              <input
                type="text"
                required
                placeholder="e.g. Funk Friday with DJ Tomato"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputCls}
              />
            </Field>

            <Field label="Description">
              <textarea
                rows={3}
                value={description}
                placeholder="Optional. What's the vibe? Who's playing? Any rules?"
                onChange={(e) => setDescription(e.target.value)}
                className={inputCls}
              />
            </Field>

            <Field label="External link (optional)">
              <input
                type="url"
                placeholder="https://… Resident Advisor, Eventbrite, anything"
                value={externalLink}
                onChange={(e) => setExternalLink(e.target.value)}
                className={inputCls}
              />
              <Hint>
                <p className="mt-1.5 text-xs leading-snug text-cream">
                  Leave this BLANK to sell tickets or take sign-ups on our own
                  event page. Only fill it in if tickets are sold somewhere else
                  (Eventbrite, RA, the organiser&apos;s site), because the
                  &ldquo;Get tickets&rdquo; button will send people there instead.
                  To credit a host, put their Instagram in the description.
                </p>
              </Hint>
            </Field>

            <Field label="Poster / artwork (image or GIF)">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <div className="h-40 w-32 shrink-0 overflow-hidden rounded-md border border-cream/15 bg-ink/40">
                  {posterUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={posterUrl}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[10px] uppercase tracking-widest text-cream/40">
                      no artwork
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setShowPicker(true)}
                    className="rounded-full bg-plonkTeal px-4 py-2 text-xs font-bold uppercase tracking-wider text-ink hover:brightness-110"
                  >
                    {posterUrl ? "Change artwork" : "Pick / upload artwork"}
                  </button>
                  {posterUrl && (
                    <button
                      type="button"
                      onClick={() => setPosterUrl("")}
                      className="rounded-full border border-cream/15 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-cream/75 hover:bg-cream/5"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </Field>

            {/* Poster maker — build the artwork from the fields above instead
                of uploading one. Same engine as the DJ night posters. On a new
                event there's no row to write to yet, so it fills the artwork
                field and goes live when the event is created. */}
            <EventPosterStudio
              name={name}
              date={eventDate}
              start={startTime}
              end={endTime}
              description={description}
              defaultPrice={
                isDealEvent(category, subcategory) && ticketPrice
                  ? `£${ticketPrice}`
                  : posterPriceHint
              }
              currentPosterUrl={posterUrl || null}
              isDeal={isDealEvent(category, subcategory)}
              exportFlyer={wantsPrintFlyer(category, subcategory)}
              defaultFooter={posterFooter || undefined}
              defaultSubcopy={posterSubcopy || undefined}
              defaultQrUrl={posterQrUrl || undefined}
              bookingUrl={externalLink || undefined}
              defaultImageUrl={posterImageUrl || undefined}
              defaultRecipe={posterRecipe}
              defaultDayLabel={posterDayLabel || undefined}
              saveLabel="Use as this event's artwork"
              saveHint="Sets the artwork above. It goes live when you create the event."
              onSave={(r) => {
                setPosterUrl(r.poster_url);
                if (r.flyer_poster_url !== undefined)
                  setFlyerPosterUrl(r.flyer_poster_url ?? "");
                if (r.poster_subcopy !== undefined)
                  setPosterSubcopy(r.poster_subcopy ?? "");
                if (r.poster_footer !== undefined)
                  setPosterFooter(r.poster_footer ?? "");
                if (r.poster_image_url !== undefined)
                  setPosterImageUrl(r.poster_image_url ?? "");
                if (r.poster_qr_url !== undefined)
                  setPosterQrUrl(r.poster_qr_url ?? "");
                if (r.poster_day_label !== undefined)
                  setPosterDayLabel(r.poster_day_label ?? "");
                if (r.ticket_price !== undefined)
                  setTicketPrice(r.ticket_price != null ? String(r.ticket_price) : "");
                if (r.poster_recipe !== undefined)
                  setPosterRecipe(
                    (r.poster_recipe as Record<string, unknown> | null) ?? null,
                  );
              }}
            />

            {/* Downloads live OUTSIDE the poster maker (founder rule, 26 Oct):
                they work on the poster that's already on the event, so there's
                nothing to rebuild first. */}
            <div className="rounded-xl border border-cream/10 bg-ink/30 p-4">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
                Download this poster
              </p>
              <PosterDownloads
                name={name}
                date={eventDate}
                start={startTime}
                end={endTime}
                posterUrl={posterUrl || null}
                flyerPosterUrl={flyerPosterUrl || null}
                recipe={posterRecipe}
                isDeal={isDealEvent(category, subcategory)}
                sourcePhotoUrl={posterImageUrl || null}
                subcopy={posterSubcopy || null}
                footer={posterFooter || null}
                qrUrl={posterQrUrl || null}
              />
            </div>
          </Section>

          {/* Category + visibility */}
          <Section title="Tag + where to show it">
            <Field label="Tag">
              <TagChoice
                category={category}
                onCategory={setCategory}
                extras={extraTags}
                onExtras={setExtraTags}
                selectCls={inputCls}
              />
            </Field>
            <Field label="Visibility">
              <div className="space-y-2">
                <Checkbox
                  checked={showOnPool}
                  onChange={setShowOnPool}
                  label="Show on /pool tournament schedule"
                />
                <Checkbox
                  checked={showOnCalendar}
                  onChange={setShowOnCalendar}
                  label="Show on /events calendar"
                />
                <Checkbox
                  checked={showDescription}
                  onChange={setShowDescription}
                  label="Show title + description on the calendar card"
                />
                <Checkbox
                  checked={showOnBar}
                  onChange={setShowOnBar}
                  label="Show on /bar page"
                />
                <Checkbox
                  checked={blocksTableBookings}
                  onChange={setBlocksTableBookings}
                  label="Closes /book/table reservations for this date"
                />
                {createPoolTag && (
                  <Checkbox
                    checked={blocksPool}
                    onChange={setBlocksPool}
                    label="Pause online pool-table bookings during this event"
                  />
                )}
              </div>
              {blocksTableBookings && (
                <Hint>
                  <p className="mt-2 text-xs text-cream/55">
                    Customers booking a free table for that day will be
                    shown a message and redirected to the right booking
                    page instead.
                  </p>
                </Hint>
              )}
              {createPoolTag && blocksPool && (
                <div className="mt-3 rounded-lg border border-gold/25 bg-gold/5 p-3">
                  <p className="mb-3 text-xs text-cream/60">
                    Online pool-table bookings (/book/pool) are blocked for
                    this date between these times.{" "}
                    {poolBlockTables === 1
                      ? "One table is reserved for the event; the other stays bookable online."
                      : "Both tables are reserved for the event."}{" "}
                    Widen or trim the times for a late start or an early
                    finish; they default to the event hours.
                  </p>
                  <div className="mb-3">
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-cream/50">
                      Tables this event uses
                    </p>
                    <div className="flex gap-2">
                      {[
                        { n: 1, label: "1 table", sub: "other stays bookable" },
                        { n: 2, label: "Both tables", sub: "pool fully closed" },
                      ].map((opt) => (
                        <button
                          key={opt.n}
                          type="button"
                          onClick={() => setPoolBlockTables(opt.n)}
                          className={`flex-1 rounded-lg border px-3 py-2 text-left transition ${
                            poolBlockTables === opt.n
                              ? "border-gold bg-gold/15 text-cream"
                              : "border-cream/15 bg-black/20 text-cream/60 hover:border-cream/30"
                          }`}
                        >
                          <span className="block text-xs font-bold">
                            {opt.label}
                          </span>
                          <span className="block text-[10px] text-cream/50">
                            {opt.sub}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Pause pool from">
                      <input
                        type="time"
                        value={poolBlockStart}
                        onChange={(e) => setPoolBlockStart(e.target.value)}
                        className={inputCls}
                      />
                    </Field>
                    <Field label="Pause pool until">
                      <input
                        type="time"
                        value={poolBlockEnd}
                        onChange={(e) => setPoolBlockEnd(e.target.value)}
                        className={inputCls}
                      />
                    </Field>
                  </div>
                </div>
              )}
            </Field>
          </Section>

          {/* Schedule + recurrence */}
          <Section title="Date + recurrence">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="First date">
                <DatePickerInput
                  value={eventDate}
                  onChange={setEventDate}
                  placeholder="Pick a date"
                />
              </Field>
              <Field label="Start time">
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="End time (optional)">
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className={inputCls}
                />
              </Field>
            </div>

            <Field label="Recurrence">
              <select
                value={recurrenceType}
                onChange={(e) =>
                  setRecurrenceType(e.target.value as RecurrenceType)
                }
                className={inputCls}
              >
                {RECURRENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>

            {recurrenceType === "monthly_nth_weekday" && (
              <Field label="Which weekday?">
                <div className="flex gap-2">
                  <select
                    value={recurrenceNth}
                    onChange={(e) => setRecurrenceNth(parseInt(e.target.value, 10))}
                    className={inputCls}
                  >
                    {NTH_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={recurrenceWeekday}
                    onChange={(e) =>
                      setRecurrenceWeekday(parseInt(e.target.value, 10))
                    }
                    className={inputCls}
                  >
                    {WEEKDAY_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="mt-2 text-xs text-cream/55">
                  e.g.{" "}
                  <strong>
                    {NTH_OPTIONS.find((n) => n.value === recurrenceNth)?.label}{" "}
                    {WEEKDAY_OPTIONS.find((w) => w.value === recurrenceWeekday)?.label}
                  </strong>{" "}
                  of each month.
                </p>
              </Field>
            )}

            {recurrenceType !== "none" && (
              <Field label="How many occurrences?">
                <input
                  type="number"
                  min={1}
                  max={52}
                  value={occurrences}
                  onChange={(e) =>
                    setOccurrences(Math.max(1, parseInt(e.target.value, 10) || 1))
                  }
                  className={inputCls}
                />
                <p className="mt-2 text-xs text-cream/55">
                  Creates {previewDates.length} dates — first on{" "}
                  <strong>{formatDate(previewDates[0])}</strong>, last on{" "}
                  <strong>
                    {formatDate(previewDates[previewDates.length - 1])}
                  </strong>
                  .
                </p>
              </Field>
            )}
          </Section>

          {/* Public page style */}
          <Section title="How it shows online">
            <PageStyleSelector
              value={pageStyle}
              onChange={setPageStyle}
              isDeal={isDealEvent(category, subcategory)}
              eventName={name}
            />
          </Section>

          {/* Tickets */}
          <Section title="Tickets">
            <Checkbox
              checked={requiresTicket}
              onChange={setRequiresTicket}
              label="This event requires a ticket / paid sign-up"
            />

            {requiresTicket && (
              <>
                <Field label="Max attendees per event (optional)">
                  <input
                    type="number"
                    min={1}
                    placeholder="Leave blank for no cap"
                    value={maxAttendees}
                    onChange={(e) => setMaxAttendees(e.target.value)}
                    className={inputCls}
                  />
                </Field>

                <div className="space-y-3">
                  {tickets.map((t, i) => (
                    <div
                      key={i}
                      className="rounded-xl border border-cream/10 bg-ink/40 p-4"
                    >
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className={labelCls}>Ticket name</label>
                          <input
                            type="text"
                            placeholder="e.g. Early bird"
                            value={t.name}
                            onChange={(e) => {
                              const next = [...tickets];
                              next[i] = { ...t, name: e.target.value };
                              setTickets(next);
                            }}
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>Price (£)</label>
                          <input
                            type="number"
                            step="0.01"
                            min={0}
                            placeholder="0.00"
                            value={t.price}
                            onChange={(e) => {
                              const next = [...tickets];
                              next[i] = { ...t, price: e.target.value };
                              setTickets(next);
                            }}
                            className={inputCls}
                          />
                        </div>
                      </div>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className={labelCls}>
                            Capacity for this tier (optional)
                          </label>
                          <input
                            type="number"
                            min={1}
                            placeholder="Blank = unlimited within event max"
                            value={t.capacity}
                            onChange={(e) => {
                              const next = [...tickets];
                              next[i] = { ...t, capacity: e.target.value };
                              setTickets(next);
                            }}
                            className={inputCls}
                          />
                        </div>
                        <div>
                          <label className={labelCls}>
                            Description (optional)
                          </label>
                          <input
                            type="text"
                            placeholder="e.g. First 20 only"
                            value={t.description}
                            onChange={(e) => {
                              const next = [...tickets];
                              next[i] = { ...t, description: e.target.value };
                              setTickets(next);
                            }}
                            className={inputCls}
                          />
                        </div>
                      </div>
                      {tickets.length > 1 && (
                        <div className="mt-3 flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setTickets(tickets.filter((_, j) => j !== i))
                            }
                            className="text-[11px] font-bold uppercase tracking-wider text-red-400/80 hover:underline"
                          >
                            Remove tier
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setTickets([...tickets, blankTicket()])}
                    className="w-full rounded-xl border border-dashed border-plonkTeal/40 px-4 py-3 text-xs font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/10"
                  >
                    + Add another ticket tier
                  </button>
                </div>
              </>
            )}
          </Section>

          <div className="flex flex-wrap justify-between gap-3 border-t border-cream/10 pt-5">
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                resetForm();
              }}
              className="rounded-full border border-cream/15 px-5 py-2 text-xs font-bold uppercase tracking-wider text-cream/85 hover:bg-cream/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-full bg-plonkTeal px-6 py-2.5 text-xs font-bold uppercase tracking-wider text-ink hover:brightness-110 disabled:opacity-50"
            >
              {busy
                ? "Saving…"
                : recurrenceType === "none"
                  ? "Save event"
                  : `Save event + ${previewDates.length - 1} repeats`}
            </button>
          </div>
        </form>
      )}

      {/* Existing events */}
      {!creating && (
        <div>
          {loading ? (
            <p className="text-sm text-cream/60">Loading…</p>
          ) : events.length === 0 ? (
            <p className="rounded-xl border border-cream/10 bg-ink/40 px-6 py-12 text-center text-sm text-cream/60">
              No events yet. Hit "+ Create event" to get started.
            </p>
          ) : (
            <>
              {/* Toolbar: search · sort · list/calendar toggle */}
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[200px]">
                  <input
                    type="search"
                    value={search}
                    onChange={(ev) => setSearch(ev.target.value)}
                    placeholder="Search events by name or description…"
                    className="w-full rounded-full border border-cream/15 bg-ink/40 py-2.5 pl-10 pr-4 text-sm text-cream placeholder:text-cream/35 focus:border-plonkTeal focus:outline-none"
                  />
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    aria-hidden
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-cream/40"
                  >
                    <circle cx="11" cy="11" r="7" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                </div>
                <CategoryDropdown
                  value={categoryFilter}
                  onChange={setCategoryFilter}
                />
                <SortDropdown value={sortBy} onChange={setSortBy} />
                <ViewToggle value={view} onChange={setView} />
                {editedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setEditedOnly((v) => !v)}
                    title="Show only series dates you've edited on their own (⭐)"
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition ${
                      editedOnly
                        ? "border-plonkYellow bg-plonkYellow/15 text-plonkYellow"
                        : "border-cream/15 bg-ink/40 text-cream/60 hover:border-cream/40"
                    }`}
                  >
                    ⭐ Edited only ({editedCount})
                  </button>
                )}
                {rootCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setRootsOnly((v) => !v)}
                    title="Show only the master event of each repeating series (🔁)"
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition ${
                      rootsOnly
                        ? "border-plonkTeal bg-plonkTeal/15 text-plonkTeal"
                        : "border-cream/15 bg-ink/40 text-cream/60 hover:border-cream/40"
                    }`}
                  >
                    🔁 Series masters ({rootCount})
                  </button>
                )}
              </div>

              {/* List counter — useful when filtered. */}
              {(search || sortBy !== "upcoming" || categoryFilter.size > 0 || editedOnly || rootsOnly) && (
                <p className="mb-3 text-[11px] uppercase tracking-widest text-cream/45">
                  Showing {visibleEvents.length} of {events.length} events
                </p>
              )}

              {view === "calendar" ? (
                <CalendarView
                  events={visibleEvents}
                  month={calMonth}
                  onMonthChange={setCalMonth}
                  onEventClick={(id) => {
                    // DJ nights are read-only (owned by the DJ booking system).
                    if (!isDjEvent({ id })) setEditingEventId(id);
                  }}
                />
              ) : visibleEvents.length === 0 ? (
                <p className="rounded-xl border border-cream/10 bg-ink/40 px-6 py-10 text-center text-sm text-cream/55">
                  {rootsOnly
                    ? "No series masters match the current filters."
                    : editedOnly
                    ? "No edited instances match the current filters."
                    : `No events match "${search}". Try a different search.`}
                </p>
              ) : (
                <ul className="space-y-2">
                  {visibleEvents.map((e) => {
                const ticketsForEv = ticketsByEvent.get(e.id) ?? [];
                return (
                  <li
                    key={e.id}
                    className="relative flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl border border-cream/10 bg-ink/40 px-4 py-3 pl-5"
                  >
                    {/* Colour stripe down the left edge so list mode
                        gets the same at-a-glance category coding as
                        the calendar grid. */}
                    <span
                      aria-hidden
                      className={`absolute inset-y-0 left-0 w-1.5 ${adminEventLeftStripe(
                        e,
                      )}`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-cream">
                        {e.recurrence_type !== "none" &&
                          !e.recurrence_parent_id && (
                            <span
                              title="Series master — editing this updates the whole repeating series"
                              className="mr-1 text-plonkTeal"
                            >
                              🔁
                            </span>
                          )}
                        {e.recurrence_overridden && (
                          <span
                            title="Edited on its own — no longer follows the series master"
                            className="mr-1 text-plonkYellow"
                          >
                            ⭐
                          </span>
                        )}
                        {e.name}
                      </div>
                      <div className="text-xs text-cream/55">
                        {formatDate(e.event_date)}
                        {e.start_time ? ` · ${e.start_time.slice(0, 5)}` : ""} ·{" "}
                        {tagsOf(e).join(" + ")}
                        {ticketsForEv.length > 0 && (
                          <>
                            {" · "}
                            {ticketsForEv
                              .map(
                                (t) => `${t.name} ${formatPence(t.price_pence)}`,
                              )
                              .join(", ")}
                          </>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {e.show_on_pool_schedule && (
                        <Badge label="Pool" />
                      )}
                      {e.show_on_events_calendar && (
                        <Badge label="Calendar" />
                      )}
                      {e.show_on_bar_page && <Badge label="Bar" />}
                      {isDjEvent(e) ? (
                        // DJ nights come from the DJ booking system (read-only
                        // identity), but a night can be turned into a ticketed
                        // "DJ Special Event" here — sold + promoted via the same
                        // flow as every other special event, shown ONCE on
                        // /events with a Buy-Tickets button.
                        (() => {
                          const dj = djCards.find((c) => c.id === e.id);
                          const shadowId = dj ? findDjShadowId(dj) : null;
                          return (
                            <>
                              <span
                                title="Managed in the DJ booking system — identity (date, DJ, artwork) isn't editable here"
                                className="rounded-full border border-cream/20 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/50"
                              >
                                DJ system
                              </span>
                              {dj &&
                                (shadowId ? (
                                  <button
                                    type="button"
                                    onClick={() => setEditingEventId(shadowId)}
                                    disabled={busy}
                                    title="Edit the Early Bird Deal — price, promoter, open/close sales"
                                    className="rounded-full border border-plonkTeal/50 bg-plonkTeal/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/20"
                                  >
                                    🍹 Early Bird Deal ✓ · Edit
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => handleSetUpDjTickets(dj)}
                                    disabled={busy}
                                    title="Sell a pre-bought Early Bird Deal for this DJ night, with a promoter. Entry is always free."
                                    className="rounded-full border border-plonkPink/50 bg-plonkPink/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkPink hover:bg-plonkPink/20"
                                  >
                                    🍹 Set up Early Bird Deal
                                  </button>
                                ))}
                            </>
                          );
                        })()
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleDuplicate(e)}
                            disabled={busy}
                            title="Make a copy of this event to give a new date"
                            className="rounded-full border border-cream/25 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/70 hover:bg-cream/10"
                          >
                            Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingEventId(e.id)}
                            disabled={busy}
                            className="rounded-full border border-plonkTeal/40 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/10"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(e)}
                            disabled={busy}
                            className="text-[11px] font-bold uppercase tracking-wider text-red-400/80 hover:underline"
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
              )}
            </>
          )}
        </div>
      )}

      {/* Poster picker */}
      {showPicker && (
        <MediaPicker
          onClose={() => setShowPicker(false)}
          onPick={(picked) => {
            const url = typeof picked === "string" ? picked : picked.src;
            setPosterUrl(url);
            setShowPicker(false);
          }}
        />
      )}

      {/* Edit existing event + its ticket types */}
      {editingEventId && (
        <EditEventModal
          event={events.find((e) => e.id === editingEventId)!}
          tickets={ticketsByEvent.get(editingEventId) ?? []}
          hubPosterByKey={djImageByKey}
          onClose={() => setEditingEventId(null)}
          onSaved={async () => {
            setEditingEventId(null);
            // reload() re-pulls the events table + ticket types AND re-merges
            // the DJ feed, so the read-only DJ rows aren't dropped after a save.
            await reload();
          }}
          // Re-pull the lists WITHOUT closing the modal — used after the
          // poster maker writes artwork straight onto the event, so the row
          // behind updates while the founder stays put to download the
          // Instagram files.
          onRefresh={async () => {
            await reload();
          }}
        />
      )}
    </div>
  );
}

// =============================================================
// EditEventModal — edit core fields + ticket types on a row
// =============================================================
// Keeps the modal lightweight: name / date / kickoff / description /
// "show on" toggles for the event itself, plus an editable list of
// ticket types (name, price, capacity). Save dispatches one
// updateEvent call + per-ticket updateTicketType/createTicketType/
// deleteTicketType so the founder can fix prices, rename tiers, or
// add/remove a tier without us pushing code.
function EditEventModal({
  event,
  tickets,
  hubPosterByKey,
  onClose,
  onSaved,
  onRefresh,
}: {
  event: DbEvent;
  tickets: DbTicketType[];
  /** Hub DJ Sessions poster per dj_night_key — set for DJ shadow rows. */
  hubPosterByKey?: Map<string, string>;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** Reload the lists behind the modal without closing it. */
  onRefresh?: () => void | Promise<void>;
}) {
  // A DJ night's poster lives in the team-hub DJ Sessions builder (the ONE
  // place it's edited). For any event carrying a dj_night_key, this site is a
  // LOCKED MIRROR: it displays the night's finished hub poster and hides its
  // own poster editor, so nobody makes a competing second poster here.
  const posterLocked = Boolean(event.dj_night_key);
  const hubPosterUrl = event.dj_night_key
    ? hubPosterByKey?.get(event.dj_night_key) || event.poster_url || ""
    : "";
  // ---- Event fields ----
  const [name, setName] = useState(event.name);
  const [description, setDescription] = useState(event.description ?? "");
  const [externalLink, setExternalLink] = useState(event.external_link ?? "");
  const [eventDate, setEventDate] = useState(event.event_date);
  const [startTime, setStartTime] = useState(
    event.start_time ? event.start_time.slice(0, 5) : "",
  );
  const [endTime, setEndTime] = useState(
    event.end_time ? event.end_time.slice(0, 5) : "",
  );
  const [showOnCalendar, setShowOnCalendar] = useState(
    event.show_on_events_calendar,
  );
  const [showDescription, setShowDescription] = useState(
    event.show_description ?? true,
  );
  const [showOnPool, setShowOnPool] = useState(event.show_on_pool_schedule);
  const [showOnBar, setShowOnBar] = useState(event.show_on_bar_page);
  const [registrationOpen, setRegistrationOpen] = useState(
    event.registration_open,
  );
  const [blocksTableBookings, setBlocksTableBookings] = useState(
    event.blocks_table_bookings ?? false,
  );
  // Pool pause: default ON for a POOL event that's never had the flag
  // set (null) — the feature is new, so a pool night should pause pool
  // bookings unless the founder deliberately turns it off. A stored
  // true/false is respected. Window pre-fills from the saved block or
  // the event hours.
  const [blocksPool, setBlocksPool] = useState<boolean>(
    event.blocks_pool_bookings ??
      poolTagged(event.category, extrasOf(event.tags, tagForCategory(event.category))),
  );
  const [poolBlockStart, setPoolBlockStart] = useState<string>(
    (event.pool_block_start ?? event.start_time ?? "").slice(0, 5),
  );
  const [poolBlockEnd, setPoolBlockEnd] = useState<string>(
    (event.pool_block_end ?? event.end_time ?? "").slice(0, 5),
  );
  // How many of the two pool tables this event takes — 2 (or unset) closes
  // online booking, 1 leaves the other table bookable (founder, 23 Dec 2026).
  const [poolBlockTables, setPoolBlockTables] = useState<number>(
    event.pool_block_tables ?? 2,
  );
  // Poster artwork — same MediaPicker as the create form. Editing an
  // existing event previously had no way to attach or change the
  // poster; founder rule 2026-07-02 requires it.
  const [posterUrl, setPosterUrl] = useState<string>(event.poster_url ?? "");
  // Deal/special poster data, seeded from the event so the maker opens prefilled.
  const [flyerPosterUrl, setFlyerPosterUrl] = useState<string>(
    event.flyer_poster_url ?? "",
  );
  const [posterSubcopy, setPosterSubcopy] = useState<string>(
    event.poster_subcopy ?? "",
  );
  const [posterFooter, setPosterFooter] = useState<string>(
    event.poster_footer ?? "",
  );
  const [posterImageUrl, setPosterImageUrl] = useState<string>(
    event.poster_image_url ?? "",
  );
  // How the poster was built, so reopening restores it instead of a blank maker.
  const [posterRecipe, setPosterRecipe] = useState<Record<
    string,
    unknown
  > | null>((event.poster_recipe as Record<string, unknown> | null) ?? null);

  const [posterQrUrl, setPosterQrUrl] = useState<string>(
    event.poster_qr_url ?? "",
  );

  // Public face: pop-up (default) or full page. Deals are always a pop-up.
  const [pageStyle, setPageStyle] = useState<"popup" | "page">(
    event.page_style === "page" ? "page" : "popup",
  );
  const [posterDayLabel, setPosterDayLabel] = useState<string>(
    event.poster_day_label ?? "",
  );
  const [ticketPrice, setTicketPrice] = useState<string>(
    event.ticket_price != null ? String(event.ticket_price) : "",
  );
  const [showEditPicker, setShowEditPicker] = useState(false);
  // Recurrence editing — three modes based on this event's DB shape:
  //   • child of a series (recurrence_parent_id set) → read-only note
  //   • already a parent (recurrence_type != 'none') → allow bumping
  //     the pattern; regenerating future dates is a separate action
  //   • standalone (both null/none) → offer conversion to a series
  const isChildInstance = !!event.recurrence_parent_id;
  // A ROOT/master of a series: recurring AND not itself a child of another.
  const isSeriesParent =
    event.recurrence_type !== "none" && !event.recurrence_parent_id;
  const [recurrenceType, setRecurrenceType] = useState<RecurrenceType>(
    event.recurrence_type,
  );
  const [occurrences, setOccurrences] = useState<string>("8");
  // Set-weekday monthly pattern — seed from the stored rule, else derive
  // from this event's own date.
  const [recurrenceNth, setRecurrenceNth] = useState<number>(
    event.recurrence_nth ?? nthWeekdayForDate(event.event_date).nth,
  );
  const [recurrenceWeekday, setRecurrenceWeekday] = useState<number>(
    event.recurrence_weekday ?? nthWeekdayForDate(event.event_date).weekday,
  );
  // The event's TAG — editable now (founder 26 Oct 2026: an event you've put
  // online must be re-taggable, e.g. VAMOS BRAZIL went up as DJ and needed
  // flipping to a Deal). Categories ARE the tags; see TAG_KEYS.
  const [category, setCategory] = useState<EventCategory>(event.category);
  // …and a night can now carry MORE than one of the five (see TagChoice).
  const [extraTags, setExtraTags] = useState<TagKey[]>(
    extrasOf(event.tags, tagForCategory(event.category)),
  );
  // Subcategory is retired as an input (events are tagged by category now); the
  // existing value is preserved on save, and still feeds isDealEvent.
  const [subcategory] = useState<string>(event.subcategory ?? "");

  // ---- Ticket types ----
  // Mirror state for each existing ticket type, plus a track of which
  // (if any) the founder has marked for deletion + new draft rows.
  type TicketRow = {
    id: string | null; // null = new, not yet saved
    name: string;
    description: string;
    priceStr: string; // pounds as a string so the input feels natural
    capacityStr: string;
    deleted: boolean;
  };
  const [ticketRows, setTicketRows] = useState<TicketRow[]>(() =>
    tickets.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description ?? "",
      priceStr: (t.price_pence / 100).toFixed(2),
      capacityStr: t.capacity != null ? String(t.capacity) : "",
      deleted: false,
    })),
  );

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // Non-blocking note shown after a save when the poster couldn't be kept in
  // step — either the rebuild threw, or there's no recipe to rebuild from so
  // the baked picture may now be out of date (a rename / date move won't have
  // reached it).
  const [posterWarn, setPosterWarn] = useState("");

  // Price wording suggested to the poster maker — cheapest live ticket tier,
  // "£8+" when they differ. Blank means the poster carries no price line.
  const posterPriceHint = (() => {
    const nums = ticketRows
      .filter((r) => !r.deleted)
      .map((r) => parseFloat(r.priceStr.replace(/[^0-9.]/g, "")))
      .filter((n) => !isNaN(n) && n >= 0);
    if (!nums.length) return "";
    const lo = Math.min(...nums);
    const hi = Math.max(...nums);
    if (lo === 0 && hi === 0) return "Free entry";
    const money = lo % 1 === 0 ? `£${lo}` : `£${lo.toFixed(2)}`;
    return hi > lo ? `${money}+` : money;
  })();

  function patchRow(i: number, patch: Partial<TicketRow>) {
    setTicketRows((rows) =>
      rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)),
    );
  }
  function addRow() {
    setTicketRows((rows) => [
      ...rows,
      {
        id: null,
        name: "",
        description: "",
        priceStr: "15.00",
        capacityStr: "",
        deleted: false,
      },
    ]);
  }

  async function save() {
    setErr("");
    setBusy(true);
    setPosterWarn("");
    try {
      // 0) Keep the saved poster in step with the event. The poster is a baked
      //    picture — the headline (the name), date/time and wording are drawn
      //    INTO it — so an edit that changes any of those would otherwise leave
      //    the old artwork on the event. If we have the recipe it was built
      //    from, re-render it from the recipe + the event's NEW fields and swap
      //    poster_url. If there's no recipe we can't rebuild it, so flag it so
      //    the founder knows to reopen the Poster Maker. Either way the save
      //    goes ahead — a failed rebuild must never block the edit or blank a
      //    live poster.
      const isDealEvt = category === "drink_special";
      const normTime = (t: string | null | undefined) =>
        t ? t.slice(0, 5) : "";
      const posterVisibleChanged =
        name.trim() !== (event.name ?? "").trim() ||
        eventDate !== event.event_date ||
        (startTime || "") !== normTime(event.start_time) ||
        (endTime || "") !== normTime(event.end_time) ||
        (posterSubcopy || "") !== (event.poster_subcopy ?? "") ||
        (posterFooter || "") !== (event.poster_footer ?? "") ||
        (posterDayLabel || "") !== (event.poster_day_label ?? "") ||
        String(ticketPrice || "") !==
          (event.ticket_price != null ? String(event.ticket_price) : "");
      let nextPosterUrl = posterUrl;
      let nextFlyerUrl = flyerPosterUrl;
      // A hub-owned DJ poster is never regenerated here — the team-hub builder
      // owns the artwork, so renaming/re-dating the shadow row must not redraw
      // a competing poster. Leave poster_url exactly as it is.
      if (!posterLocked && posterUrl && posterVisibleChanged) {
        if (recipeIsRebuildable(posterRecipe, isDealEvt)) {
          try {
            const rebuilt = await rebuildPosterFromRecipe(
              {
                name: name.trim(),
                date: eventDate,
                start: startTime || null,
                end: endTime || null,
                isDeal: isDealEvt,
                exportFlyer: !!flyerPosterUrl || isDealEvt,
                detail: posterSubcopy || "",
                footer: posterFooter || "",
                dayLabel: posterDayLabel || "",
              },
              posterRecipe,
            );
            if (rebuilt) {
              nextPosterUrl = rebuilt.poster_url;
              if (rebuilt.flyer_poster_url) nextFlyerUrl = rebuilt.flyer_poster_url;
            }
          } catch (rebuildErr) {
            setPosterWarn(
              `The event was saved, but its poster couldn't be refreshed automatically (${describe(rebuildErr, "render failed")}). Open the Poster Maker and press save to redraw it with the new wording.`,
            );
          }
        } else {
          setPosterWarn(
            "⚠️ This event's poster was uploaded (not built in the Poster Maker), so it can't be refreshed automatically — the picture may now be out of date. Open the Poster Maker to regenerate it.",
          );
        }
      }

      // 1) Update the event row itself.
      const patch: Partial<NewEvent> = {
        name: name.trim(),
        category,
        tags: tagsToStore(tagForCategory(category), extraTags),
        description: description.trim() || null,
        external_link: externalLink.trim() || null,
        event_date: eventDate,
        start_time: startTime || null,
        end_time: endTime || null,
        show_on_events_calendar: showOnCalendar,
        show_on_pool_schedule: showOnPool || poolTagged(category, extraTags),
        show_on_bar_page: showOnBar,
        registration_open: registrationOpen,
        blocks_table_bookings: blocksTableBookings,
        blocks_pool_bookings: poolTagged(category, extraTags)
          ? blocksPool
          : false,
        pool_block_start: blocksPool ? poolBlockStart || null : null,
        pool_block_end: blocksPool ? poolBlockEnd || null : null,
        pool_block_tables: blocksPool ? poolBlockTables : null,
        page_style: isDealEvent(category, subcategory) ? "popup" : pageStyle,
        poster_url: nextPosterUrl || null,
        // Persist the print-ready flyer render + its structured fields on
        // EDIT too (the create path already did; this path dropped them, so
        // re-saving a poster never populated flyer_poster_url — bug found via
        // the print lane 22 Oct 2026). All six are CASCADE_FIELDS, so saving
        // a series ROOT flows the flyer to every date.
        flyer_poster_url: nextFlyerUrl || null,
        poster_subcopy: posterSubcopy || null,
        poster_footer: posterFooter || null,
        poster_image_url: posterImageUrl || null,
        poster_qr_url: posterQrUrl || null,
        poster_day_label: posterDayLabel || null,
        subcategory: subcategory || null,
        recurrence_type: recurrenceType,
        recurrence_nth:
          recurrenceType === "monthly_nth_weekday" ? recurrenceNth : null,
        recurrence_weekday:
          recurrenceType === "monthly_nth_weekday" ? recurrenceWeekday : null,
        // Detach a child instance when its recurrence changes so
        // this row becomes standalone (or a new series parent
        // depending on the picked value). Founder rule (2026-07-02):
        // an instance's Repeats field must always be editable.
        ...(isChildInstance &&
        (recurrenceType !== "none" ||
          event.recurrence_type !== recurrenceType)
          ? { recurrence_parent_id: null }
          : {}),
        // Editing a child instance locks it: future ROOT edits now skip
        // it. (Harmless when the edit also detaches it above.)
        ...(isChildInstance ? { recurrence_overridden: true } : {}),
      };

      if (isSeriesParent) {
        // Editing the series ROOT: write the full patch to this row and
        // cascade the shared content fields to every non-overridden
        // child. Dates and recurrence shape never cascade (excluded by
        // the CASCADE_FIELDS list in updateEventSeries).
        await updateEventSeries(event.id, patch, true);
      } else {
        await updateEvent(event.id, patch);
      }

      // 1a) Series creation: if this event wasn't yet a parent (or
      //     was a child that just detached) and the founder picked a
      //     recurrence, materialise future child instances from this
      //     event's date forward. This event becomes the new parent.
      if (!isSeriesParent && recurrenceType !== "none") {
        const count = Math.max(2, Math.min(52, parseInt(occurrences, 10) || 8));
        const dates = generateRecurrenceDates(
          eventDate,
          recurrenceType,
          count,
          recurrenceNth,
          recurrenceWeekday,
        );
        // dates[0] is this event's own date; skip it. Only create
        // the remaining child rows, each pointing at this event.
        for (let i = 1; i < dates.length; i++) {
          const child = await createEvent({
            name: name.trim(),
            description: description.trim() || null,
            external_link: externalLink.trim() || null,
            poster_url: nextPosterUrl || null,
            // Each instance of a recurring deal carries the same poster data.
            flyer_poster_url: nextFlyerUrl || null,
            poster_subcopy: posterSubcopy || null,
            poster_footer: posterFooter || null,
            poster_image_url: posterImageUrl || null,
            poster_qr_url: posterQrUrl || null,
            poster_day_label: posterDayLabel || null,
            ticket_price: ticketPrice ? Number(ticketPrice) : null,
            category: event.category,
            // Kept in step with the category on the line above, so a new
            // occurrence is findable exactly where its siblings are.
            tags: tagsOf(event),
            subcategory: subcategory || null,
            event_date: dates[i],
            start_time: startTime || null,
            end_time: endTime || null,
            recurrence_type: "none",
            recurrence_parent_id: event.id,
            recurrence_nth: null,
            recurrence_weekday: null,
            show_on_pool_schedule: showOnPool || poolTagged(category, extraTags),
            show_on_events_calendar: showOnCalendar,
          show_description: showDescription,
            show_on_bar_page: showOnBar,
            requires_ticket: event.requires_ticket,
            bookable: true,
            max_attendees: event.max_attendees,
            registration_open: true,
            blocks_table_bookings: blocksTableBookings,
            blocks_pool_bookings: poolTagged(category, extraTags)
              ? blocksPool
              : false,
            pool_block_start: blocksPool ? poolBlockStart || null : null,
            pool_block_end: blocksPool ? poolBlockEnd || null : null,
            pool_block_tables: blocksPool ? poolBlockTables : null,
          });
          // Copy the ticket rows onto each child so bookings still
          // flow. Deleted/new rows on the parent are handled by the
          // ticket loop below — child rows just get whatever survives.
          for (const r of ticketRows) {
            if (r.deleted) continue;
            const price_pence = Math.max(
              0,
              Math.round(
                parseFloat(r.priceStr.replace(/[^0-9.]/g, "")) * 100,
              ) || 0,
            );
            const capacity =
              r.capacityStr.trim() === ""
                ? null
                : Math.max(0, parseInt(r.capacityStr, 10) || 0);
            await createTicketType(child.id, {
              name: r.name.trim() || "Ticket",
              description: r.description.trim() || null,
              price_pence,
              capacity,
              available_from: null,
              available_until: null,
              sort_order: 0,
              active: true,
            });
          }
        }
      }

      // 2) Each ticket row → update / create / delete.
      for (const r of ticketRows) {
        if (r.deleted && r.id) {
          await deleteTicketType(r.id);
          continue;
        }
        if (r.deleted) continue; // brand-new row marked deleted before save
        const price_pence = Math.max(
          0,
          Math.round(parseFloat(r.priceStr.replace(/[^0-9.]/g, "")) * 100) || 0,
        );
        const capacity =
          r.capacityStr.trim() === ""
            ? null
            : Math.max(0, parseInt(r.capacityStr, 10) || 0);
        if (r.id) {
          await updateTicketType(r.id, {
            name: r.name.trim() || "Ticket",
            description: r.description.trim() || null,
            price_pence,
            capacity,
          });
        } else {
          await createTicketType(event.id, {
            name: r.name.trim() || "Ticket",
            description: r.description.trim() || null,
            price_pence,
            capacity,
            available_from: null,
            available_until: null,
            sort_order: 0,
            active: true,
          });
        }
      }

      // Reflect the rebuilt poster in the modal's own preview state, so the
      // artwork shown matches what was just written.
      if (nextPosterUrl !== posterUrl) setPosterUrl(nextPosterUrl);
      if (nextFlyerUrl !== flyerPosterUrl) setFlyerPosterUrl(nextFlyerUrl);

      // DJ Special Event: push the Buy-Tickets state back onto the DJ night so
      // the team-hub DJ tool's flyer / zine / listing show (or hide) the button
      // in step with on-site sales. Non-blocking — the website ticket page works
      // regardless; a write-back hiccup just means the DJ tool button lags.
      if (event.dj_night_key) {
        try {
          const assigned = await adminGetPromoters(event.id);
          const promoterRef =
            assigned.promoters[0]?.name ||
            assigned.promoters[0]?.email ||
            null;
          const res = await publishDjTicketsWriteBack(event.dj_night_key, {
            ticketUrl: buyTicketsUrl(event.id),
            promoterRef,
            on: event.requires_ticket && registrationOpen,
          });
          if (!res.ok && res.error) console.warn("DJ write-back:", res.error);
        } catch {
          /* ignore — the website ticket page is unaffected */
        }
      }

      await onSaved();
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "Save failed — check the fields and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  // Re-join the series master: copy the parent's current shared content
  // back onto this child and clear its override flag.
  async function resetToSeries() {
    if (!event.recurrence_parent_id) return;
    setErr("");
    setBusy(true);
    try {
      await resetChildToSeries(event.id, event.recurrence_parent_id);
      await onSaved();
    } catch (e) {
      setErr(
        e instanceof Error
          ? e.message
          : "Couldn't reset this date to follow the series.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-ink/85 p-4 sm:p-8"
      // No click-off. This modal holds a whole unsaved event (name, times,
      // prices, poster artwork), so the backdrop deliberately has NO
      // onClick. It used to close on an outside click, which threw the
      // work away — and because the MediaPicker portals to document.body
      // while staying a React child of this backdrop, its clicks bubbled
      // up here too and closed the editor mid-upload. Close with Cancel,
      // or by saving.
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-plonkTeal/40 bg-ink shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-cream/10 px-6 py-4">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-cream/50">
              Edit event
            </p>
            <h3 className="font-display text-xl text-cream">{event.name}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-cream/20 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-cream/85 hover:bg-cream/5"
          >
            Cancel
          </button>
        </div>

        {/* DJ Special Event — guidance for a ticket shadow row. The DJ night
            owns the identity (date/DJ/artwork); here the founder only sets the
            ticket price, (optionally) a promoter, and opens sales. */}
        {event.dj_night_key && (
          <div className="border-b border-plonkPink/25 bg-plonkPink/5 px-6 py-4 text-sm text-cream/85">
            <p className="font-bold text-plonkPink">🍹 DJ night — Early Bird Deal</p>
            <p className="mt-1 leading-snug text-cream/75">
              Entry to this night is always <strong>free</strong>. What&apos;s sold
              here is a pre-bought <strong>Early Bird Deal</strong>, redeemed at the
              bar. The DJ night still shows once on the website — this just adds
              the deal. Set the <strong>price</strong> below, assign a{" "}
              <strong>promoter</strong> at the bottom if you&apos;re using one, then tick{" "}
              <strong>Registration open</strong> and Save. The deal then appears
              on <em>/events</em> and on the DJ tool&apos;s flyer.
              {!registrationOpen && (
                <span className="mt-1 block font-bold text-plonkYellow">
                  The deal is currently OFF SALE — nothing sells until you tick
                  &quot;Registration open&quot;.
                </span>
              )}
            </p>
          </div>
        )}

        {/* ---- Event fields ---- */}
        <div className="space-y-4 border-b border-cream/10 px-6 py-5">
          <ModalField label="Name">
            <input
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              className={modalInputCls}
            />
          </ModalField>

          <ModalField label="Tag">
            <TagChoice
              category={category}
              onCategory={setCategory}
              extras={extraTags}
              onExtras={setExtraTags}
              selectCls={modalInputCls}
            />
          </ModalField>

          <div className="grid gap-4 sm:grid-cols-3">
            <ModalField label="Date">
              <DatePickerInput value={eventDate} onChange={setEventDate} />
            </ModalField>
            <ModalField label="Start time">
              <input
                type="time"
                value={startTime}
                onChange={(ev) => setStartTime(ev.target.value)}
                className={modalInputCls}
              />
            </ModalField>
            <ModalField label="End time (optional)">
              <input
                type="time"
                value={endTime}
                onChange={(ev) => setEndTime(ev.target.value)}
                className={modalInputCls}
              />
            </ModalField>
          </div>

          <ModalField label="Description">
            <textarea
              value={description}
              onChange={(ev) => setDescription(ev.target.value)}
              rows={3}
              className={modalInputCls}
            />
          </ModalField>

          {/* Optional link out — Eventbrite, Resident Advisor, Ticket
              Tailor, an organiser's own page, anything. When set, the
              /events card's button sends people here instead of the
              inline booking form — so it must stay BLANK for our own
              ticketing (Paper Christmas, 26 Nov 2026, pointed at Instagram
              and nobody could buy). */}
          <ModalField label="Ticket / external link (optional)">
            <input
              type="url"
              value={externalLink}
              placeholder="https://… Eventbrite, Ticket Tailor, RA, organiser page"
              onChange={(ev) => setExternalLink(ev.target.value)}
              className={modalInputCls}
            />
            <Hint>
              <p className="mt-1.5 text-xs leading-snug text-cream">
                Leave this BLANK to sell tickets or take sign-ups on our own
                event page. Only fill it in if tickets are sold somewhere else
                (Eventbrite, RA, the organiser&apos;s site), because the
                &ldquo;Get tickets&rdquo; button will send people there instead.
                To credit a host, put their Instagram in the description.
              </p>
            </Hint>
          </ModalField>

          {posterLocked ? (
            <LockedDjPoster hubPosterUrl={hubPosterUrl} />
          ) : (
          <>
          {/* Poster artwork — parity with the create form so the
              founder can attach or swap the image without deleting
              and re-creating the event. */}
          <ModalField label="Poster artwork">
            <div className="flex items-start gap-3">
              <div className="h-24 w-20 shrink-0 overflow-hidden rounded-lg border border-cream/10 bg-ink">
                {posterUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={posterUrl}
                    alt="Poster preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[9px] uppercase tracking-widest text-cream/40">
                    None
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditPicker(true)}
                  className="rounded-full border border-plonkTeal/40 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/10"
                >
                  {posterUrl ? "Change artwork" : "Pick / upload artwork"}
                </button>
                {posterUrl && (
                  <button
                    type="button"
                    onClick={() => setPosterUrl("")}
                    className="text-left text-[10px] font-bold uppercase tracking-wider text-cream/55 hover:text-cream"
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
            {posterUrl &&
              !recipeIsRebuildable(
                posterRecipe,
                category === "drink_special",
              ) && (
                <p className="mt-2 text-[11px] leading-snug text-plonkYellow/90">
                  ⚠️ This poster was uploaded (not built in the Poster Maker
                  below), so renaming or re-dating the event won&apos;t update the
                  picture — it may be out of date. Open the Poster Maker and save
                  to regenerate it.
                </p>
              )}
          </ModalField>

          {/* Poster maker — fed by the fields above. Saving writes the poster
              straight onto this event so it's live on /events immediately;
              the modal stays open so the Instagram files can be downloaded. */}
          <EventPosterStudio
            name={name}
            date={eventDate}
            start={startTime}
            end={endTime}
            description={description}
            defaultPrice={
              isDealEvent(category, subcategory) && ticketPrice
                ? `£${ticketPrice}`
                : posterPriceHint
            }
            currentPosterUrl={posterUrl || null}
            isDeal={isDealEvent(category, subcategory)}
            exportFlyer={wantsPrintFlyer(category, subcategory)}
            defaultFooter={posterFooter || undefined}
            defaultSubcopy={posterSubcopy || undefined}
            defaultQrUrl={posterQrUrl || undefined}
            bookingUrl={externalLink || undefined}
            defaultImageUrl={posterImageUrl || undefined}
            defaultRecipe={posterRecipe}
            defaultDayLabel={posterDayLabel || undefined}
            saveHint="Saves straight onto this event — it shows on nodice.bar/events right away."
            onSave={async (r) => {
              // Write first, then mirror into local state, so a failed write
              // surfaces in the studio and leaves the live poster alone. For a
              // deal this also carries the flyer render + structured fields.
              const patch: Partial<NewEvent> = { poster_url: r.poster_url };
              if (r.flyer_poster_url !== undefined)
                patch.flyer_poster_url = r.flyer_poster_url;
              if (r.poster_subcopy !== undefined)
                patch.poster_subcopy = r.poster_subcopy;
              if (r.poster_footer !== undefined)
                patch.poster_footer = r.poster_footer;
              if (r.poster_image_url !== undefined)
                patch.poster_image_url = r.poster_image_url;
              if (r.poster_qr_url !== undefined)
                patch.poster_qr_url = r.poster_qr_url;
              if (r.poster_day_label !== undefined)
                patch.poster_day_label = r.poster_day_label;
              if (r.ticket_price !== undefined)
                patch.ticket_price = r.ticket_price;
              if (r.poster_recipe !== undefined)
                patch.poster_recipe = r.poster_recipe;
              // Saving a poster on a series ROOT must cascade the artwork (and
              // its print flyer) to every date — otherwise only the master gets
              // the new poster and the future dates keep the old one (founder,
              // 22 Oct 2026: CUE master re-save didn't reach the other CUE
              // nights). poster_url + flyer_poster_url + the structured fields
              // are all CASCADE_FIELDS, so updateEventSeries carries them to
              // every non-overridden child.
              if (isSeriesParent) {
                await updateEventSeries(event.id, patch, true);
              } else {
                await updateEvent(event.id, patch);
              }
              setPosterUrl(r.poster_url);
              if (r.flyer_poster_url !== undefined)
                setFlyerPosterUrl(r.flyer_poster_url ?? "");
              if (r.poster_subcopy !== undefined)
                setPosterSubcopy(r.poster_subcopy ?? "");
              if (r.poster_footer !== undefined)
                setPosterFooter(r.poster_footer ?? "");
              if (r.poster_image_url !== undefined)
                setPosterImageUrl(r.poster_image_url ?? "");
              if (r.poster_qr_url !== undefined)
                setPosterQrUrl(r.poster_qr_url ?? "");
              if (r.poster_day_label !== undefined)
                setPosterDayLabel(r.poster_day_label ?? "");
              if (r.ticket_price !== undefined)
                setTicketPrice(r.ticket_price != null ? String(r.ticket_price) : "");
              if (r.poster_recipe !== undefined)
                setPosterRecipe(
                  (r.poster_recipe as Record<string, unknown> | null) ?? null,
                );
              await onRefresh?.();
            }}
          />
          </>
          )}

          {/* Downloads live OUTSIDE the poster maker (founder rule, 26 Oct):
              they work on the poster that's already on the event, so opening an
              event and grabbing its poster needs no rebuild. */}
          <ModalField label="Download this poster">
            <PosterDownloads
              name={name}
              date={eventDate}
              start={startTime}
              end={endTime}
              posterUrl={(posterLocked ? hubPosterUrl : posterUrl) || null}
              flyerPosterUrl={posterLocked ? null : flyerPosterUrl || null}
              recipe={posterLocked ? null : posterRecipe}
              isDeal={isDealEvent(event.category, subcategory)}
              sourcePhotoUrl={posterLocked ? null : posterImageUrl || null}
              subcopy={posterSubcopy || null}
              footer={posterFooter || null}
              qrUrl={posterQrUrl || null}
            />
          </ModalField>

          {/* Recurrence — editable on every event, including children
              of an existing series. Founder rule (2026-07-02): the
              Repeats field must always be editable. Saving a change
              on a child DETACHES it from its parent (recurrence_parent_id
              cleared) so it becomes standalone or a new series in its
              own right. */}
          <ModalField label="Repeats">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={recurrenceType}
                onChange={(ev) =>
                  setRecurrenceType(ev.target.value as RecurrenceType)
                }
                className={modalInputCls + " sm:max-w-xs"}
              >
                <option value="none">One-off</option>
                <option value="weekly">Weekly</option>
                <option value="fortnightly">Fortnightly</option>
                <option value="monthly_nth_weekday">Monthly (set weekday)</option>
                <option value="monthly">Monthly (same date)</option>
              </select>
              {recurrenceType === "monthly_nth_weekday" && (
                <div className="flex items-center gap-2">
                  <select
                    value={recurrenceNth}
                    onChange={(ev) =>
                      setRecurrenceNth(parseInt(ev.target.value, 10))
                    }
                    className={modalInputCls + " w-28"}
                  >
                    {NTH_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={recurrenceWeekday}
                    onChange={(ev) =>
                      setRecurrenceWeekday(parseInt(ev.target.value, 10))
                    }
                    className={modalInputCls + " w-32"}
                  >
                    {WEEKDAY_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {!isSeriesParent && recurrenceType !== "none" && (
                <div className="flex items-center gap-2 text-xs text-cream/70">
                  <span>× how many occurrences?</span>
                  <input
                    type="number"
                    min={2}
                    max={52}
                    value={occurrences}
                    onChange={(ev) => setOccurrences(ev.target.value)}
                    className={modalInputCls + " w-20"}
                  />
                </div>
              )}
            </div>
            {isSeriesParent && (
              <>
                <Hint>
                  <p className="mt-2 text-[11px] text-amber-200/80">
                    Master of a repeating series — changes here apply to
                    every date in the series, except any you&rsquo;ve edited
                    on their own.
                  </p>
                </Hint>
                <Hint>
                  <p className="mt-2 text-[11px] text-cream/60">
                    Changing the frequency rewrites this row only; future
                    occurrences already in the DB aren&rsquo;t touched. To
                    regenerate them, delete the future dates first, then save
                    with the new pattern.
                  </p>
                </Hint>
              </>
            )}
            {isChildInstance && !event.recurrence_overridden && (
              <>
                <Hint>
                  <p className="mt-2 text-[11px] text-amber-200/80">
                    Editing this date changes only this one — it&rsquo;ll then
                    stop following the series master.
                  </p>
                </Hint>
                <Hint>
                  <p className="mt-2 text-[11px] text-cream/60">
                    Saving a different pattern here <strong>detaches this
                    date from the series</strong> — the other future dates
                    in the original series are left alone.
                  </p>
                </Hint>
              </>
            )}
            {isChildInstance && event.recurrence_overridden && (
              <div className="mt-2 space-y-2">
                <p className="text-[11px] text-amber-200/80">
                  Edited separately — no longer follows the series master.
                </p>
                <button
                  type="button"
                  onClick={resetToSeries}
                  disabled={busy}
                  className="rounded-full border border-plonkTeal/40 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/10 disabled:opacity-50"
                >
                  Reset to follow the series
                </button>
              </div>
            )}
          </ModalField>

          <div className="flex flex-wrap gap-4 text-xs">
            <ModalCheck
              label="Show on events calendar"
              checked={showOnCalendar}
              onChange={setShowOnCalendar}
            />
            <ModalCheck
              label="Show title + description on card"
              checked={showDescription}
              onChange={setShowDescription}
            />
            <ModalCheck
              label="Show on pool page"
              checked={showOnPool}
              onChange={setShowOnPool}
            />
            <ModalCheck
              label="Show on bar page"
              checked={showOnBar}
              onChange={setShowOnBar}
            />
            {poolTagged(category, extraTags) && (
              <ModalCheck
                label="Pause online pool bookings during this event"
                checked={blocksPool}
                onChange={setBlocksPool}
              />
            )}
            <ModalCheck
              label="Registration open"
              checked={registrationOpen}
              onChange={setRegistrationOpen}
            />
          </div>
          {/* Closes /book/table sits just above the pool-pause clocks for clarity (founder, 23 Dec 2026) */}
          <div className="mt-3 flex flex-wrap gap-4 text-xs">
            <ModalCheck
              label="Closes /book/table for this date"
              checked={blocksTableBookings}
              onChange={setBlocksTableBookings}
            />
          </div>
          {poolTagged(category, extraTags) && blocksPool && (
            <div className="mt-3 rounded-lg border border-gold/25 bg-gold/5 p-3">
              <p className="mb-3 text-xs text-cream/60">
                Online pool-table bookings (/book/pool) are blocked for this
                date between these times.{" "}
                {poolBlockTables === 1
                  ? "One table is reserved for the event; the other stays bookable online."
                  : "Both tables are reserved for the event."}{" "}
                Widen or trim the times for a late start or early finish; they
                default to the event hours.
              </p>
              <div className="mb-3">
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-cream/50">
                  Tables this event uses
                </p>
                <div className="flex gap-2">
                  {[
                    { n: 1, label: "1 table", sub: "other stays bookable" },
                    { n: 2, label: "Both tables", sub: "pool fully closed" },
                  ].map((opt) => (
                    <button
                      key={opt.n}
                      type="button"
                      onClick={() => setPoolBlockTables(opt.n)}
                      className={`flex-1 rounded-lg border px-3 py-2 text-left transition ${
                        poolBlockTables === opt.n
                          ? "border-gold bg-gold/15 text-cream"
                          : "border-cream/15 bg-black/20 text-cream/60 hover:border-cream/30"
                      }`}
                    >
                      <span className="block text-xs font-bold">{opt.label}</span>
                      <span className="block text-[10px] text-cream/50">
                        {opt.sub}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <ModalField label="Pause pool from">
                  <input
                    type="time"
                    value={poolBlockStart}
                    onChange={(ev) => setPoolBlockStart(ev.target.value)}
                    className={modalInputCls}
                  />
                </ModalField>
                <ModalField label="Pause pool until">
                  <input
                    type="time"
                    value={poolBlockEnd}
                    onChange={(ev) => setPoolBlockEnd(ev.target.value)}
                    className={modalInputCls}
                  />
                </ModalField>
              </div>
            </div>
          )}
        </div>

        {/* ---- Public page style ---- */}
        <div className="px-6 py-5">
          <h4 className="mb-3 text-[10px] font-bold uppercase tracking-widest text-cream/50">
            How it shows online
          </h4>
          <PageStyleSelector
            value={pageStyle}
            onChange={setPageStyle}
            isDeal={isDealEvent(category, subcategory)}
            eventName={name}
          />
        </div>

        {/* ---- Ticket types ---- */}
        <div className="px-6 py-5">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="text-[10px] font-bold uppercase tracking-widest text-cream/50">
              Tickets
            </h4>
            <button
              type="button"
              onClick={addRow}
              className="rounded-full border border-plonkTeal/40 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/10"
            >
              + Add tier
            </button>
          </div>
          {ticketRows.length === 0 && (
            <p className="rounded-lg border border-cream/10 bg-ink/40 px-3 py-3 text-xs text-cream/60">
              No tickets on this event. Add a tier or leave empty for a free
              walk-in.
            </p>
          )}
          <div className="space-y-3">
            {ticketRows.map((r, i) =>
              r.deleted ? (
                <div
                  key={`del-${i}`}
                  className="flex items-center justify-between rounded-lg border border-red-400/30 bg-red-400/5 px-3 py-2 text-xs text-red-300"
                >
                  <span>
                    Will delete <strong>{r.name || "(unnamed)"}</strong> on
                    save.
                  </span>
                  <button
                    type="button"
                    onClick={() => patchRow(i, { deleted: false })}
                    className="text-[11px] font-bold uppercase tracking-wider underline hover:no-underline"
                  >
                    Undo
                  </button>
                </div>
              ) : (
                <div
                  key={r.id ?? `new-${i}`}
                  className="rounded-lg border border-cream/10 bg-ink/40 p-3"
                >
                  <div className="grid gap-2 sm:grid-cols-[1fr_120px_100px]">
                    <ModalField label="Name">
                      <input
                        value={r.name}
                        onChange={(ev) =>
                          patchRow(i, { name: ev.target.value })
                        }
                        className={modalInputCls}
                      />
                    </ModalField>
                    <ModalField label="Price (£)">
                      <input
                        value={r.priceStr}
                        onChange={(ev) =>
                          patchRow(i, { priceStr: ev.target.value })
                        }
                        className={modalInputCls}
                      />
                    </ModalField>
                    <ModalField label="Capacity">
                      <input
                        value={r.capacityStr}
                        onChange={(ev) =>
                          patchRow(i, { capacityStr: ev.target.value })
                        }
                        placeholder="∞"
                        className={modalInputCls}
                      />
                    </ModalField>
                  </div>
                  <ModalField label="Description (optional)">
                    <input
                      value={r.description}
                      onChange={(ev) =>
                        patchRow(i, { description: ev.target.value })
                      }
                      className={modalInputCls}
                    />
                  </ModalField>
                  <div className="mt-2 text-right">
                    <button
                      type="button"
                      onClick={() => patchRow(i, { deleted: true })}
                      className="text-[11px] font-bold uppercase tracking-wider text-red-400/80 hover:underline"
                    >
                      Delete this tier
                    </button>
                  </div>
                </div>
              ),
            )}
          </div>
        </div>

        <PromoterPanel event={event} />

        {err && (
          <Notice variant="error" className="mx-6 mb-4">
            {err}
          </Notice>
        )}

        {posterWarn && (
          <Notice variant="warning" className="mx-6 mb-4">
            {posterWarn}
          </Notice>
        )}

        <div className="flex justify-end gap-3 border-t border-cream/10 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-full border border-cream/15 px-5 py-2 text-xs font-bold uppercase tracking-wider text-cream/85 hover:bg-cream/5"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="rounded-full bg-plonkTeal px-6 py-2 text-xs font-bold uppercase tracking-wider text-ink hover:brightness-110 disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>

      {/* Poster picker overlay — MediaPicker handles its own portal
          so it sits above this modal cleanly. */}
      {showEditPicker && (
        <MediaPicker
          onClose={() => setShowEditPicker(false)}
          onPick={(picked) => {
            const url = typeof picked === "string" ? picked : picked.src;
            setPosterUrl(url);
            setShowEditPicker(false);
          }}
        />
      )}
    </div>,
    document.body,
  );
}

// =============================================================
// LockedDjPoster — read-only mirror of a DJ night's hub poster
// =============================================================
// A DJ night's poster is edited in ONE place: the team-hub DJ Sessions
// builder. Any event carrying a dj_night_key is a locked mirror here — it
// shows the night's finished hub image and offers no poster editor, so nobody
// can make a competing second poster on this site (founder, Dec 2026).
function LockedDjPoster({ hubPosterUrl }: { hubPosterUrl: string }) {
  return (
    <ModalField label="Poster artwork">
      <div className="rounded-xl border border-plonkTeal/30 bg-plonkTeal/5 p-4">
        <div className="flex items-start gap-3">
          <div className="h-28 w-[5.5rem] shrink-0 overflow-hidden rounded-lg border border-cream/10 bg-ink">
            {hubPosterUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={hubPosterUrl}
                alt="DJ Sessions poster"
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-center text-[9px] uppercase tracking-widest text-cream/40">
                Set in
                <br />
                DJ Sessions
              </div>
            )}
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-plonkTeal">
              🔒 Poster set in DJ Sessions (team hub)
            </p>
            <p className="mt-1.5 text-xs leading-snug text-cream/80">
              This is a DJ night — its poster is edited in the{" "}
              <strong>DJ Sessions</strong> builder in the team hub, and this
              page just mirrors it. To change the artwork, edit the night there;
              it updates everywhere automatically. You can still download the
              current poster below.
            </p>
          </div>
        </div>
      </div>
    </ModalField>
  );
}

// =============================================================
// PromoterPanel — assign a promoter to this event (events builder)
// =============================================================
// Self-contained: its own load + save, so the modal's existing save() is left
// untouched. Type the promoter's email / name / password and "Save & send
// login" emails them their portal details right away (founder: "the moment I
// save their details"). Also shows the promoter's notes thread so the office
// can read + reply to their requests, and a resend-login / remove control.
// Writes go through the `promoter` edge function (admin-authorised by the
// signed-in staffer's Supabase session), never direct to the tables.
function PromoterPanel({ event }: { event: DbEvent }) {
  const [data, setData] = useState<AdminEventPromoters | null>(null);
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Chef pop-up menu (food events only) — the submitted menu + publish control.
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pubBusy, setPubBusy] = useState(false);
  const [pubMsg, setPubMsg] = useState<string | null>(null);
  const isFood = event.category === "food_event";

  const refresh = useCallback(async () => {
    try {
      const r = await adminGetPromoters(event.id);
      setData(r);
      const first = r.promoters[0];
      if (first) {
        setEmail((e) => e || first.email);
        setName((n) => n || first.name || "");
      }
      if (event.category === "food_event") {
        try { setMenu(await adminGetPromoterMenu(event.id)); } catch { /* no menu yet */ }
      }
    } catch (e) {
      setErr(describe(e, "Couldn't load promoter info."));
    }
  }, [event.id, event.category]);

  async function publishMenu() {
    setPubBusy(true);
    setPubMsg(null);
    setErr(null);
    try {
      const r = await adminPublishPromoterMenu(event.id);
      setPubMsg(
        `Published to On A Roll as a parked pop-up (${r.sectionId}). Flip it live in 🍔 Menu / Hours on the day.`,
      );
      try { setMenu(await adminGetPromoterMenu(event.id)); } catch { /* ignore */ }
    } catch (e) {
      setErr(describe(e, "Couldn't publish the menu."));
    } finally {
      setPubBusy(false);
    }
  }

  useEffect(() => {
    if (open && data === null) refresh();
  }, [open, data, refresh]);

  const assigned = data?.promoters?.[0] ?? null;
  const notes = data?.notes ?? [];

  async function saveAndSend() {
    setErr(null);
    setMsg(null);
    if (!email.trim()) {
      setErr("Enter the promoter's email.");
      return;
    }
    if (!assigned && !password.trim()) {
      setErr("Set a password for the promoter (they'll use it to log in).");
      return;
    }
    setBusy(true);
    try {
      const r = await adminAssignPromoter(event.id, email.trim(), name.trim(), password.trim());
      setPassword("");
      setMsg(
        r.emailed
          ? "Saved — login emailed to the promoter."
          : `Saved, but the email didn't send (${r.emailError || "unknown"}). You can Resend.`,
      );
      await refresh();
    } catch (e) {
      setErr(describe(e, "Couldn't save the promoter."));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!assigned) return;
    setErr(null);
    setMsg(null);
    setBusy(true);
    try {
      const r = await adminResendPromoter(assigned.email);
      setMsg(r.ok ? "Login link re-sent." : `Couldn't send (${r.emailError || "unknown"}).`);
    } catch (e) {
      setErr(describe(e, "Couldn't resend."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!assigned) return;
    if (!(await confirmDialog(`Remove ${assigned.email} as promoter of this event?`))) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await adminUnassignPromoter(event.id, assigned.email);
      setEmail("");
      setName("");
      await refresh();
      setMsg("Promoter removed from this event.");
    } catch (e) {
      setErr(describe(e, "Couldn't remove the promoter."));
    } finally {
      setBusy(false);
    }
  }

  async function sendReply() {
    if (!reply.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await adminReplyPromoterNote(event.id, reply.trim());
      setReply("");
      await refresh();
    } catch (e) {
      setErr(describe(e, "Couldn't send reply."));
    } finally {
      setBusy(false);
    }
  }

  const unreadFromPromoter = notes.filter((n) => n.author === "promoter" && !n.read_at).length;

  return (
    <div className="mx-6 mb-4 rounded-xl border border-cream/10 bg-ink/30">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="text-xs font-bold uppercase tracking-wider text-cream/85">
          🎫 Promoter
          {assigned && <span className="ml-2 font-normal text-cream/50">· {assigned.email}</span>}
          {unreadFromPromoter > 0 && (
            <span className="ml-2 rounded-full bg-plonkPink px-2 py-0.5 text-[10px] text-white">
              {unreadFromPromoter} new note{unreadFromPromoter === 1 ? "" : "s"}
            </span>
          )}
        </span>
        <span className="text-cream/40">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="space-y-4 border-t border-cream/10 px-4 py-4">
          <Hint>
            <p className="text-[11px] leading-relaxed text-cream/45">
              Give the promoter a login to watch their ticket sales live and grab their ticket link.
              Saving emails them their details straight away.
            </p>
          </Hint>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className={labelCls}>Promoter email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="dj@email.com"
                className={modalInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Siclano"
                className={modalInputCls}
              />
            </div>
            <div>
              <label className={labelCls}>
                {assigned ? "New password (optional)" : "Password"}
              </label>
              <input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={assigned ? "leave blank to keep" : "set a password"}
                className={modalInputCls}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={saveAndSend}
              disabled={busy}
              className="rounded-full bg-plonkPink px-5 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-plonkPink/90 disabled:opacity-50"
            >
              {busy ? "Working…" : assigned ? "Save & email login" : "Save & send login"}
            </button>
            {assigned && (
              <>
                <button
                  type="button"
                  onClick={resend}
                  disabled={busy}
                  className="rounded-full border border-cream/20 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/80 hover:bg-cream/5 disabled:opacity-50"
                >
                  Resend login
                </button>
                <button
                  type="button"
                  onClick={remove}
                  disabled={busy}
                  className="rounded-full border border-red-400/30 px-4 py-2 text-xs font-bold uppercase tracking-wider text-red-400/80 hover:bg-red-400/5 disabled:opacity-50"
                >
                  Remove
                </button>
                <span className="text-[11px] text-cream/40">
                  {assigned.welcome_sent_at
                    ? `Login sent ${formatDate(assigned.welcome_sent_at.slice(0, 10))}`
                    : "Login not yet sent"}
                </span>
              </>
            )}
          </div>

          {msg && <p className="text-xs text-plonkTeal">{msg}</p>}
          {err && <p className="text-xs text-red-400">{err}</p>}

          {/* Chef pop-up menu — review + publish to On A Roll (food events) */}
          {isFood && (
            <div className="space-y-2 border-t border-cream/10 pt-3">
              <div className="flex items-center justify-between">
                <p className={labelCls}>🍔 Pop-up menu</p>
                {menu && (
                  <span className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
                    {menu.status === "published" ? "Published" : menu.status === "submitted" ? "Submitted" : "Draft"}
                  </span>
                )}
              </div>
              {!menu || menu.doc.dishes.length === 0 ? (
                <p className="text-xs text-cream/45">The chef hasn&apos;t built a menu yet — it&apos;ll show here when they submit one.</p>
              ) : (
                <>
                  <div className="space-y-1">
                    {menu.doc.dishes.map((d) => (
                      <div key={d.id} className="flex items-baseline justify-between gap-3 rounded-md bg-ink/50 px-3 py-1.5 text-xs">
                        <span className="min-w-0 flex-1 truncate text-cream/90">
                          {d.name || "—"}
                          {Object.keys(d.allergens || {}).length > 0 && (
                            <span className="ml-2 text-[10px] text-amber-400/80">
                              {Object.keys(d.allergens).join(", ")}
                            </span>
                          )}
                        </span>
                        {d.qty ? <span className="shrink-0 text-cream/40">×{d.qty}</span> : null}
                        <span className="shrink-0 text-cream/70">{d.sell_pence ? formatPence(d.sell_pence) : "—"}</span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={publishMenu}
                    disabled={pubBusy}
                    className="rounded-full bg-plonkTeal px-5 py-2 text-xs font-bold uppercase tracking-wider text-ink hover:brightness-110 disabled:opacity-50"
                  >
                    {pubBusy ? "Publishing…" : menu.status === "published" ? "Re-publish to On A Roll" : "Publish to On A Roll"}
                  </button>
                  {pubMsg && <p className="text-xs text-plonkTeal">{pubMsg}</p>}
                  <Hint>
                    <p className="text-[10px] leading-relaxed text-cream/35">
                      Adds a parked pop-up group to the On A Roll menu. Turn it on for the night in 🍔 Menu or the Hours tab; park it after.
                    </p>
                  </Hint>
                </>
              )}
            </div>
          )}

          {/* Notes thread from the promoter */}
          {notes.length > 0 && (
            <div className="space-y-2 border-t border-cream/10 pt-3">
              <p className={labelCls}>Notes from this promoter</p>
              {notes.map((n) => (
                <div
                  key={n.id}
                  className={`rounded-lg px-3 py-2 text-xs ${
                    n.author === "office" ? "bg-plonkPink/10 text-cream/85" : "bg-ink/50 text-cream/80"
                  }`}
                >
                  <p className="mb-0.5 text-[10px] font-bold uppercase tracking-widest text-cream/40">
                    {n.author === "office" ? "You" : "Promoter"} · {formatDate(n.created_at.slice(0, 10))}
                  </p>
                  <p className="whitespace-pre-wrap">{n.body}</p>
                </div>
              ))}
              <div className="flex items-end gap-2">
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  rows={2}
                  placeholder="Reply to the promoter…"
                  className={`${modalInputCls} resize-none`}
                />
                <button
                  type="button"
                  onClick={sendReply}
                  disabled={busy || !reply.trim()}
                  className="shrink-0 rounded-full border border-cream/20 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/80 hover:bg-cream/5 disabled:opacity-40"
                >
                  Reply
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const modalInputCls =
  "w-full rounded-lg border border-cream/15 bg-ink/40 px-3 py-2 text-sm text-cream focus:border-plonkTeal focus:outline-none";

function ModalField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
        {label}
      </span>
      {children}
    </label>
  );
}

function ModalCheck({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-cream/85">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-plonkTeal"
      />
      {label}
    </label>
  );
}

// ----------------------------------------------------------------
// Tiny presentational helpers — kept inline so the form file stays
// self-contained.
// ----------------------------------------------------------------
const inputCls =
  "w-full rounded-lg border border-cream/15 bg-ink/40 px-4 py-2.5 text-sm text-cream placeholder:text-cream/40 focus:border-plonkTeal focus:outline-none";

const labelCls =
  "mb-1.5 block text-[10px] font-bold uppercase tracking-[0.22em] text-plonkTeal";

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="space-y-4">
      <legend className="text-xs font-bold uppercase tracking-[0.28em] text-cream/55">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {children}
    </div>
  );
}

// The subcategory ("calendar chips") picker was removed 19 Oct 2026 — events
// are tagged by CATEGORY only now (one list). isDealEvent lives in
// lib/db/calendarEvents.ts (imported above).

function Checkbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 text-sm text-cream/85">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-plonkTeal"
      />
      {label}
    </label>
  );
}

function Badge({ label }: { label: string }) {
  return (
    <span className="rounded-full bg-plonkTeal/15 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-plonkTeal">
      {label}
    </span>
  );
}

// Choose the event's public face: a compact pop-up share card or a full
// long-form page — both open at the same /event?o=<id> link. Deals are always
// a pop-up, so the full-page option is locked off for them.
function PageStyleSelector({
  value,
  onChange,
  isDeal,
  eventName,
}: {
  value: "popup" | "page";
  onChange: (v: "popup" | "page") => void;
  isDeal: boolean;
  eventName?: string;
}) {
  const effective = isDeal ? "popup" : value;
  // Short share link — nodice.bar/<nameofevent> (lib/eventSlug.ts).
  const short = shortPathFor(eventName);
  const shortUrl = short ? `nodice.bar${short.replace(/\/$/, "")}` : "";
  const [copied, setCopied] = useState(false);
  const opt = (
    key: "popup" | "page",
    title: string,
    desc: string,
    disabled: boolean,
  ) => {
    const active = effective === key;
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && onChange(key)}
        className={`flex-1 rounded-xl border p-3 text-left transition ${
          active
            ? "border-plonkTeal bg-plonkTeal/10"
            : "border-cream/15 bg-ink/40 hover:border-cream/30"
        } ${disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer"}`}
      >
        <div className="text-sm font-bold text-cream">{title}</div>
        <div className="mt-1 text-xs text-cream/55">{desc}</div>
      </button>
    );
  };
  return (
    <div>
      <div className="flex gap-3">
        {opt("popup", "Pop-up", "Quick share card — poster, details, tickets.", false)}
        {opt("page", "Full page", "Long-form page with a big hero and write-up.", isDeal)}
      </div>
      <Hint>
        <p className="mt-2 text-xs text-cream/45">
          {isDeal
            ? "Deals always show as a pop-up."
            : "Both open at the same shareable link."}
        </p>
      </Hint>
      {eventName !== undefined && (
        <div className="mt-3 rounded-xl border border-cream/15 bg-ink/40 p-3">
          <div className="text-[10px] font-bold uppercase tracking-widest text-cream/50">
            Share link
          </div>
          {shortUrl ? (
            <>
              <div className="mt-1 flex items-center gap-2">
                <span className="truncate text-sm font-bold text-cream">
                  {shortUrl}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(`https://${shortUrl}`)
                      .then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      })
                      .catch(() => {});
                  }}
                  className="shrink-0 rounded-full border border-cream/25 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-cream hover:border-cream/50"
                >
                  {copied ? "Copied ✓" : "Copy"}
                </button>
              </div>
              <Hint>
                <p className="mt-1 text-xs text-cream/45">
                  Made from the event name. A repeating event&apos;s link always
                  opens its next date. New events work straight away.
                </p>
              </Hint>
            </>
          ) : (
            <Hint>
              <p className="mt-1 text-xs text-cream/45">
                {eventName?.trim()
                  ? "This name is already a page on the site, so the event keeps its long link. Change the name slightly to get a short one."
                  : "Type the event name to get its short link."}
              </p>
            </Hint>
          )}
        </div>
      )}
    </div>
  );
}

// Avoid Next.js "unused createPortal" warning even though we don't
// portal anywhere directly (MediaPicker handles its own portal).
// Kept as an import so a future change inside this file can lift
// the form into a modal without re-adding the import.
void createPortal;

// =============================================================
// SortDropdown — branded select for the events list ordering
// =============================================================
const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "upcoming",     label: "Upcoming" },
  { value: "past",         label: "Past events" },
  { value: "date-desc",    label: "Furthest first" },
  { value: "sold-desc",    label: "Most sold" },
  { value: "sold-asc",     label: "Least sold" },
  { value: "revenue-desc", label: "Most revenue" },
  { value: "name-asc",     label: "A → Z" },
  { value: "created-desc", label: "Recently added" },
];

type SortKey =
  | "upcoming"
  | "past"
  | "date-desc"
  | "sold-desc"
  | "sold-asc"
  | "revenue-desc"
  | "name-asc"
  | "created-desc";

function SortDropdown({
  value,
  onChange,
}: {
  value: SortKey;
  onChange: (v: SortKey) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = SORT_OPTIONS.find((o) => o.value === value)!;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-full border bg-ink/40 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-cream transition ${
          open
            ? "border-plonkTeal"
            : "border-cream/15 hover:border-cream/30"
        }`}
      >
        <span className="text-cream/45">Sort:</span>
        <span>{current.label}</span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          aria-hidden
          className={`text-plonkTeal transition-transform ${
            open ? "rotate-180" : ""
          }`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <ul
          role="listbox"
          className="absolute right-0 z-30 mt-2 w-56 rounded-lg border border-plonkTeal/30 bg-ink py-1.5 text-sm shadow-2xl shadow-black/40"
        >
          {SORT_OPTIONS.map((o) => {
            const active = o.value === value;
            return (
              <li
                key={o.value}
                role="option"
                aria-selected={active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange(o.value);
                  setOpen(false);
                }}
                className={`flex cursor-pointer items-center justify-between px-4 py-2.5 transition ${
                  active
                    ? "bg-plonkTeal/15 text-cream"
                    : "text-cream/85 hover:bg-cream/5 hover:text-cream"
                }`}
              >
                <span>{o.label}</span>
                {active && (
                  <span aria-hidden className="text-plonkTeal">
                    ✓
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// =============================================================
// CategoryDropdown — multi-select category filter
// =============================================================
// Empty selection = show all categories (default). Tick one or
// more to narrow both the list and the calendar grid. Closing the
// menu is via outside-click / Esc; "Clear" wipes the selection
// back to default in one tap.
// The list filter uses the same five tags as the pickers — one vocabulary
// everywhere (founder 26 Oct 2026).
const ALL_CATEGORIES: readonly TagKey[] = TAG_KEYS;

function CategoryDropdown({
  value,
  onChange,
}: {
  value: Set<TagKey>;
  onChange: (v: Set<TagKey>) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Header label: "All categories" / "1 selected · Pool tournament — Doubles" /
  // "3 selected" depending on how many are ticked.
  const label =
    value.size === 0
      ? "All categories"
      : value.size === 1
        ? Array.from(value)[0]
        : `${value.size} selected`;

  function toggle(cat: TagKey) {
    const next = new Set(value);
    if (next.has(cat)) next.delete(cat);
    else next.add(cat);
    onChange(next);
  }

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2 rounded-full border bg-ink/40 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-cream transition ${
          open
            ? "border-plonkTeal"
            : "border-cream/15 hover:border-cream/30"
        }`}
      >
        <span className="text-cream/45">Category:</span>
        <span>{label}</span>
        {value.size > 0 && (
          <span className="rounded-full bg-plonkTeal/20 px-1.5 py-0.5 text-[10px] text-plonkTeal">
            {value.size}
          </span>
        )}
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          aria-hidden
          className={`text-plonkTeal transition-transform ${
            open ? "rotate-180" : ""
          }`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {open && (
        <div className="absolute left-0 z-30 mt-2 w-72 overflow-hidden rounded-lg border border-plonkTeal/30 bg-ink text-sm shadow-2xl shadow-black/40">
          {/* Header row with clear / select-all */}
          <div className="flex items-center justify-between border-b border-cream/10 px-4 py-2">
            <span className="text-[10px] font-bold uppercase tracking-widest text-cream/55">
              Filter by category
            </span>
            <div className="flex gap-2 text-[11px] font-bold uppercase tracking-wider">
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange(new Set());
                }}
                disabled={value.size === 0}
                className="text-plonkTeal hover:underline disabled:cursor-not-allowed disabled:opacity-30"
              >
                Clear
              </button>
              <span className="text-cream/30">·</span>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onChange(new Set(ALL_CATEGORIES));
                }}
                disabled={value.size === ALL_CATEGORIES.length}
                className="text-plonkTeal hover:underline disabled:cursor-not-allowed disabled:opacity-30"
              >
                All
              </button>
            </div>
          </div>

          <ul role="listbox" className="max-h-72 overflow-auto py-1.5">
            {ALL_CATEGORIES.map((cat) => {
              const checked = value.has(cat);
              return (
                <li
                  key={cat}
                  role="option"
                  aria-selected={checked}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    toggle(cat);
                  }}
                  className={`flex cursor-pointer items-center gap-3 px-4 py-2 transition ${
                    checked
                      ? "bg-plonkTeal/10 text-cream"
                      : "text-cream/85 hover:bg-cream/5 hover:text-cream"
                  }`}
                >
                  {/* Custom checkbox so it can match the brand. */}
                  <span
                    aria-hidden
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                      checked
                        ? "border-plonkTeal bg-plonkTeal text-ink"
                        : "border-cream/30 bg-transparent"
                    }`}
                  >
                    {checked && (
                      <svg
                        width="10"
                        height="10"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                    )}
                  </span>
                  {/* Tag colour dot — matches the pill colour used in the
                      calendar + list views so the founder can see the
                      palette at a glance. */}
                  <span
                    aria-hidden
                    className={`h-2 w-2 shrink-0 rounded-full ${adminCategoryDot(
                      TAG_DEFAULT_CATEGORY[cat],
                    )}`}
                  />
                  <span className="flex-1">
                    <span className="block">{cat}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

// =============================================================
// ViewToggle — list ↔ calendar pill
// =============================================================
function ViewToggle({
  value,
  onChange,
}: {
  value: "list" | "calendar";
  onChange: (v: "list" | "calendar") => void;
}) {
  const Pill = ({
    target,
    label,
  }: {
    target: "list" | "calendar";
    label: string;
  }) => {
    const active = value === target;
    return (
      <button
        type="button"
        onClick={() => onChange(target)}
        className={`rounded-full px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
          active
            ? "bg-plonkTeal text-ink"
            : "text-cream/65 hover:text-cream"
        }`}
      >
        {label}
      </button>
    );
  };
  return (
    <div className="flex items-center gap-1 rounded-full border border-cream/15 bg-ink/40 p-1">
      <Pill target="list" label="List" />
      <Pill target="calendar" label="Calendar" />
    </div>
  );
}

// =============================================================
// CalendarView — month grid with event chips per day
// =============================================================
function CalendarView({
  events,
  month,
  onMonthChange,
  onEventClick,
}: {
  events: DbEvent[];
  month: { year: number; month: number };
  onMonthChange: (m: { year: number; month: number }) => void;
  onEventClick: (id: string) => void;
}) {
  const { year, month: m } = month;
  const monthStart = new Date(year, m, 1);
  const monthEnd = new Date(year, m + 1, 0);
  const monthLabel = monthStart.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });
  // Monday-first grid. JS getDay() returns 0=Sun, so shift.
  const firstWeekday = (monthStart.getDay() + 6) % 7;
  const daysInMonth = monthEnd.getDate();

  // Build day buckets indexed by YYYY-MM-DD.
  const eventsByDate = new Map<string, DbEvent[]>();
  for (const e of events) {
    const arr = eventsByDate.get(e.event_date) ?? [];
    arr.push(e);
    eventsByDate.set(e.event_date, arr);
  }

  const cells: ({ iso: string; day: number } | null)[] = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) {
    const iso = `${year}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    cells.push({ iso, day: d });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const todayIso = new Date().toISOString().slice(0, 10);

  function prev() {
    onMonthChange(m === 0 ? { year: year - 1, month: 11 } : { year, month: m - 1 });
  }
  function next() {
    onMonthChange(m === 11 ? { year: year + 1, month: 0 } : { year, month: m + 1 });
  }
  function jumpToday() {
    const d = new Date();
    onMonthChange({ year: d.getFullYear(), month: d.getMonth() });
  }

  // Calendar chip palette — coloured by the event's TAG GROUP, using the SAME
  // five colours as the public /events calendar (founder 2026-11-25:
  // POOL=teal · FOOD=green · SPECIALS=orange · DJ=blue · DEAL=purple), so the
  // admin calendar reads like the front end. Solid /90 background + white text
  // so every pill is legible on the dark grid (founder, 23 Dec 2026). The old
  // per-category map leant on plonkYellow for deals — since repointed to the
  // brand red — with dark text, so the 200+ daily-deal pills read as an
  // unreadable muddy maroon.
  function chipClass(ev: DbEvent): string {
    switch (tagForCategory(ev.category)) {
      case "POOL":     return "bg-teal-500/90 text-white border-teal-300/50";
      case "FOOD":     return "bg-green-500/90 text-white border-green-300/50";
      case "SPECIALS": return "bg-orange-500/90 text-white border-orange-300/50";
      case "DJ":       return "bg-sky-500/90 text-white border-sky-300/50";
      case "DEAL":     return "bg-purple-500/90 text-white border-purple-300/50";
      default:         return "bg-ink/80 text-white border-cream/25";
    }
  }

  return (
    <div className="rounded-2xl border border-cream/10 bg-ink/30 p-3 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h3 className="font-display text-2xl text-cream">{monthLabel}</h3>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={prev}
            className="rounded-full border border-cream/15 p-2 text-cream/70 hover:border-cream/40 hover:text-cream"
            aria-label="Previous month"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <button
            type="button"
            onClick={jumpToday}
            className="rounded-full border border-cream/15 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/70 hover:border-cream/40 hover:text-cream"
          >
            Today
          </button>
          <button
            type="button"
            onClick={next}
            className="rounded-full border border-cream/15 p-2 text-cream/70 hover:border-cream/40 hover:text-cream"
            aria-label="Next month"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </button>
        </div>
      </div>

      {/* Weekday header (Monday-first) */}
      <div className="mb-1.5 grid grid-cols-7 gap-1 px-1 text-[10px] font-bold uppercase tracking-widest text-cream/35">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="text-center">
            {d}
          </div>
        ))}
      </div>

      {/* Day grid */}
      <div className="grid grid-cols-7 gap-1">
        {cells.map((c, i) =>
          c === null ? (
            <div key={`pad-${i}`} className="h-24 rounded-lg bg-ink/20" />
          ) : (
            <div
              key={c.iso}
              className={`h-24 rounded-lg border p-1.5 ${
                c.iso === todayIso
                  ? "border-plonkPink/60 bg-plonkPink/5"
                  : "border-cream/10 bg-ink/40"
              }`}
            >
              <div
                className={`text-[10px] font-bold ${
                  c.iso === todayIso ? "text-plonkPink" : "text-cream/45"
                }`}
              >
                {c.day}
              </div>
              <div className="mt-1 space-y-1 overflow-hidden">
                {(eventsByDate.get(c.iso) ?? []).slice(0, 3).map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onEventClick(ev.id)}
                    title={`${ev.recurrence_type !== "none" && !ev.recurrence_parent_id ? "🔁 master · " : ""}${ev.recurrence_overridden ? "⭐ edited · " : ""}${ev.name}${ev.start_time ? ` · ${ev.start_time.slice(0, 5)}` : ""}`}
                    className={`block w-full truncate rounded border px-1.5 py-0.5 text-left text-[10px] font-bold uppercase tracking-wide ${chipClass(
                      ev,
                    )}`}
                  >
                    {ev.recurrence_type !== "none" && !ev.recurrence_parent_id ? "🔁" : ""}
                    {ev.recurrence_overridden ? "⭐" : ""}
                    {ev.start_time ? `${ev.start_time.slice(0, 5)} ` : ""}
                    {ev.name}
                  </button>
                ))}
                {(eventsByDate.get(c.iso) ?? []).length > 3 && (
                  <div className="text-[9px] text-cream/45">
                    +{(eventsByDate.get(c.iso) ?? []).length - 3} more
                  </div>
                )}
              </div>
            </div>
          ),
        )}
      </div>
    </div>
  );
}
