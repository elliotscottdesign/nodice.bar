"use client";

import { supabase } from "@/lib/supabase";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/stripe";

// =============================================================
// enquiries — the CRM pipeline spine
// =============================================================
// An enquiry (party booker form, email, bar staff, later IG/FB) moves through
// new → pencilled → confirmed → lost. On confirm it links to the real thing it
// became (an event / tournament / booking). A comms thread hangs off each one.
// Reads/writes the `enquiries` + `enquiry_messages` tables (migration
// 20261020000001). The rest of the CRM READS existing event/booking sources —
// this is the only new store.
// =============================================================

export type EnquirySource =
  | "party_form"
  | "email"
  | "bar_staff"
  | "phone"
  | "instagram"
  | "facebook"
  | "other";

export type EnquiryStatus = "new" | "pencilled" | "confirmed" | "lost";
export type LinkedKind = "event" | "tournament" | "booking" | "";
// Which pipeline a lead belongs to. 'venue' = normal party/booking enquiries;
// 'wacky_works' = B2B mini-golf course-build leads (the founder's separate
// design/build company) — kept separable so they can be lifted out later.
export type LeadBucket = "venue" | "wacky_works";

// A single "what is it" tag for filtering the board.
export type EnquiryType =
  | "party" | "pool" | "golf" | "ping_pong" | "table" | "private_hire"
  | "corporate" | "kids" | "dj" | "tournament" | "fundraiser" | "other"
  // The founder's simplified card categories (the only ones shown in the
  // tap-to-tag menu). The granular ones above stay valid for legacy data and
  // the auto-tagger, but new filing uses this short list.
  | "enquiries" | "partnerships" | "operations";

export const ENQUIRY_TYPE_LABEL: Record<EnquiryType, string> = {
  party: "Party",
  pool: "Pool",
  golf: "Golf",
  ping_pong: "Ping Pong",
  table: "Table",
  private_hire: "Private hire",
  corporate: "Corporate",
  kids: "Kids",
  dj: "DJ",
  tournament: "Tournament",
  fundraiser: "Fundraiser",
  other: "Other",
  enquiries: "Enquiry",
  partnerships: "Partnership",
  operations: "Operations",
};

// The short, fixed category list shown in the card's tap-to-tag menu — the
// founder's taxonomy. Everything booking-related folds into "Enquiries".
export const CARD_CATEGORIES: { value: EnquiryType; label: string }[] = [
  { value: "enquiries", label: "Enquiries" },
  { value: "dj", label: "DJs" },
  { value: "partnerships", label: "Partnerships" },
  { value: "operations", label: "Operations" },
  { value: "tournament", label: "Tournaments" },
  { value: "other", label: "Other" },
];

// Activity-first auto-tag. Mirrors classifyType() in the email-enquiry fn.
export function classifyEnquiryType(text: string): EnquiryType {
  const t = (text || "").toLowerCase();
  if (/ping[\s-]?pong|table tennis/.test(t)) return "ping_pong";
  if (/\bpool\b|pool table|pool comp/.test(t)) return "pool";
  if (/crazy golf|mini[\s-]?golf|\bgolf\b|golf course/.test(t)) return "golf";
  if (/tournament|competition|\bcomp\b|\bleague\b/.test(t)) return "tournament";
  if (/\bdj\b|dj set|decks|djing/.test(t)) return "dj";
  if (/fundrais|charity|raffle|donation/.test(t)) return "fundraiser";
  if (/\bkids?\b|children|\bchild\b/.test(t)) return "kids";
  if (/corporate|work do|work social|team building|team-building|office party|colleagues/.test(t)) return "corporate";
  if (/private hire|exclusive hire|whole venue|venue hire|private event|exclusive use/.test(t)) return "private_hire";
  if (/\bparty\b|birthday|celebrat|hen do|stag do|\bhen\b|\bstag\b|anniversary|leaving do/.test(t)) return "party";
  if (/\btable\b|dinner|drinks|reservation|book a table|group booking/.test(t)) return "table";
  return "other";
}

export type Enquiry = {
  id: string;
  source: EnquirySource;
  status: EnquiryStatus;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  event_type: string;
  party_size: number | null;
  requested_date: string | null;
  date_flex: string;
  budget: string;
  notes: string;
  assigned_to: string;
  linked_kind: LinkedKind;
  linked_id: string;
  share_token: string;
  amount_pence: number | null;
  payment_url: string;
  paid_at: string | null;
  last_emailed_at: string | null;
  lead_bucket: LeadBucket;
  enquiry_type: EnquiryType | null;
  archived_at: string | null;
  saved_at: string | null;
  followup_at: string | null;
  // When the office starred this enquiry to float it to the top of the board.
  // Null = not starred.
  starred_at: string | null;
  // The poster built for this booking (party / wedding / leaving drinks…) with
  // the same maker special events use. poster_url is the rendered artwork;
  // poster_recipe is how it was built, so reopening restores the exact poster.
  poster_url: string | null;
  poster_recipe: Record<string, unknown> | null;
  // Inbox triage (set by the enquiry-autodraft brain). genre sorts every email
  // into enquiries | operations | partnerships | advertising | spam; the CRM
  // board shows only "enquiries" by default. null = treat as an enquiry.
  genre: string | null;
  genre_confidence: string | null;
  // Auto-drafted ready-to-send reply (enquiries only, matched records only).
  draft_subject: string | null;
  draft_body: string | null;
  draft_category: string | null;
  draft_confidence: string | null;
  draft_needs_review: boolean | null;
  draft_generated_at: string | null;
  created_at: string;
  updated_at: string;
};

