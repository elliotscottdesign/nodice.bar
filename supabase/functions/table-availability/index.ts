// =============================================================
// table-availability — per-slot seated-capacity for /book/table
// =============================================================
// POST /functions/v1/table-availability
// Body: {
//   reservation_date: "YYYY-MM-DD",
//   duration_minutes: number,          // the booking length (2h = 120)
//   party_size: number,                // how many seats this group needs
//   slots: ["HH:MM", ...]              // candidate start times to test
// }
//
// For each candidate start we compute the PEAK number of people seated at
// any one time inside [start, start+duration), counting every overlapping
// TABLE booking on that date — website AND office/CRM (both live in
// bar_reservations) — then report whether this group still fits under the
// MAX_CONCURRENT_SEATED cap. Mirrors the authoritative gate in
// create-table-reservation so the slot grid greys out full times up front
// instead of only finding out on submit.
//
// Returns ONLY counts — no names, emails or any personal field — so it is
// safe to call with the public anon key. The deposit_token / Stripe ids
// never leave the row.
//
// What counts toward a seat: confirmed/paid rows, PLUS live provisional
// holds (status='pending', hold_status='link_sent', deposit_hold_expires_at
// > now). Expired holds are swept and stop counting.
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

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const MAX_CONCURRENT_SEATED = 22; // keep in step with create-table-reservation
// Fri/Sat "Book a Base": from 7pm the floor is 5 bases, counted as rows not
// seats. Before 7pm it's normal early tables (22-seat cap). Keep in step with
// create-table-reservation.
const BASE_COUNT = 5;
const BASE_START = "19:00"; // 7pm — bases from here; early tables are before it
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;

function timeToMin(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}
function isBaseNight(iso: string): boolean {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 5 || d === 6; // Friday or Saturday
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") return jsonResponse({ error: "POST only" }, { status: 405 });

  let body: {
    reservation_date?: string;
    duration_minutes?: number;
    party_size?: number;
    slots?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  const date = (body.reservation_date || "").trim();
  if (!DATE_RE.test(date)) {
    return jsonResponse({ error: "reservation_date must be YYYY-MM-DD" }, { status: 400 });
  }
  const duration =
    typeof body.duration_minutes === "number" && body.duration_minutes > 0
      ? Math.min(600, Math.floor(body.duration_minutes))
      : 120;
  const party =
    typeof body.party_size === "number" && body.party_size > 0
      ? Math.floor(body.party_size)
      : 1;
  const slots = Array.isArray(body.slots)
    ? (body.slots as unknown[])
        .filter((s): s is string => typeof s === "string" && TIME_RE.test(s))
        .slice(0, 64)
    : [];

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Lazy sweep of lapsed provisional holds (same rule as the booking fn).
  await db
    .from("bar_reservations")
    .update({ status: "cancelled", hold_status: "cancelled", cancelled_at: nowIso })
    .eq("kind", "table")
    .eq("status", "pending")
    .eq("hold_status", "link_sent")
    .lt("deposit_hold_expires_at", nowIso);

  const { data: rows, error } = await db
    .from("bar_reservations")
    .select(
      "start_time, duration_minutes, party_size, status, hold_status, deposit_hold_expires_at",
    )
    .eq("reservation_date", date)
    .eq("kind", "table")
    .in("status", ["confirmed", "paid", "pending"]);
  if (error) {
    return jsonResponse({ error: `Lookup failed: ${error.message}` }, { status: 500 });
  }

  const liveRows = (rows ?? []).filter(
    (row) =>
      row.status === "confirmed" ||
      row.status === "paid" ||
      (row.status === "pending" &&
        row.hold_status === "link_sent" &&
        !!row.deposit_hold_expires_at &&
        Date.parse(String(row.deposit_hold_expires_at)) > nowMs),
  );

  // A live row is a BASE when it starts at/after the 7pm switch on a base
  // night; everything else is an early seated table.
  const baseStartMin = timeToMin(BASE_START);
  const baseNight = isBaseNight(date);
  const isBaseRow = (row: { start_time: string | null }) =>
    baseNight && !!row.start_time && timeToMin(String(row.start_time)) >= baseStartMin;

  // Fri/Sat base availability: how many of the 5 bases are left (a count of
  // live BASE rows). Early tables don't count. Returned when no slot list is
  // asked for (the base card just needs the remaining count).
  if (baseNight && slots.length === 0) {
    const used = liveRows.filter(isBaseRow).length;
    const remaining = Math.max(0, BASE_COUNT - used);
    return jsonResponse({
      mode: "base",
      basesTotal: BASE_COUNT,
      remaining,
      full: remaining <= 0,
    });
  }

  // Per-slot seated capacity. On a base night this serves the early-table
  // grid (before 7pm); bases are a separate layout and don't count.
  type Seg = { s: number; e: number; p: number };
  const segs: Seg[] = [];
  for (const row of liveRows) {
    if (!row.start_time || isBaseRow(row)) continue;
    const s = timeToMin(String(row.start_time));
    const dur = Number(row.duration_minutes) || 120;
    segs.push({ s, e: s + dur, p: Number(row.party_size) || 0 });
  }

  function peakSeated(startMin: number): number {
    const endMin = startMin + duration;
    const points = [
      startMin,
      ...segs.map((g) => g.s).filter((s) => s > startMin && s < endMin),
    ];
    let peak = 0;
    for (const pt of points) {
      let seated = 0;
      for (const g of segs) if (g.s <= pt && g.e > pt) seated += g.p;
      if (seated > peak) peak = seated;
    }
    return peak;
  }

  const out = slots.map((time) => {
    const peak = peakSeated(timeToMin(time));
    const remaining = Math.max(0, MAX_CONCURRENT_SEATED - peak);
    return { time, seated: peak, remaining, full: remaining < party };
  });

  return jsonResponse({ mode: "slots", cap: MAX_CONCURRENT_SEATED, party, slots: out });
});
