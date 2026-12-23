// =============================================================
// pool-checkout — secure pool booking endpoint
// =============================================================
// POST /functions/v1/pool-checkout
// Body (full reservation data, no row exists yet on the client side):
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
//   2. Confirm the "pool" product is enabled (admin kill-switch).
//   3. Compute the fee from bookable_price_windows — never trusted
//      from the client.
//   4. Create a Stripe PaymentIntent for that total.
//   5. INSERT the bar_reservations row using the service_role key
//      with the intent_id and amount already stamped — single round-
//      trip, no follow-up UPDATE needed.
//   6. Return { reservation_id, client_secret }.
//
// Why this shape:
//   The customer-site browser holds only the anon key. With RLS
//   enabled on bar_reservations (the secure config), anon cannot
//   insert directly. So the insert lives here, where the
//   service_role key bypasses RLS server-side.
//
// stripe-webhook (separate function) handles
// payment_intent.succeeded — flips status='pending' → 'paid' and
// stamps paid_at.
// =============================================================

import Stripe from "https://esm.sh/stripe@17.4.0?target=denonext";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import { bookingFeePence } from "../_shared/bookingFee.ts";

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

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// =============================================================
// Pricing helpers — recompute the fee here so the browser can't
// pass a tampered amount.
// =============================================================
type PriceWindow = {
  days_of_week: number[];
  start_time: string;
  end_time: string;
  price_per_30min_pence: number;
  is_default: boolean;
  priority: number;
};

function timeToMin(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}

function dayOfWeekUtc(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

function pricePer30(
  windows: PriceWindow[],
  iso: string,
  slotMin: number,
): number {
  const dow = dayOfWeekUtc(iso);
  for (const w of windows) {
    if (!w.days_of_week.includes(dow)) continue;
    const ws = timeToMin(w.start_time);
    const we = timeToMin(w.end_time);
    if (slotMin < ws || slotMin >= we) continue;
    return w.price_per_30min_pence;
  }
  const def = windows.find((w) => w.is_default);
  return def ? def.price_per_30min_pence : 0;
}

async function feeForBookingFromConfig(
  productId: string,
  isoDate: string,
  startTime: string,
  durationMinutes: number,
): Promise<number> {
  const { data, error } = await db
    .from("bookable_price_windows")
    .select("*")
    .eq("product_id", productId)
    .order("priority", { ascending: false });
  if (error || !data) {
    // Fail-open to the legacy flat rate so a Supabase blip doesn't
    // break checkout — better than 500-ing the customer.
    return Math.ceil(durationMinutes / 30) * 600;
  }
  const windows = data as PriceWindow[];
  const startMin = timeToMin(startTime);
  const blocks = Math.ceil(durationMinutes / 30);
  let total = 0;
  for (let i = 0; i < blocks; i++) {
    total += pricePer30(windows, isoDate, startMin + i * 30);
  }
  return total;
}

// =============================================================
// Same-day booking cutoff (founder rule, 9 Oct 2026). Online booking
// for a date closes one hour before that date opens — mirrors the
// customer form so a crafted request can't slip a late booking past.
// Pool is also Saturday-closed via its hours (no Saturday row → no
// window → rejected here too).
// =============================================================
const BOOKING_CLOSE_LEAD_MIN = 60;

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

// Returns a customer-facing error string if online booking for `isoDate`
// is closed (day fully closed, or within an hour of opening / in the
// past), else null.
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
    return "Online booking for today has closed — we stop one hour before we open. Just walk in and grab a table at the bar.";
  }
  return null;
}

// =============================================================
// Input validation — the body is whatever the customer's browser
// posts, so we can't trust anything. Keep checks defensive but
// permissive enough that a normal happy-path booking sails through.
// =============================================================
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;