// Per-enquiry comms activity (from the enquiry_activity() RPC, aggregated
// server-side). Used by the board to show replied / overdue / came-in-today
// without loading every message. Keyed by enquiry id.
export type EnquiryActivity = {
  lastIn: string | null;
  lastOut: string | null;
  msgCount: number;
};

// The safe, client-facing projection returned by the share link (no email,
// phone, budget or internal notes — see the enquiry_client_summary RPC).
export type EnquiryClientSummary = {
  contact_name: string;
  event_type: string;
  status: EnquiryStatus;
  requested_date: string | null;
  date_flex: string;
  party_size: number | null;
};

export type NewEnquiry = Partial<
  Omit<Enquiry, "id" | "created_at" | "updated_at">
>;

export type EnquiryMessage = {
  id: string;
  enquiry_id: string;
  direction: "in" | "out" | "note";
  channel: "email" | "sms" | "note" | "phone";
  via?: "crm" | "email" | null; // how an outbound reply was sent
  subject: string;
  body: string;
  created_at: string;
};

const SELECT =
  "id, source, status, contact_name, contact_email, contact_phone, event_type, party_size, requested_date, date_flex, budget, notes, assigned_to, linked_kind, linked_id, share_token, amount_pence, payment_url, paid_at, last_emailed_at, lead_bucket, enquiry_type, archived_at, saved_at, followup_at, starred_at, poster_url, poster_recipe, genre, genre_confidence, draft_subject, draft_body, draft_category, draft_confidence, draft_needs_review, draft_generated_at, created_at, updated_at";

export const SOURCE_LABEL: Record<EnquirySource, string> = {
  party_form: "Party form",
  email: "Email",
  bar_staff: "Bar / staff",
  phone: "Phone",
  instagram: "Instagram",
  facebook: "Facebook",
  other: "Other",
};

export const STATUS_LABEL: Record<EnquiryStatus, string> = {
  new: "New",
  pencilled: "Pencilled",
  confirmed: "Confirmed",
  lost: "Lost",
};

// Pipeline order for the board columns.
export const STATUS_ORDER: EnquiryStatus[] = [
  "new",
  "pencilled",
  "confirmed",
  "lost",
];

// ---- Calendar availability check ----
// What's already on a given date, so the office (and later the AI) can answer
// "is that date free?" at a glance. Reads table/pool reservations + events.
export type DayBooking = {
  id: string;
  name: string;
  kind: string;
  party_size: number;
  start_time: string | null;
};

export type DayAvailability = {
  date: string;
  tableCount: number;
  tableCovers: number;
  poolCount: number;
  events: string[];
  busy: boolean;
  bookings: DayBooking[];
};

export async function checkDateAvailability(
  iso: string,
): Promise<DayAvailability> {
  const db = supabase();
  const next = new Date(iso + "T00:00:00");
  next.setDate(next.getDate() + 1);
  const nextIso = next.toISOString().slice(0, 10);
  const [res, ev] = await Promise.all([
    db
      .from("bar_reservations")
      .select("id,kind,party_size,status,name,start_time")
      .gte("reservation_date", iso)
      .lt("reservation_date", nextIso),
    db
      .from("events")
      .select("name,paused")
      .gte("event_date", iso)
      .lt("event_date", nextIso),
  ]);
  const rows = (res.data ?? []).filter(
    (r: { status?: string }) => r.status !== "cancelled",
  ) as {
    id?: string;
    kind?: string;
    party_size?: number;
    name?: string;
    start_time?: string | null;
  }[];
  let tableCount = 0,
    tableCovers = 0,
    poolCount = 0;
  for (const r of rows) {
    if (r.kind === "pool") poolCount++;
    else {
      tableCount++;
      tableCovers += r.party_size || 0;
    }
  }
  const bookings: DayBooking[] = rows
    .map((r) => ({
      id: String(r.id ?? ""),
      name: (r.name || "").trim() || "No name",
      kind: r.kind || "table",
      party_size: r.party_size || 0,
      start_time: r.start_time ?? null,
    }))
    .sort((a, b) => (a.start_time || "").localeCompare(b.start_time || ""));
  const events = (ev.data ?? [])
    .filter((e: { paused?: boolean | null }) => !e.paused) // paused = not on
    .map((e: { name?: string }) => e.name || "")
    .filter(Boolean);
  // Rough load flag: a chunky table count/covers or a listed event = getting busy.
  const busy = tableCovers >= 40 || tableCount >= 6 || events.length > 0;
  return { date: iso, tableCount, tableCovers, poolCount, events, busy, bookings };
}

