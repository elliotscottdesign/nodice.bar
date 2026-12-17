// =============================================================
// create-table-reservation — free /book/table reservations
// =============================================================
// POST /functions/v1/create-table-reservation
// Body (full reservation data — no row exists yet on the client side):
//   {
//     reservation_date: "YYYY-MM-DD",
//     start_time: "HH:MM",
//     duration_minutes: number,
//     party_size: number,
//     resource_count: number,
//     name: string,
//     email: string,
//     phone?: string | null,
//     notes?: string | null,
//     heard_from?: string | null,
//     marketing_opt_in?: boolean
//   }
//
// Flow:
//   1. Validate the body server-side.
//   2. Confirm the "table" product is enabled (admin kill-switch).
//   3. INSERT the bar_reservations row using the service_role key.
//   4. Return { reservation_id }.
//
// Free booking — no Stripe involved. status defaults to 'pending'
// in the DB and the founder confirms in /admin/bar-reservations.
//
// Why this shape:
//   The customer-site browser holds only the anon key. With RLS
//   enabled on bar_reservations (the secure config), anon cannot
//   insert directly. So the insert lives here, where the
//   service_role key bypasses RLS server-side.
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};
function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      ...corsHeaders,
      "content-type": "application/json",
      ...(init.headers || {}),
    },
  });
}
function handlePreflight(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  return null;
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;

type TableBookingInput = {
  reservation_date: string;
  start_time: string;
  duration_minutes: number;
  party_size: number;
  resource_count: number;
  name: string;
  email: string;
  phone?: string | null;
  notes?: string | null;
  heard_from?: string | null;
  marketing_opt_in?: boolean;
};

// =============================================================
// Same-day booking cutoff (founder rule, 9 Oct 2026) — online table
// booking closes one hour before we open that day. Mirrors the
// /book/table form so a crafted request can't slip a late booking past.
// =============================================================
const BOOKING_CLOSE_LEAD_MIN = 60;

// =============================================================
// Same-day HARD 3pm cutoff (founder rule, 14 Nov 2026) — online table
// booking for a date closes at 15:00 Europe/London on that date, flat,
// regardless of opening time. Up to 2:59pm today is still bookable; from
// 3:00pm today drops off (future days unaffected). Stricter than, and
// additive to, the 1-hour-before-open lead rule — whichever hits first
// closes the day. Mirrors /book/table so a crafted request can't slip a
// late booking past. CUSTOMER path only — staff/office add-a-booking
// writes directly to bar_reservations and never runs through this fn.
// =============================================================
const TABLE_SAME_DAY_CUTOFF_MIN = 15 * 60; // 15:00

// =============================================================
// Minimum lead time (founder rule, 14 Nov 2026) — the chosen arrival slot
// must be at least 3 hours ahead of now (Europe/London), on ANY day, not
// just same-day. Applies alongside the 3pm cutoff — whichever is stricter
// wins. Mirrors the greyed-out slots on /book/table. CUSTOMER path only.
// =============================================================
const TABLE_MIN_LEAD_MIN = 180; // 3 hours

// =============================================================
// Capacity gate (founder rule, 10 Dec 2026)
// =============================================================
//   MAX_PARTY_SIZE  — biggest single table group we take ONLINE (founder
//                     2026-11-20: ONE number everywhere = 12). The hero
//                     widget and /book/table both cap at this, and we
//                     enforce it here so a crafted request can't beat it.
//                     Groups over 12 are the email-the-office path, not an
//                     online booking.
//   MAX_CONCURRENT_SEATED — how many people we'll seat AT ANY ONE TIME.
//                     Replaces the old per-DAY 60-cover cap: we now count
//                     every OVERLAPPING table booking (website + office/
//                     CRM) and refuse a slot that would push the room past
//                     22 seated at once. 2-hour windows (founder 10 Dec).
//   HOLD_TTL_MIN    — a new online booking is a provisional HOLD until the
//                     customer saves a £10/head card; it counts toward the
//                     cap for this many minutes, then auto-releases.
const MAX_PARTY_SIZE = 12;
const MAX_CONCURRENT_SEATED = 22;
const HOLD_TTL_MIN = 20;

// =============================================================
// "Book a Base" — Friday & Saturday nights (founder rule, 13 Dec 2026)
// =============================================================
// On busy Fri/Sat nights the floor converts to the "spaces / bases" layout at
// 7pm (founder, 15 Dec 2026). From then a booking is a BASE: two tables with
// under-seat storage and seating for SIX, held for the WHOLE NIGHT. Groups can
// be any size — we seat 6, the rest are welcome standing. There are BASE_COUNT
// bases, so the cap is a COUNT of bases (not a seat total): once all 5 are
// taken it's full.
//
// BEFORE 7pm on Fri/Sat the floor is still normal tables (22-seat cap, 2-hour
// windows) — so a customer can still book an early table, latest START 5pm
// (2 hours before the 7pm switch, so a 2-hour table ends right as bases begin).
// Sun–Thu are unchanged.
const BASE_COUNT = 5; // bases bookable per Fri/Sat night (5 × 2 tables)
const BASE_START = "19:00"; // 7pm — the floor goes to bases; a base is the whole night
const BASE_DURATION_MIN = 300; // nominal 7pm→midnight; a base runs till close
const BASE_LAST_TABLE_START = "17:00"; // Fri/Sat: last early-table start is 5pm
function isBaseNight(iso: string): boolean {
  const d = dayOfWeekUtc(iso);
  return d === 5 || d === 6; // Friday or Saturday
}

// Shown when a slot (or every base) is full (founder copy, 10 Dec 2026).
const FULL_MESSAGE =
  "Sadly we are full at this time but you are welcome to come and take standing space at the bar or share the room with our other customers.";

function timeToMin(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}
function dayOfWeekUtc(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}
function londonNowParts(now = new Date()): { iso: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  let hour = parseInt(parts.hour, 10);
  if (hour === 24) hour = 0;
  return {
    iso: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + parseInt(parts.minute, 10),
  };
}
async function bookingCutoffError(
  productId: string,
  isoDate: string,
): Promise<string | null> {
  let openMin: number | null = null;
  const { data: ovr } = await db
    .from("bookable_date_overrides")
    .select("closed, open_time")
    .eq("product_id", productId)
    .eq("date", isoDate)
    .maybeSingle();
  if (ovr) {
    if (ovr.closed) return "We're closed on that day — walk in and we'll sort you out.";
    if (ovr.open_time) openMin = timeToMin(ovr.open_time);
  }
  if (openMin === null) {
    const dow = dayOfWeekUtc(isoDate);
    const { data: hours } = await db
      .from("bookable_hours")
      .select("open_time")
      .eq("product_id", productId)
      .eq("day_of_week", dow);
    if (!hours || hours.length === 0) {
      return "We don't take online bookings on that day — just walk in.";
    }
    openMin = Math.min(
      ...(hours as { open_time: string }[]).map((h) => timeToMin(h.open_time)),
    );
  }
  const { iso: todayIso, minutes: nowMin } = londonNowParts();
  if (isoDate < todayIso) return "That date has passed.";
  if (isoDate === todayIso && nowMin >= openMin - BOOKING_CLOSE_LEAD_MIN) {
    return "Online booking for today has closed — we stop one hour before we open. Just walk in and ask at the bar.";
  }
  return null;
}

function validate(body: Partial<TableBookingInput>): {
  ok: true;
  input: TableBookingInput;
} | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Body must be a JSON object" };
  }
  if (!body.reservation_date || !DATE_RE.test(body.reservation_date)) {
    return { ok: false, error: "reservation_date must be YYYY-MM-DD" };
  }
  if (!body.start_time || !TIME_RE.test(body.start_time)) {
    return { ok: false, error: "start_time must be HH:MM" };
  }
  if (
    typeof body.duration_minutes !== "number" ||
    body.duration_minutes <= 0 ||
    body.duration_minutes > 600
  ) {
    return { ok: false, error: "duration_minutes must be a positive number" };
  }
  if (
    typeof body.party_size !== "number" ||
    body.party_size <= 0 ||
    body.party_size > MAX_PARTY_SIZE
  ) {
    return {
      ok: false,
      error:
        `For groups over ${MAX_PARTY_SIZE} we'll sort you out personally — drop us a line at info@nodice.bar or ask about private hire.`,
    };
  }
  if (
    typeof body.resource_count !== "number" ||
    body.resource_count <= 0 ||
    body.resource_count > 10
  ) {
    return { ok: false, error: "resource_count must be 1-10" };
  }
  if (!body.name || typeof body.name !== "string" || body.name.trim().length < 2) {
    return { ok: false, error: "name is required" };
  }
  if (!body.email || typeof body.email !== "string" || !EMAIL_RE.test(body.email)) {
    return { ok: false, error: "valid email is required" };
  }
  return {
    ok: true,
    input: {
      reservation_date: body.reservation_date,
      start_time: body.start_time,
      duration_minutes: body.duration_minutes,
      party_size: body.party_size,
      resource_count: body.resource_count,
      name: body.name.trim(),
      email: body.email.trim(),
      phone: typeof body.phone === "string" ? body.phone.trim() || null : null,
      notes: typeof body.notes === "string" ? body.notes.trim() || null : null,
      heard_from:
        typeof body.heard_from === "string" ? body.heard_from.trim() || null : null,
      marketing_opt_in: !!body.marketing_opt_in,
    },
  };
}

