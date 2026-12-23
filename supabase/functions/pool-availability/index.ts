// =============================================================
// /functions/v1/pool-availability
// =============================================================
// Read-only companion to pool-checkout. The public /book/pool page
// cannot read bar_reservations directly (anon has INSERT only, no
// SELECT — customer names/emails must never reach the browser). This
// function runs with the service_role key and returns ONLY what the
// slot grid needs to grey out full times: the pool-table capacity and
// a privacy-safe list of the day's active bookings (start_time,
// duration_minutes, resource_count — no name, email, phone or notes).
//
// The frontend then mirrors the exact same overlap/capacity maths that
// pool-checkout enforces at payment, so a slot that WOULD be rejected
// at checkout is shown locked up front instead of failing after the
// customer has filled in the whole form.
//
// GET  /pool-availability?date=YYYY-MM-DD
// POST /pool-availability   { "date": "YYYY-MM-DD" }
//   → { capacity: number, bookings: [{ start_time, duration_minutes,
//       resource_count }] }
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// Same fallback chain as pool-checkout: bookable_products.capacity,
// then POOL_TABLE_COUNT env, then a hardcoded 4. Keeping these in
// lockstep is what makes the greyed-out grid match the checkout guard.
const HARDCODED_POOL_TABLES = 4;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  let date = "";
  try {
    if (req.method === "GET") {
      date = new URL(req.url).searchParams.get("date") ?? "";
    } else if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      date = typeof body?.date === "string" ? body.date : "";
    } else {
      return jsonResponse({ error: "Method not allowed" }, { status: 405 });
    }
  } catch {
    date = "";
  }

  if (!DATE_RE.test(date)) {
    return jsonResponse(
      { error: "Pass a date as YYYY-MM-DD." },
      { status: 400 },
    );
  }

  // Capacity (number of pool tables bookable online at once).
  const { data: product } = await db
    .from("bookable_products")
    .select("capacity")
    .eq("id", "pool")
    .maybeSingle();

  const envCount = parseInt(Deno.env.get("POOL_TABLE_COUNT") ?? "", 10);
  const capacity =
    (product && (product as { capacity?: number }).capacity) ||
    (Number.isFinite(envCount) && envCount > 0 ? envCount : HARDCODED_POOL_TABLES);

  // Active bookings on the date — SAME status filter as the checkout
  // capacity guard. No PII columns selected.
  const { data: rows, error } = await db
    .from("bar_reservations")
    .select("start_time, duration_minutes, resource_count")
    .eq("kind", "pool")
    .eq("reservation_date", date)
    .in("status", ["pending", "paid", "confirmed"]);

  if (error) {
    return jsonResponse(
      { error: `Availability lookup failed: ${error.message}` },
      { status: 500 },
    );
  }

  const bookings = (rows ?? []).map((r) => ({
    start_time: String(r.start_time),
    duration_minutes: r.duration_minutes ?? 0,
    resource_count: r.resource_count ?? 1,
  }));

  // Event pauses — a POOL event flagged blocks_pool_bookings closes the
  // tables online for its window (e.g. a cue queue night using both
  // tables). Inject each as a synthetic FULL-capacity booking so the
  // grid greys out exactly those minutes, with no change to the
  // frontend's overlap maths. Window = pool_block_start/end, falling
  // back to the listed hours, then 4h from the start when no end is set.
  const { data: pauseEvents } = await db
    .from("events")
    .select("start_time, end_time, pool_block_start, pool_block_end, pool_block_tables")
    .eq("blocks_pool_bookings", true)
    .eq("event_date", date);
  // The venue has two pool tables; online booking offers `capacity` of them
  // (the rest held back for walk-ins). An event reserves pool_block_tables of
  // the two (null = both, the old behaviour). It only eats into ONLINE stock
  // once it takes more than the walk-in reserve — so a 1-table night (Killer)
  // leaves the online table bookable, a both-tables night closes it.
  const TOTAL_POOL_TABLES = 2;
  const walkInReserve = Math.max(0, TOTAL_POOL_TABLES - capacity);
  for (const e of pauseEvents ?? []) {
    const ev = e as {
      start_time?: string | null;
      end_time?: string | null;
      pool_block_start?: string | null;
      pool_block_end?: string | null;
      pool_block_tables?: number | null;
    };
    const rawStart = ev.pool_block_start || ev.start_time;
    if (!rawStart) continue;
    const hhmm = String(rawStart).slice(0, 5);
    const [sh, sm] = hhmm.split(":").map((s) => parseInt(s, 10));
    if (Number.isNaN(sh)) continue;
    const startMin = sh * 60 + (sm || 0);
    const rawEnd = ev.pool_block_end || ev.end_time;
    let endMin = startMin + 240;
    if (rawEnd) {
      const [eh, em] = String(rawEnd).slice(0, 5).split(":").map((s) => parseInt(s, 10));
      if (!Number.isNaN(eh)) endMin = eh * 60 + (em || 0);
    }
    const dur = endMin - startMin;
    if (dur <= 0) continue;
    const blockTables = ev.pool_block_tables == null ? TOTAL_POOL_TABLES : ev.pool_block_tables;
    const blockedOnline = Math.max(0, Math.min(capacity, blockTables - walkInReserve));
    if (blockedOnline <= 0) continue; // event lives on the walk-in table(s); online stays open
    bookings.push({
      start_time: hhmm,
      duration_minutes: dur,
      resource_count: blockedOnline,
    });
  }

  return jsonResponse({ capacity, bookings });
});