export type Shelf = "active" | "followup" | "archived" | "saved";

export async function loadEnquiries(
  opts: { shelf?: Shelf } = {},
): Promise<Enquiry[]> {
  // active (default) = on the board (not archived, not saved, not a follow-up).
  // followup = being chased on a date (followup_at set). Soonest/overdue first.
  // archived = hidden as not-relevant (+ tidied out of Gmail).
  // saved    = set aside for later (email left in Gmail untouched).
  const shelf = opts.shelf ?? "active";
  let q = supabase().from("enquiries").select(SELECT);
  if (shelf === "archived") q = q.not("archived_at", "is", null);
  else if (shelf === "saved") q = q.not("saved_at", "is", null);
  else if (shelf === "followup") q = q.not("followup_at", "is", null);
  else q = q.is("archived_at", null).is("saved_at", null).is("followup_at", null);
  // Follow-ups sort by their chase date (overdue at the top); everything else
  // newest-first.
  q =
    shelf === "followup"
      ? q.order("followup_at", { ascending: true })
      : q.order("created_at", { ascending: false });
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as Enquiry[];
}

// Load a single enquiry by id (any shelf). Used when a deep link
// (?open=<id> from a booking's "View enquiry" link) points at an enquiry
// that isn't in the currently-loaded board list (e.g. it was archived).
export async function loadEnquiryById(id: string): Promise<Enquiry | null> {
  const { data, error } = await supabase()
    .from("enquiries")
    .select(SELECT)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as Enquiry) ?? null;
}

// Reverse lookup: given a set of booking ids (bar_reservations / golf
// `bookings` row ids), find which ones became a CRM enquiry. The link lives
// on the ENQUIRY side — enquiries.linked_kind='booking', linked_id=<booking
// id> — so there's no back-reference on the booking; we query enquiries by
// linked_id instead. Returns a map bookingId -> enquiryId for the ids that
// have an enquiry (ids with none simply aren't in the map). Chunked to keep
// each request's .in(...) list well under the PostgREST URL-length limit.
export async function loadEnquiryIdsByBookingIds(
  bookingIds: string[],
): Promise<Record<string, string>> {
  const ids = Array.from(new Set(bookingIds.filter(Boolean)));
  const out: Record<string, string> = {};
  if (ids.length === 0) return out;
  const db = supabase();
  const CHUNK = 100;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const { data, error } = await db
      .from("enquiries")
      .select("id, linked_id")
      .eq("linked_kind", "booking")
      .in("linked_id", slice);
    if (error) throw error;
    for (const r of (data ?? []) as { id: string; linked_id: string }[]) {
      // First enquiry wins if (rarely) two point at the same booking.
      if (r.linked_id && !out[r.linked_id]) out[r.linked_id] = r.id;
    }
  }
  return out;
}

// Follow up = chase this customer on a date. Defaults to 7 days out when no
// date is given. Clears the other shelves so it lands in the Follow up section.
export async function setEnquiryFollowup(
  id: string,
  dateIso?: string | null,
): Promise<void> {
  const when = dateIso
    ? new Date(dateIso.length <= 10 ? `${dateIso}T09:00:00` : dateIso).toISOString()
    : new Date(Date.now() + 7 * 86400_000).toISOString();
  const { error } = await supabase()
    .from("enquiries")
    .update({ followup_at: when, archived_at: null, saved_at: null })
    .eq("id", id);
  if (error) throw error;
}
export async function clearEnquiryFollowup(id: string): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ followup_at: null })
    .eq("id", id);
  if (error) throw error;
}

// Save the poster the office built for this booking onto the enquiry. Stores
// the rendered artwork AND the recipe (how it was built, incl. the poster
// title/date/time) so reopening the maker rebuilds the exact same poster.
// Minimal update, no select-back — the caller reloads the board.
export async function setEnquiryPoster(
  id: string,
  poster: { poster_url: string; poster_recipe: Record<string, unknown> | null },
): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({
      poster_url: poster.poster_url,
      poster_recipe: poster.poster_recipe,
    })
    .eq("id", id);
  if (error) throw error;
}

// Take the poster back off the enquiry (the artwork stays in the media library).
export async function clearEnquiryPoster(id: string): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ poster_url: null, poster_recipe: null })
    .eq("id", id);
  if (error) throw error;
}

// Archive = "not relevant, get it off the board" (spam, duplicate, wrong
// place). Reversible — different from "Lost" (a real deal we didn't win).
// The caller also tidies it out of the Gmail inbox.
export async function archiveEnquiry(id: string): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ archived_at: new Date().toISOString(), saved_at: null })
    .eq("id", id);
  if (error) throw error;
}
export async function unarchiveEnquiry(id: string): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ archived_at: null })
    .eq("id", id);
  if (error) throw error;
}