Deno.serve(async (req) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;
  if (req.method !== "POST") {
    return jsonResponse({ error: "POST only" }, { status: 405 });
  }

  let raw: Partial<TableBookingInput>;
  try {
    raw = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  const v = validate(raw);
  if (!v.ok) return jsonResponse({ error: v.error }, { status: 400 });
  const input = v.input;

  // Fri/Sat (founder 13 Dec 2026, revised 15 Dec 2026). The floor converts to
  // bases at 7pm. The SERVER, not the client, decides which side of 7pm a
  // booking falls on — so a crafted request can't dodge it, and office/CRM
  // Fri/Sat bookings follow the same rule:
  //   • start at/after 7pm → a BASE: normalise to the whole-night shape
  //     (7pm, two tables, 5-base cap). party_size stays (the group's rough
  //     headcount) — seating is 6, charged as £60.
  //   • start before 7pm → a normal early table (22-seat cap, 2-hour window),
  //     but the latest start is 5pm so it ends as bases begin. A crafted start
  //     between 5pm and 7pm is refused (no table fits, bases aren't open yet).
  const baseNight = isBaseNight(input.reservation_date);
  const isBaseBooking = baseNight && timeToMin(input.start_time) >= timeToMin(BASE_START);
  if (isBaseBooking) {
    input.start_time = BASE_START;
    input.duration_minutes = BASE_DURATION_MIN;
    input.resource_count = 2; // a base is two tables
  } else if (baseNight && timeToMin(input.start_time) > timeToMin(BASE_LAST_TABLE_START)) {
    return jsonResponse(
      {
        error:
          "On Friday & Saturday the last table starts at 5pm — after that the floor becomes whole-night bases from 7pm.",
      },
      { status: 423 },
    );
  }

  // Master kill-switch — admin flips this in /admin/products/table.
  const { data: product } = await db
    .from("bookable_products")
    .select("enabled, closed_message")
    .eq("id", "table")
    .maybeSingle();
  if (product && product.enabled === false) {
    return jsonResponse(
      {
        error:
          product.closed_message ||
          "Table reservations are temporarily paused. DM us on Instagram if it's urgent.",
      },
      { status: 423 },
    );
  }

  // Same-day cutoff: online table booking closes one hour before we
  // open (founder rule 9 Oct 2026) — mirrors /book/table so a crafted
  // late request can't slip through.
  const cutoffErr = await bookingCutoffError("table", input.reservation_date);
  if (cutoffErr) return jsonResponse({ error: cutoffErr }, { status: 423 });

  // Same-day HARD 3pm cutoff (founder rule 14 Nov 2026) — once the London
  // wall-clock is at/after 3pm, today is no longer bookable online. Future
  // dates are never closed by this; past dates are already caught above.
  // This edge fn is the PUBLIC endpoint — the CRM/admin add-a-booking path
  // writes bar_reservations directly and never comes through here, so the
  // cutoffs below are a hard customer stop with no bypass flag (an override
  // param on a public endpoint would just be a hole). Staff override lives
  // in the CRM's own write path.
  {
    const { iso: todayIso, minutes: nowMin } = londonNowParts();
    if (
      input.reservation_date === todayIso &&
      nowMin >= TABLE_SAME_DAY_CUTOFF_MIN
    ) {
      return jsonResponse(
        {
          error:
            "Online table bookings for today are closed — pop in and we'll seat you if we can.",
        },
        { status: 423 },
      );
    }

    // Minimum 3-hour lead time (founder rule 14 Nov 2026) — the chosen
    // arrival slot must be at least TABLE_MIN_LEAD_MIN ahead of now, any
    // day. Mirrors the greyed-out slots on /book/table. Day-boundary-safe
    // via a whole-day offset so a next-day early slot isn't falsely blocked.
    const dayDiff = Math.round(
      (Date.parse(`${input.reservation_date}T00:00:00Z`) -
        Date.parse(`${todayIso}T00:00:00Z`)) /
        86_400_000,
    );
    const slotMinutesFromNow =
      dayDiff * 1440 + timeToMin(input.start_time) - nowMin;
    if (slotMinutesFromNow < TABLE_MIN_LEAD_MIN) {
      return jsonResponse(
        {
          error:
            "That time's too soon — online table bookings need at least 3 hours' notice. Pick a later slot, or pop in and ask at the bar.",
        },
        { status: 423 },
      );
    }
  }

  // ---------------------------------------------------------
  // Blocking-event check — match the client-side rule on /book/table.
  // If a World Cup match or food residency is on for this date with
  // blocks_table_bookings=true, the booking's [start_time,
  // start_time+duration_minutes) must END by 2 hours before the
  // event's start_time, or we reject. Stops anyone bypassing the
  // greyed-out slot grid by crafting a direct POST.
  // ---------------------------------------------------------
  const { data: blockers, error: blockersErr } = await db
    .from("events")
    .select("id, name, start_time, blocks_table_bookings")
    .eq("event_date", input.reservation_date)
    .eq("blocks_table_bookings", true);
  if (blockersErr) {
    return jsonResponse(
      { error: `Blocking-event lookup failed: ${blockersErr.message}` },
      { status: 500 },
    );
  }
  if (blockers && blockers.length > 0) {
    // Earliest-starting blocker. start_time-less blockers come last
    // and trigger a full-day refusal (we can't compute a cutoff).
    const sorted = [...blockers].sort((a, b) => {
      if (!a.start_time && !b.start_time) return 0;
      if (!a.start_time) return 1;
      if (!b.start_time) return -1;
      return String(a.start_time).localeCompare(String(b.start_time));
    });
    const earliest = sorted[0];
    if (!earliest.start_time) {
      return jsonResponse(
        {
          error:
            `Tables are fully booked on this date — ${earliest.name}. Pick a different night.`,
        },
        { status: 409 },
      );
    }
    const [eh, em] = String(earliest.start_time).split(":").map((s) => parseInt(s, 10));
    const eventMin = eh * 60 + (em || 0);
    const cutoffMin = eventMin - 120; // 2-hour lead time
    const [bh, bm] = input.start_time.split(":").map((s) => parseInt(s, 10));
    const bookingStart = bh * 60 + (bm || 0);
    const bookingEnd = bookingStart + input.duration_minutes;
    if (bookingEnd > cutoffMin) {
      const cutoffH = Math.floor(cutoffMin / 60);
      const cutoffM = cutoffMin % 60;
      return jsonResponse(
        {
          error:
            `That slot runs into ${earliest.name}. Last seating ends by ${String(cutoffH).padStart(2, "0")}:${String(cutoffM).padStart(2, "0")} on this date.`,
        },
        { status: 409 },
      );
    }
  }

  // ---------------------------------------------------------
  // Concurrent seated-capacity gate (founder rule, 10 Dec 2026).
  // Replaces the old per-DAY 60-cover cap. We seat at most
  // MAX_CONCURRENT_SEATED people AT ANY ONE TIME, counting every
  // OVERLAPPING table booking on this date — website AND office/CRM
  // (both live in bar_reservations). A booking occupies
  // [start, start+duration). The peak inside the new window occurs at
  // an interval-start point, so we test the new start plus every
  // existing start that lands inside the new window — exact and cheap.
  //
  // What counts toward a seat: confirmed/paid rows, PLUS live
  // provisional holds (status='pending', hold_status='link_sent',
  // deposit_hold_expires_at > now) — so two people can't grab the last
  // seats at once while each is still saving a card. Expired holds stop
  // counting (lazy release, swept below).
  // ---------------------------------------------------------
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Lazy sweep: retire provisional holds whose save-a-card window lapsed,
  // so stale rows neither block seats nor clutter the office. Only our own
  // holds (hold_status='link_sent' with an expiry) — never office pendings
  // (hold_status null) or confirmed rows (expiry null, never matches .lt).
  await db
    .from("bar_reservations")
    .update({ status: "cancelled", hold_status: "cancelled", cancelled_at: nowIso })
    .eq("kind", "table")
    .eq("status", "pending")
    .eq("hold_status", "link_sent")
    .lt("deposit_hold_expires_at", nowIso);

  const { data: sameDay, error: capErr } = await db
    .from("bar_reservations")
    .select(
      "start_time, duration_minutes, party_size, status, hold_status, deposit_hold_expires_at",
    )
    .eq("reservation_date", input.reservation_date)
    .eq("kind", "table")
    .in("status", ["confirmed", "paid", "pending"]);
  if (capErr) {
    return jsonResponse(
      { error: `Capacity lookup failed: ${capErr.message}` },
      { status: 500 },
    );
  }

  const liveRows = (sameDay ?? []).filter(
    (row) =>
      row.status === "confirmed" ||
      row.status === "paid" ||
      (row.status === "pending" &&
        row.hold_status === "link_sent" &&
        !!row.deposit_hold_expires_at &&
        Date.parse(String(row.deposit_hold_expires_at)) > nowMs),
  );

  // A live row is a BASE when it starts at/after the 7pm switch on a base
  // night; everything else is an early/normal seated table. The two caps are
  // separate: bases count against the 5-base cap, early tables against the
  // 22-seat cap. They never overlap in time (early tables end by 7pm).
  const baseStartMin = timeToMin(BASE_START);
  const isBaseRow = (row: { start_time: string | null }) =>
    baseNight && !!row.start_time && timeToMin(String(row.start_time)) >= baseStartMin;

  if (isBaseBooking) {
    // Fri/Sat from 7pm: each live BASE is one base, whatever its party size.
    // Cap is a count of bases, not a seat total. Office/CRM Fri/Sat base
    // bookings sit in the same pool, so they count too. Early tables (before
    // 7pm) are a different layout and don't count here.
    const liveBases = liveRows.filter(isBaseRow);
    if (liveBases.length >= BASE_COUNT) {
      return jsonResponse({ error: FULL_MESSAGE, full: true }, { status: 409 });
    }
  } else {
    // Sun–Thu (and Fri/Sat BEFORE 7pm): 22 seated at any one time across
    // overlapping 2-hour windows. The peak inside the new window is at an
    // interval-start point, so we test the new start plus every existing
    // start that lands inside it. Bases don't count (separate layout).
    type Seg = { s: number; e: number; p: number };
    const segs: Seg[] = [];
    for (const row of liveRows) {
      if (!row.start_time || isBaseRow(row)) continue;
      const s = timeToMin(String(row.start_time));
      const dur = Number(row.duration_minutes) || 120;
      segs.push({ s, e: s + dur, p: Number(row.party_size) || 0 });
    }
    const newStart = timeToMin(input.start_time);
    const newEnd = newStart + input.duration_minutes;
    const points = [
      newStart,
      ...segs.map((g) => g.s).filter((s) => s > newStart && s < newEnd),
    ];
    let peakSeated = 0;
    for (const pt of points) {
      let seated = 0;
      for (const g of segs) if (g.s <= pt && g.e > pt) seated += g.p;
      if (seated > peakSeated) peakSeated = seated;
    }
    if (peakSeated + input.party_size > MAX_CONCURRENT_SEATED) {
      return jsonResponse({ error: FULL_MESSAGE, full: true }, { status: 409 });
    }
  }

  // ---------------------------------------------------------
  // Strict no-show deposit (founder rule, 10 Dec 2026): we do NOT
  // confirm a table until the customer has saved a £10/head card. Create
  // the row as a provisional HOLD (status='pending', hold_status=
  // 'link_sent') that counts toward the cap for HOLD_TTL_MIN minutes
  // while they save a card on /deposit; deposit-confirm flips it to
  // 'confirmed'. No email goes out here — the confirmation + founder
  // alert fire from deposit-confirm when the card is saved, so an
  // abandoned hold never emails a "table's locked in".
  // ---------------------------------------------------------
  const holdExpires = new Date(nowMs + HOLD_TTL_MIN * 60_000).toISOString();
  const { data: r, error: insertErr } = await db
    .from("bar_reservations")
    .insert({
      kind: "table",
      reservation_date: input.reservation_date,
      start_time: input.start_time,
      duration_minutes: input.duration_minutes,
      party_size: input.party_size,
      resource_count: input.resource_count,
      name: input.name,
      email: input.email,
      phone: input.phone,
      notes: input.notes,
      heard_from: input.heard_from,
      marketing_opt_in: input.marketing_opt_in,
      status: "pending",
      hold_status: "link_sent",
      deposit_hold_expires_at: holdExpires,
    })
    .select("id")
    .single();
  if (insertErr || !r) {
    return jsonResponse(
      {
        error: `Failed to save reservation: ${
          insertErr?.message ?? "unknown error"
        }`,
      },
      { status: 500 },
    );
  }

  return jsonResponse({
    reservation_id: r.id,
    status: "hold",
    deposit_required: true,
  });
});