type PoolBookingInput = {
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

function validate(body: Partial<PoolBookingInput>): {
  ok: true;
  input: PoolBookingInput;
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
    body.party_size > 50
  ) {
    return { ok: false, error: "party_size must be 1-50" };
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
  if (!STRIPE_SECRET_KEY) {
    return jsonResponse(
      { error: "STRIPE_SECRET_KEY not configured" },
      { status: 500 },
    );
  }

  let raw: Partial<PoolBookingInput>;
  try {
    raw = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  const v = validate(raw);
  if (!v.ok) return jsonResponse({ error: v.error }, { status: 400 });
  const input = v.input;

  // Master kill-switch — admin flips this in /admin/products/pool.
  const { data: product } = await db
    .from("bookable_products")
    .select("enabled, closed_message, capacity")
    .eq("id", "pool")
    .maybeSingle();
  if (product && product.enabled === false) {
    return jsonResponse(
      {
        error:
          product.closed_message ||
          "Pool table bookings are temporarily paused. DM us on Instagram if it's urgent.",
      },
      { status: 423 },
    );
  }

  // Same-day cutoff: no online booking within an hour of opening (and
  // no Saturday pool, via its hours). Blocks a crafted late request.
  const cutoffErr = await bookingCutoffError("pool", input.reservation_date);
  if (cutoffErr) return jsonResponse({ error: cutoffErr }, { status: 423 });

  // ────────────────────────────────────────────────────────────
  // Per-customer daily cap — one email may hold at most 60 minutes of
  // pool per day (founder 20 Oct 2026, to stop one person block-booking
  // the whole evening across several checkouts). HARD BLOCK at checkout.
  //
  // Only SETTLED time counts (paid + confirmed) — abandoned / unpaid
  // attempts don't count against the customer (they get swept to
  // 'cancelled' by the pool-abandoned-hold-sweep cron anyway). Office
  // 'pending' sales holds are excluded too; this cap is about what a
  // customer has actually secured, online or at the venue.
  //
  // DESIGN NOTE: this is the first instance of a reusable "max minutes
  // per email per day" limit. The table + golf flows can adopt the same
  // block by copying this stanza with their own kind + cap.
  // ────────────────────────────────────────────────────────────
  const DAILY_POOL_MINUTES_CAP = 60;
  const { data: settledToday, error: capErr } = await db
    .from("bar_reservations")
    .select("email, duration_minutes")
    .eq("kind", "pool")
    .eq("reservation_date", input.reservation_date)
    .in("status", ["paid", "confirmed"]);
  if (capErr) {
    return jsonResponse(
      { error: `Daily-cap lookup failed: ${capErr.message}` },
      { status: 500 },
    );
  }
  const emailLc = input.email.trim().toLowerCase();
  const alreadyMinutes = (settledToday ?? [])
    .filter((r) => (r.email ?? "").trim().toLowerCase() === emailLc)
    .reduce((s, r) => s + (r.duration_minutes ?? 0), 0);
  if (alreadyMinutes + input.duration_minutes > DAILY_POOL_MINUTES_CAP) {
    const remaining = Math.max(0, DAILY_POOL_MINUTES_CAP - alreadyMinutes);
    return jsonResponse(
      {
        error:
          remaining > 0
            ? `There's a ${DAILY_POOL_MINUTES_CAP}-minute daily limit on pool per person. You've already got ${alreadyMinutes} min booked for this day, so there's only ${remaining} min left — pick a shorter slot or another day.`
            : `You've already booked your ${DAILY_POOL_MINUTES_CAP} minutes of pool for this day. Pick another day — or just ask us at the bar on the night.`,
      },
      { status: 409 },
    );
  }

  // ────────────────────────────────────────────────────────────
  // Capacity check — reject if this booking would push the venue
  // past its physical pool-table count for any overlapping minute.
  // Prevents the "two customers pay for the same table" bug we
  // couldn't defend against before.
  //
  // Load current pool-table count from bookable_products (falls
  // back to POOL_TABLE_COUNT env var, then a hardcoded 4 if the
  // config isn't present). Founder can bump the number by editing
  // bookable_products.capacity via /admin/products/pool without a
  // redeploy.
  // ────────────────────────────────────────────────────────────
  const HARDCODED_POOL_TABLES = 4;
  const envCount = parseInt(Deno.env.get("POOL_TABLE_COUNT") ?? "", 10);
  const poolTableCount =
    (product && (product as { capacity?: number }).capacity) ||
    (Number.isFinite(envCount) && envCount > 0 ? envCount : HARDCODED_POOL_TABLES);

  // Compute the new booking's [start, end) window in minutes-of-day.
  const [nsh, nsm] = input.start_time.split(":").map((s) => parseInt(s, 10));
  const newStartMin = nsh * 60 + (nsm || 0);
  const newEndMin = newStartMin + input.duration_minutes;

  // Fetch every active pool booking on the same date. Filter
  // client-side (small enough to be cheap) to find overlaps.
  const { data: sameDayRows, error: overlapErr } = await db
    .from("bar_reservations")
    .select("start_time, duration_minutes, resource_count, status")
    .eq("kind", "pool")
    .eq("reservation_date", input.reservation_date)
    .in("status", ["pending", "paid", "confirmed"]);
  if (overlapErr) {
    return jsonResponse(
      { error: `Capacity lookup failed: ${overlapErr.message}` },
      { status: 500 },
    );
  }

  // Event pauses — a POOL event flagged blocks_pool_bookings closes the
  // tables online for its window. Treat each as a synthetic FULL-capacity
  // pool booking so the overlap guard below rejects any slot that lands
  // in the window. Mirrors the injection in pool-availability so what the
  // grid greys out is exactly what checkout refuses. Window = pool_block
  // _start/end, falling back to the listed hours, then 4h from the start.
  const { data: pauseRows } = await db
    .from("events")
    .select("start_time, end_time, pool_block_start, pool_block_end, pool_block_tables")
    .eq("blocks_pool_bookings", true)
    .eq("event_date", input.reservation_date);
  // The venue has two pool tables; online booking offers `poolTableCount` of
  // them (the rest held for walk-ins). An event reserves pool_block_tables of
  // the two (null = both). It only eats into ONLINE stock once it takes more
  // than the walk-in reserve — so a 1-table night leaves the online table
  // bookable, a both-tables night closes it. Mirrors pool-availability.
  const TOTAL_POOL_TABLES = 2;
  const walkInReserve = Math.max(0, TOTAL_POOL_TABLES - poolTableCount);
  const blockRows: Array<{
    start_time: string;
    duration_minutes: number;
    resource_count: number;
  }> = [];
  for (const e of pauseRows ?? []) {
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
    const [bsh, bsm] = hhmm.split(":").map((s) => parseInt(s, 10));
    if (Number.isNaN(bsh)) continue;
    const bStart = bsh * 60 + (bsm || 0);
    const rawEnd = ev.pool_block_end || ev.end_time;
    let bEnd = bStart + 240;
    if (rawEnd) {
      const [beh, bem] = String(rawEnd).slice(0, 5).split(":").map((s) => parseInt(s, 10));
      if (!Number.isNaN(beh)) bEnd = beh * 60 + (bem || 0);
    }
    if (bEnd - bStart <= 0) continue;
    const blockTables = ev.pool_block_tables == null ? TOTAL_POOL_TABLES : ev.pool_block_tables;
    const blockedOnline = Math.max(0, Math.min(poolTableCount, blockTables - walkInReserve));
    if (blockedOnline <= 0) continue; // event lives on the walk-in table(s); online stays open
    blockRows.push({
      start_time: hhmm,
      duration_minutes: bEnd - bStart,
      resource_count: blockedOnline,
    });
  }
  const capacityRows = [...(sameDayRows ?? []), ...blockRows];

  for (let m = newStartMin; m < newEndMin; m++) {
    let concurrent = 0;
    for (const r of capacityRows) {
      const [rh, rm] = String(r.start_time).split(":").map((s) => parseInt(s, 10));
      const rStart = rh * 60 + (rm || 0);
      const rEnd = rStart + (r.duration_minutes ?? 0);
      if (m >= rStart && m < rEnd) concurrent += r.resource_count ?? 1;
    }
    if (concurrent + input.resource_count > poolTableCount) {
      return jsonResponse(
        {
          error:
            input.resource_count === 1
              ? "That slot is fully booked. Try a different time or day."
              : `Not enough pool tables free for ${input.resource_count} tables on this slot. Try a smaller booking or a different time.`,
        },
        { status: 409 },
      );
    }
  }

  const amount = await feeForBookingFromConfig(
    "pool",
    input.reservation_date,
    input.start_time,
    input.duration_minutes,
  );
  if (amount <= 0) {
    return jsonResponse(
      { error: "Could not compute a positive fee" },
      { status: 400 },
    );
  }

  // Optional retained booking fee (OFF by default — see _shared/bookingFee.ts).
  // When enabled it's added to the charge and kept by No Dice.
  const bookingFee = await bookingFeePence(db, amount);
  const total = amount + bookingFee;

  // Stripe FIRST — if Stripe rejects, we never write a half-baked row.
  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.create({
      amount: total,
      currency: "gbp",
      receipt_email: input.email,
      description: `Pool table — ${input.duration_minutes} min on ${input.reservation_date} at ${input.start_time}`,
      automatic_payment_methods: { enabled: true },
      metadata: {
        kind: "pool_reservation",
        // reservation_id stamped after the insert via update; webhook
        // also tolerates the metadata being just the kind for first-pass
        // lookups.
        reservation_date: input.reservation_date,
        start_time: input.start_time,
        duration_minutes: String(input.duration_minutes),
        party_size: String(input.party_size),
        name: input.name,
      },
    });
  } catch (e) {
    return jsonResponse(
      {
        error: `Stripe create-intent failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      },
      { status: 502 },
    );
  }

  if (!intent.client_secret) {
    return jsonResponse(
      { error: "Stripe returned no client_secret" },
      { status: 502 },
    );
  }

  // Now INSERT the reservation row with everything attached. status
  // defaults to 'pending' via the DB; the webhook flips to 'paid' once
  // Stripe confirms.
  const { data: r, error: insertErr } = await db
    .from("bar_reservations")
    .insert({
      kind: "pool",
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
      amount_pence: total,
      stripe_payment_intent_id: intent.id,
    })
    .select("id")
    .single();
  if (insertErr || !r) {
    // Best-effort: cancel the orphan PaymentIntent so the customer
    // doesn't see a stale Stripe object. If cancellation fails (rare),
    // we still return an error — Stripe will auto-expire it.
    await stripe.paymentIntents
      .cancel(intent.id, { cancellation_reason: "abandoned" })
      .catch(() => {});
    return jsonResponse(
      {
        error: `Failed to save reservation: ${
          insertErr?.message ?? "unknown error"
        }`,
      },
      { status: 500 },
    );
  }

  // Stamp the reservation_id onto the PaymentIntent metadata so the
  // webhook can find it by either route (metadata.reservation_id OR
  // by looking up via stripe_payment_intent_id).
  await stripe.paymentIntents
    .update(intent.id, {
      metadata: {
        ...intent.metadata,
        reservation_id: r.id,
      },
    })
    .catch((e) => {
      console.warn(`Could not update PaymentIntent metadata: ${e}`);
    });

  return jsonResponse({
    reservation_id: r.id,
    client_secret: intent.client_secret,
  });
});