// Save for later = clear it from the active CRM list but KEEP the email in
// Gmail (no inbox tidy). Reversible. For "deal with it later", not "irrelevant".
export async function saveEnquiryForLater(id: string): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ saved_at: new Date().toISOString(), archived_at: null })
    .eq("id", id);
  if (error) throw error;
}
export async function unsaveEnquiry(id: string): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ saved_at: null })
    .eq("id", id);
  if (error) throw error;
}

// Star / unstar = flag an enquiry so it floats to the top of its board column
// (while the "Star on top" sort is on). Doesn't move it off any shelf — a
// starred enquiry stays active / saved / archived exactly as before.
export async function setEnquiryStar(
  id: string,
  starred: boolean,
): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .update({ starred_at: starred ? new Date().toISOString() : null })
    .eq("id", id);
  if (error) throw error;
}

// Comms activity for every enquiry, in one aggregated call (enquiry_activity
// RPC). Returns a map id → {lastIn,lastOut,msgCount}; enquiries with no
// messages simply aren't in the map (treat created_at as their arrival).
export async function loadEnquiryActivity(): Promise<
  Record<string, EnquiryActivity>
> {
  const { data, error } = await supabase().rpc("enquiry_activity");
  if (error) throw error;
  const map: Record<string, EnquiryActivity> = {};
  for (const r of (data ?? []) as {
    enquiry_id: string;
    last_in: string | null;
    last_out: string | null;
    msg_count: number;
  }[]) {
    map[r.enquiry_id] = {
      lastIn: r.last_in,
      lastOut: r.last_out,
      msgCount: r.msg_count,
    };
  }
  return map;
}

export async function createEnquiry(row: NewEnquiry): Promise<Enquiry> {
  const withType = {
    ...row,
    enquiry_type:
      row.enquiry_type ??
      classifyEnquiryType([row.event_type, row.notes].filter(Boolean).join(" ")),
  };
  const { data, error } = await supabase()
    .from("enquiries")
    .insert(withType)
    .select(SELECT)
    .single();
  if (error) throw error;
  return data as Enquiry;
}

// Public, anonymous intake (the party-enquiry form). The anon RLS policy is
// INSERT-only where status='new' — anon has NO SELECT on enquiries (client
// data, GDPR). So this must NOT request the row back: `.select()` would make
// PostgREST return the representation, which needs a SELECT policy anon lacks,
// and the insert 401s. Force status 'new', insert, return nothing.
// (Same return=minimal gotcha as the newsletter signup.)
export async function submitPublicEnquiry(row: NewEnquiry): Promise<void> {
  const { error } = await supabase()
    .from("enquiries")
    .insert({
      ...row,
      status: "new",
      enquiry_type:
        row.enquiry_type ??
        classifyEnquiryType(
          [row.event_type, row.notes].filter(Boolean).join(" "),
        ),
    });
  if (error) throw error;
}

export async function updateEnquiry(
  id: string,
  patch: Partial<NewEnquiry>,
): Promise<Enquiry> {
  const { data, error } = await supabase()
    .from("enquiries")
    .update(patch)
    .eq("id", id)
    .select(SELECT)
    .single();
  if (error) throw error;
  return data as Enquiry;
}

export async function setEnquiryStatus(
  id: string,
  status: EnquiryStatus,
): Promise<Enquiry> {
  return updateEnquiry(id, { status });
}

export async function deleteEnquiry(id: string): Promise<void> {
  const { error } = await supabase().from("enquiries").delete().eq("id", id);
  if (error) throw error;
}

export async function loadEnquiryMessages(
  enquiryId: string,
): Promise<EnquiryMessage[]> {
  const { data, error } = await supabase()
    .from("enquiry_messages")
    .select("id, enquiry_id, direction, channel, via, subject, body, created_at")
    .eq("enquiry_id", enquiryId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []) as EnquiryMessage[];
}

// Public: fetch the client-facing summary for a share token. Uses the
// SECURITY DEFINER RPC (returns safe fields only, and only while the enquiry
// is pencilled/confirmed). Returns null if the token is unknown or not shared.
export async function loadEnquiryClientSummary(
  token: string,
): Promise<EnquiryClientSummary | null> {
  const { data, error } = await supabase().rpc("enquiry_client_summary", {
    p_token: token,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  return (row as EnquiryClientSummary) ?? null;
}

// ---- Fulfilment (edge-function calls, one-click from the admin) ----
// Admin edge calls go with the anon key as bearer (a valid anon JWT), same as
// the other admin calls (pool-addon, send-pool-confirmation).

async function callEdge<T>(fn: string, body: unknown): Promise<T> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${fn}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error((data.error as string) || `Request failed (${res.status})`);
  }
  return data as T;
}

// One priced row on a combined payment link (house drink / golf / tokens / …).
export type PayLineItem = { name: string; amount_pence: number; quantity: number };

// Create a Stripe Payment Link for an enquiry. Either a single typed amount, or
// an itemised basket (line_items) that becomes one link with a line per item —
// the client sees the breakdown and pays it in one go. Stamps payment_url +
// amount_pence (the basket total) on the enquiry, server-side.
export async function createEnquiryPaymentLink(
  enquiryId: string,
  amountPence: number,
  description?: string,
  lineItems?: PayLineItem[],
): Promise<{ pay_url: string; amount_pence: number }> {
  return callEdge("enquiry-payment", {
    enquiry_id: enquiryId,
    amount_pence: amountPence,
    description,
    ...(lineItems && lineItems.length ? { line_items: lineItems } : {}),
  });
}

// A pickable product in the CRM party builder. `price` is £ PER HEAD. When
// `perHead` is true the office sets a count per guest (e.g. 2 drinks each →
// price × count × guests); when false it's one-per-head (price × guests).
export type PartyOption = {
  id: string;
  name: string;
  price: number;
  desc: string;
  perHead: boolean;
};
// Food / Drinks / Entertainment — the three sections the office picks from.
export type PartySections = {
  food: PartyOption[];
  drinks: PartyOption[];
  entertainment: PartyOption[];
};

// The public /xmas builder's defaults — shown until the live config loads, or if
// it's empty/unreachable, so the CRM builder is never blank (mirrors the public
// builder's FALLBACK_DRINKS / FALLBACK_GAMES).
const FALLBACK_DRINKS: PartyOption[] = [
  { id: "house_drink", name: "House drink", price: 8, desc: "Pint / single & mix / wine / softs", perHead: true },
  { id: "xmas_cocktail", name: "Cocktail", price: 12, desc: "From the seasonal menu", perHead: true },
  { id: "open_bar", name: "Open bar (house drinks)", price: 70, desc: "", perHead: false },
];
const FALLBACK_GAMES: PartyOption[] = [
  { id: "gaming_pack", name: "Gaming pack", price: 12, desc: "Golf · tokens · pool · darts · ping pong", perHead: false },
  { id: "bingo", name: "Bingo", price: 5, desc: "5 cards each", perHead: false },
  { id: "treasure_hunt", name: "Treasure hunt", price: 10, desc: "", perHead: false },
  { id: "karaoke", name: "Karaoke", price: 10, desc: "", perHead: false },
];

// Always-available CRM-only package add-ons (not in the public Xmas config) —
// venue extras the office can drop into any package. Merged into the
// entertainment section so they show even once the live config loads. perHead
// so the office sets how many per guest with the +/- stepper.
const CRM_ADDONS: PartyOption[] = [
  { id: "token_bags", name: "Token bags", price: 4, desc: "5 game tokens per bag", perHead: true },
];

// Load all three sections LIVE: drinks + entertainment from the office Xmas
// Packages editor (xmas-packages fn), food from the On A Roll Xmas menu (menu
// fn, getXmasMenu) — the exact same sources the public builder uses, so a price
// changed there flows straight into the CRM. Falls back to the public defaults
// for drinks/entertainment; food has no fallback (may legitimately be empty).
export async function loadPartyBuilderSections(): Promise<PartySections> {
  let drinks = FALLBACK_DRINKS;
  let entertainment = FALLBACK_GAMES;
  try {
    const j = await callEdge<{ data?: { options?: Record<string, unknown>[] } }>(
      "xmas-packages",
      { action: "get" },
    );
    const opts = (Array.isArray(j?.data?.options) ? j.data!.options! : []).filter(
      (o) => o && !o.note,
    );
    const map = (o: Record<string, unknown>): PartyOption => ({
      id: String(o.id ?? ""),
      name: String(o.name ?? ""),
      price: Number(o.price) || 0,
      desc: String(o.desc ?? ""),
      perHead: !!o.qty,
    });
    const d = opts.filter((o) => o.category === "drinks").map(map).filter((o) => o.id && o.name);
    const e = opts.filter((o) => o.category === "entertainment").map(map).filter((o) => o.id && o.name);
    if (d.length) drinks = d;
    if (e.length) entertainment = e;
  } catch {
    // keep fallbacks
  }

  let food: PartyOption[] = [];
  try {
    const j = await callEdge<{
      doc?: { packages?: Record<string, unknown>[]; items?: Record<string, unknown>[] };
    }>("menu", { action: "getXmasMenu" });
    const doc = j?.doc || {};
    const pkgs = Array.isArray(doc.packages) ? doc.packages : [];
    food = pkgs
      .filter((p) => p?.name)
      .map((p) => ({
        id: `food_${String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")}`,
        name: String(p.name),
        price: Number(p.pricePerHead) || 0,
        desc: String(p.blurb ?? ""),
        perHead: false,
      }));
    // Standalone items (cheese board, cake) priced by their per-head sellOverride.
    const items = Array.isArray(doc.items) ? doc.items : [];
    for (const re of [/camembert|cheese|charcuterie|baguette/i, /cake/i]) {
      const it = items.find((x) => re.test(String(x?.name ?? "")));
      if (it)
        food.push({
          id: `food_item_${String(it.id)}`,
          name: String(it.name ?? ""),
          price: Number(it.sellOverride) || 0,
          desc: String(it.desc ?? ""),
          perHead: false,
        });
    }
  } catch {
    // packages stay empty
  }

  // Also offer the normal à la carte food (Rolls / Sides — burgers, halloumi
  // roll, chips, padrons, spring rolls…) so the office can build a bespoke
  // per-head food spend, not just the set packages. getMenu is the same live
  // source as the public /bar menu; non-archived priced items, per-head steppers.
  try {
    const j = await callEdge<{ sections?: Record<string, unknown>[] }>("menu", {
      action: "getMenu",
    });
    const secs = Array.isArray(j?.sections) ? j.sections : [];
    const seen = new Set(food.map((f) => f.name.toLowerCase()));
    for (const s of secs) {
      const sec = s as { archived?: boolean; items?: Record<string, unknown>[] };
      if (!sec || sec.archived) continue;
      for (const it of Array.isArray(sec.items) ? sec.items : []) {
        const name = String(it?.name ?? "").trim();
        const pence = Number(it?.sell_pence) || 0;
        if (!name || it?.archived || pence <= 0) continue;
        if (seen.has(name.toLowerCase())) continue;
        seen.add(name.toLowerCase());
        food.push({
          id: `menu_${String(it.id ?? name)}`,
          name,
          price: pence / 100,
          desc: String(it?.desc ?? ""),
          perHead: true,
        });
      }
    }
  } catch {
    // à la carte optional
  }

  food = food.filter((f) => f.name && f.price > 0);

  // Append the fixed CRM add-ons (e.g. token bags), skipping any the live
  // config already provides under the same id or name.
  const haveIds = new Set(entertainment.map((e) => e.id));
  const haveNames = new Set(entertainment.map((e) => e.name.toLowerCase()));
  for (const a of CRM_ADDONS) {
    if (haveIds.has(a.id) || haveNames.has(a.name.toLowerCase())) continue;
    entertainment = [...entertainment, a];
  }

  return { food, drinks, entertainment };
}

// ─── Pool-time pricing ──────────────────────────────────────────────
// Same rate logic the bookings-page "Add pool time" add-on uses (and the
// pool-checkout / pool-addon Edge Functions), so the CRM's pool booking is
// priced identically. Windows come from bookable_price_windows (product 'pool').
export type PoolPriceWindow = {
  days_of_week: number[];
  start_time: string;
  end_time: string;
  price_per_30min_pence: number;
  is_default: boolean;
  priority: number;
};

export async function loadPoolPriceWindows(): Promise<PoolPriceWindow[]> {
  const { data } = await supabase()
    .from("bookable_price_windows")
    .select(
      "days_of_week,start_time,end_time,price_per_30min_pence,is_default,priority",
    )
    .eq("product_id", "pool");
  return (data as PoolPriceWindow[]) || [];
}

// Golf / token add-on unit prices (pence) from booking_addon_rates. Fails open
// to the till rates (golf £7/round, token pack £4) if the config can't be read.
export async function loadAddonRates(): Promise<{ golf: number; token: number }> {
  let golf = 700;
  let token = 400;
  try {
    const { data } = await supabase()
      .from("booking_addon_rates")
      .select("id,unit_pence")
      .in("id", ["golf", "token_pack"]);
    for (const r of (data ?? []) as { id: string; unit_pence: number }[]) {
      if (r.id === "golf" && r.unit_pence > 0) golf = r.unit_pence;
      if (r.id === "token_pack" && r.unit_pence > 0) token = r.unit_pence;
    }
  } catch {
    /* fall open to defaults */
  }
  return { golf, token };
}

export function estimatePoolPence(
  windows: PoolPriceWindow[],
  dateIso: string,
  timeHHMM: string,
  durationMin: number,
): number {
  if (!dateIso || !timeHHMM || !durationMin || durationMin <= 0) return 0;
  const t2m = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  const sorted = [...windows].sort((a, b) => b.priority - a.priority);
  const dow = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
  const per30 = (slotMin: number) => {
    for (const w of sorted) {
      if (!w.days_of_week.includes(dow)) continue;
      const ws = t2m(w.start_time);
      const we = t2m(w.end_time);
      if (slotMin < ws || slotMin >= we) continue;
      return w.price_per_30min_pence;
    }
    const def = sorted.find((w) => w.is_default);
    return def ? def.price_per_30min_pence : 600;
  };
  const start = t2m(timeHHMM);
  const blocks = Math.ceil(durationMin / 30);
  let total = 0;
  for (let i = 0; i < blocks; i++) total += per30(start + i * 30);
  return total || Math.ceil(durationMin / 30) * 600;
}

// The Gmail scanner's last heartbeat (UTC ISO string), or null if it has never
// pinged (founder hasn't pasted/run the updated scanner yet). Open read path on
// enquiry-sent-sync — powers the "Last synced" chip on the CRM board.
export async function loadScannerHeartbeat(): Promise<string | null> {
  try {
    const j = await callEdge<{ last_run?: string | null }>(
      "enquiry-sent-sync",
      { read_heartbeat: true },
    );
    return j?.last_run ?? null;
  } catch {
    return null;
  }
}

// Email the client their summary (+ pay link if one exists). Office-initiated.
export async function sendEnquiryEmail(
  enquiryId: string,
): Promise<{ ok: boolean; sent_to: string }> {
  return callEdge("enquiry-email", { enquiry_id: enquiryId });
}

// Turn the enquiry into a real venue booking (table/pool/golf/private_hire).
// Creates the reservation (blocks the slot), links + confirms the enquiry, and
// optionally makes a Stripe pay link stamped on the enquiry.
export type NewBooking = {
  kind: "table" | "pool" | "golf" | "private_hire";
  reservation_date: string;
  start_time: string;
  duration_minutes?: number;
  party_size: number;
  amount_pence?: number;
};
export async function createEnquiryBooking(
  enquiryId: string,
  b: NewBooking,
): Promise<{ reservation_id: string; pay_url: string; amount_pence: number; warning?: string }> {
  return callEdge("enquiry-booking", { enquiry_id: enquiryId, ...b });
}

// Email the customer the No Dice confirmation + pay button for a pool/table
// reservation — the same send-pool-confirmation Edge Function the bar-
// reservations "Email the customer the pay link now" tick uses.
export async function emailPoolConfirmation(
  reservationId: string,
): Promise<void> {
  await callEdge("send-pool-confirmation", {
    reservation_id: reservationId,
    include_notes: false,
  });
}

// Send a free-text reply to the client from the CRM. Emails them (from
// info@nodice.bar) and logs it on the thread as an 'out' message.
export async function sendEnquiryReply(
  enquiryId: string,
  body: string,
  subject?: string,
  htmlBody?: string,
): Promise<{ ok: boolean; sent_to: string; subject: string }> {
  return callEdge("enquiry-reply", {
    enquiry_id: enquiryId,
    body,
    subject,
    html_body: htmlBody,
  });
}

// Clear an enquiry's email out of the Gmail inbox (mark read + archive, never
// trash). Best-effort: silently does nothing if the enquiry had no Gmail origin
// or the Gmail web app isn't set up. Call on archive/delete.
export async function tidyEnquiryGmail(
  enquiryId: string,
): Promise<{ ok: boolean; skipped?: string }> {
  return callEdge("enquiry-gmail-tidy", { enquiry_id: enquiryId });
}

// Move an enquiry's whole email thread to the Gmail BIN (recoverable there for
// 30 days). Used by Delete — a stronger action than archive, which only tidies
// the email out of the inbox. Best-effort, same as tidy.
export async function trashEnquiryGmail(
  enquiryId: string,
): Promise<{ ok: boolean; skipped?: string }> {
  return callEdge("enquiry-gmail-tidy", { enquiry_id: enquiryId, trash: true });
}

// Ask Claude to draft the next reply from the conversation so far + the AI
// knowledge/FAQ. Returns the draft text — office reviews/edits before sending.
export async function draftEnquiryReply(
  enquiryId: string,
): Promise<{ draft: string }> {
  return callEdge("enquiry-ai-draft", { enquiry_id: enquiryId });
}

// The editable AI knowledge/FAQ the draft function reads. Stored in crm_settings
// (key/value). Office can edit it in the CRM so the AI's answers stay accurate.
export async function loadAiKnowledge(): Promise<string> {
  const db = supabase();
  const { data } = await db
    .from("crm_settings")
    .select("value")
    .eq("key", "ai_faq")
    .maybeSingle();
  return (data?.value as string) ?? "";
}
export async function saveAiKnowledge(value: string): Promise<void> {
  const db = supabase();
  const { error } = await db
    .from("crm_settings")
    .upsert({ key: "ai_faq", value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

// The email signature (HTML) appended to replies from the compose window.
// Gmail's API send does NOT auto-add the account signature, so we supply it.
// Editable by the office in the CRM (Signature editor).
export async function loadEmailSignature(): Promise<string> {
  const db = supabase();
  const { data } = await db
    .from("crm_settings")
    .select("value")
    .eq("key", "email_signature")
    .maybeSingle();
  return (data?.value as string) ?? "";
}
export async function saveEmailSignature(value: string): Promise<void> {
  const db = supabase();
  const { error } = await db
    .from("crm_settings")
    .upsert({ key: "email_signature", value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

// Per-staff signature. The sign-off NAME changes with who's logged in (Leonie,
// Elliot, Reese…); the title is the same for everyone (Bookings Manager); the
// footer (address, Events & Deals links, logo) is shared. All editable.
export type SignatureConfig = {
  footer: string; // shared HTML block below the name/title
  title: string; // e.g. "Bookings Manager"
  names: Record<string, string>; // lowercased login email → full name
};

export async function loadSignatureConfig(): Promise<SignatureConfig> {
  const db = supabase();
  const { data } = await db
    .from("crm_settings")
    .select("key, value")
    .in("key", ["signature_footer", "signature_title", "signature_names"]);
  const by: Record<string, string> = {};
  for (const r of (data ?? []) as { key: string; value: string }[]) by[r.key] = r.value;
  let names: Record<string, string> = {};
  try {
    const parsed = JSON.parse(by.signature_names || "{}");
    if (parsed && typeof parsed === "object") {
      for (const k of Object.keys(parsed)) {
        if (typeof parsed[k] === "string") names[k.toLowerCase()] = parsed[k];
      }
    }
  } catch { names = {}; }
  return {
    footer: by.signature_footer ?? "",
    title: by.signature_title || "Bookings Manager",
    names,
  };
}

export async function saveSignatureConfig(cfg: SignatureConfig): Promise<void> {
  const db = supabase();
  const rows = [
    { key: "signature_footer", value: cfg.footer },
    { key: "signature_title", value: cfg.title },
    { key: "signature_names", value: JSON.stringify(cfg.names) },
  ].map((r) => ({ ...r, updated_at: new Date().toISOString() }));
  const { error } = await db.from("crm_settings").upsert(rows, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

// The email of the currently signed-in admin user (from Supabase Auth), lowercased.
export async function currentUserEmail(): Promise<string> {
  try {
    const { data } = await supabase().auth.getUser();
    return (data.user?.email ?? "").toLowerCase();
  } catch {
    return "";
  }
}

function esc(s: string): string {
  return (s || "").replace(/[&<>]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;",
  );
}

// Build the signature HTML for a given login email from the config.
export function buildSignature(email: string, cfg: SignatureConfig): string {
  const name = cfg.names[(email || "").toLowerCase()] || "The No Dice Team";
  const titleLine = cfg.title ? `<br>${esc(cfg.title)}` : "";
  return `<p>--</p><p><strong>${esc(name)}</strong>${titleLine}</p>${cfg.footer || ""}`;
}

// Convenience: the signature for whoever is logged in right now.
export async function loadMySignature(): Promise<string> {
  const [email, cfg] = await Promise.all([currentUserEmail(), loadSignatureConfig()]);
  return buildSignature(email, cfg);
}

// Quick links = one-tap hyperlink buttons in the compose window (Book a table,
// Menu, Events…). Stored as a JSON array in crm_settings.quick_links; the
// office edits the list (label + url) in the CRM.
export type QuickLink = { label: string; url: string };
export async function loadQuickLinks(): Promise<QuickLink[]> {
  const db = supabase();
  const { data } = await db
    .from("crm_settings")
    .select("value")
    .eq("key", "quick_links")
    .maybeSingle();
  try {
    const arr = JSON.parse((data?.value as string) || "[]");
    return Array.isArray(arr)
      ? arr.filter((x) => x && typeof x.label === "string" && typeof x.url === "string")
      : [];
  } catch {
    return [];
  }
}
export async function saveQuickLinks(links: QuickLink[]): Promise<void> {
  const db = supabase();
  const { error } = await db
    .from("crm_settings")
    .upsert(
      { key: "quick_links", value: JSON.stringify(links), updated_at: new Date().toISOString() },
      { onConflict: "key" },
    );
  if (error) throw new Error(error.message);
}

// Manually settle an enquiry — "bar" = paid in person, "comp" = free. Stamps
// paid_at, settles the linked booking (paid for bar, stays confirmed for comp),
// and logs a note so there's a record of how it was settled.
export async function markEnquiryPaid(
  enquiry: Enquiry,
  method: "bar" | "comp" = "bar",
): Promise<void> {
  const db = supabase();
  const now = new Date().toISOString();
  const { error } = await db
    .from("enquiries")
    .update({ paid_at: now })
    .eq("id", enquiry.id);
  if (error) throw error;
  if (enquiry.linked_kind === "booking" && enquiry.linked_id) {
    await db
      .from("bar_reservations")
      .update(
        method === "comp"
          ? { notes: "Comped (free) via CRM" }
          : { status: "paid", paid_at: now },
      )
      .eq("id", enquiry.linked_id)
      .then(() => {}, () => {});
  }
  await db
    .from("enquiry_messages")
    .insert({
      enquiry_id: enquiry.id,
      direction: "note",
      channel: "note",
      subject: "",
      body: method === "comp" ? "Comped — free (no payment)" : "Marked paid — at bar / in person",
    })
    .then(() => {}, () => {});
}

export async function addEnquiryMessage(
  m: Omit<EnquiryMessage, "id" | "created_at">,
): Promise<EnquiryMessage> {
  const { data, error } = await supabase()
    .from("enquiry_messages")
    .insert(m)
    .select("id, enquiry_id, direction, channel, subject, body, created_at")
    .single();
  if (error) throw error;
  return data as EnquiryMessage;
}
