// =============================================================
// pool-addon — office adds paid EXTRAS to an existing booking
// =============================================================
// POST /functions/v1/pool-addon
// Body:
//   {
//     parent_reservation_id: string,     // the parent bar_reservations row
//
//     // --- Pool time (optional) — blocks a pool slot like a real booking
//     pool?: {
//       reservation_date: "YYYY-MM-DD",  // the pool slot (any day)
//       start_time: "HH:MM",             // the pool slot start
//       duration_minutes: number,        // any length
//       amount_pence?: number,           // office override; omit = auto rate
//       resource_count?: number          // pool tables wanted (default 1)
//     },
//
//     // --- Golf tickets (optional) — per-person, money only (no slot)
//     golf?: { qty: number, unit_pence?: number },   // unit omit = config rate
//
//     // --- Tokens (optional) — packs of 5, money only (no slot)
//     tokens?: { packs: number, unit_pence?: number },// unit omit = config rate
//
//     // --- Back-compat: the ORIGINAL flat pool-only shape still works ---
//     reservation_date?, start_time?, duration_minutes?, amount_pence?,
//     resource_count?
//   }
//
// At least ONE of pool / golf / tokens must be present.
//
// Office-initiated, so it DELIBERATELY SKIPS the public-booking guards
// (no same-day cutoff, no capacity cap, any duration). The office knows
// what it's doing — this is a staff tool, not the customer form.
//
// What it does:
//   1. Load the parent reservation (must exist).
//   2. If pool: work out the fee (bookable_price_windows, same rate the
//      public pool flow uses, unless the office overrode it) and INSERT
//      a SEPARATE pool row (kind='pool', parent_reservation_id = parent).
//      This is what BLOCKS the pool slot. Golf + tokens do NOT block a
//      slot — they're money-only lines stored on the parent row.
//   3. Build ONE Stripe PAYMENT LINK whose line items are every extra the
//      office added (pool line, golf line, tokens line). metadata.kind=
//      'pool_addon' so stripe-webhook settles it when it's paid.
//   4. Stamp the combined link + the golf/token recipe on the parent row
//      (extras_pay_url / extras_total_pence / golf_* / token_*). For a
//      pool-ONLY add (no golf/tokens — e.g. the 🎱 button on a card) it
//      keeps the historic behaviour and stamps pool_pay_url on the pool
//      row so the pay-reminder cron still nudges.
//
// The customer gets NO second reservation email — the one combined pay
// link is shown inside their existing booking (admin + the confirmation
// email via send-pool-confirmation).
// =============================================================

import Stripe from "https://esm.sh/stripe@17.4.0?target=denonext";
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

// ---------- Pricing (mirrors pool-checkout) ----------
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
function pricePer30(windows: PriceWindow[], iso: string, slotMin: number): number {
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
async function feeFromConfig(
  isoDate: string,
  startTime: string,
  durationMinutes: number,
): Promise<number> {
  const { data, error } = await db
    .from("bookable_price_windows")
    .select("*")
    .eq("product_id", "pool")
    .order("priority", { ascending: false });
  if (error || !data) {
    // Fail-open to the legacy flat rate (£6 per 30 min).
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

// Default golf / token prices — read from booking_addon_rates (seeded
// golf = 700, token_pack = 400). Fail-open to the till prices so a
// missing/unseeded row never blocks the office.
async function addonRatePence(
  id: "golf" | "token_pack",
  fallback: number,
): Promise<number> {
  try {
    const { data } = await db
      .from("booking_addon_rates")
      .select("unit_pence")
      .eq("id", id)
      .maybeSingle();
    const p = data?.unit_pence;
    return typeof p === "number" && p > 0 ? p : fallback;
  } catch {
    return fallback;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}(:\d{2})?$/;

function durationLabel(min: number): string {
  if (min < 60) return `${min} min`;
  if (min % 60 === 0) return `${min / 60} hr${min === 60 ? "" : "s"}`;
  return `${(min / 60).toFixed(1)} hrs`;
}

type PoolSpec = {
  reservation_date: string;
  start_time: string;
  duration_minutes: number;
  amount_pence?: number;
  resource_count?: number;
};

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

  let body: {
    parent_reservation_id?: string;
    pool?: PoolSpec;
    golf?: { qty?: number; unit_pence?: number };
    tokens?: { packs?: number; unit_pence?: number };
    // legacy flat pool-only shape
    reservation_date?: string;
    start_time?: string;
    duration_minutes?: number;
    amount_pence?: number;
    resource_count?: number;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parentId = (body.parent_reservation_id ?? "").trim();
  if (!parentId) {
    return jsonResponse(
      { error: "parent_reservation_id is required" },
      { status: 400 },
    );
  }

  // Normalise the pool spec — accept the new nested `pool` object OR the
  // original flat top-level fields (back-compat with the 🎱 card button).
  const poolSpec: PoolSpec | null = body.pool
    ? body.pool
    : body.reservation_date || body.start_time || body.duration_minutes
    ? {
        reservation_date: body.reservation_date ?? "",
        start_time: body.start_time ?? "",
        duration_minutes: body.duration_minutes ?? 0,
        amount_pence: body.amount_pence,
        resource_count: body.resource_count,
      }
    : null;

  const golfQty = Math.max(0, Math.floor(body.golf?.qty ?? 0));
  const tokenPacks = Math.max(0, Math.floor(body.tokens?.packs ?? 0));
  const wantGolf = golfQty > 0;
  const wantTokens = tokenPacks > 0;

  if (!poolSpec && !wantGolf && !wantTokens) {
    return jsonResponse(
      { error: "Add at least one extra (pool, golf or tokens)" },
      { status: 400 },
    );
  }

  // Validate the pool spec only if pool was asked for.
  let startTime = "";
  if (poolSpec) {
    if (!poolSpec.reservation_date || !DATE_RE.test(poolSpec.reservation_date)) {
      return jsonResponse(
        { error: "pool.reservation_date must be YYYY-MM-DD" },
        { status: 400 },
      );
    }
    if (!poolSpec.start_time || !TIME_RE.test(poolSpec.start_time)) {
      return jsonResponse(
        { error: "pool.start_time must be HH:MM" },
        { status: 400 },
      );
    }
    if (
      typeof poolSpec.duration_minutes !== "number" ||
      poolSpec.duration_minutes <= 0 ||
      poolSpec.duration_minutes > 600
    ) {
      return jsonResponse(
        { error: "pool.duration_minutes must be a positive number (max 600)" },
        { status: 400 },
      );
    }
    startTime = poolSpec.start_time.length === 5
      ? `${poolSpec.start_time}:00`
      : poolSpec.start_time;
  }

  // Load the parent reservation. Pool time can only hang off a TABLE row
  // (never a pool booking or World Cup entry); golf/tokens can ride on any
  // booking, so only enforce the table rule when pool was requested.
  const { data: parent, error: parentErr } = await db
    .from("bar_reservations")
    .select("id, kind, name, email, phone, party_size, reservation_date")
    .eq("id", parentId)
    .maybeSingle();
  if (parentErr) {
    return jsonResponse(
      { error: `Parent lookup failed: ${parentErr.message}` },
      { status: 500 },
    );
  }
  if (!parent) {
    return jsonResponse({ error: "Parent reservation not found" }, { status: 404 });
  }
  if (poolSpec && parent.kind !== "table") {
    return jsonResponse(
      { error: "Pool time can only be added to a table reservation" },
      { status: 400 },
    );
  }

  // ---------- Work out each line's amount ----------
  const lineItems: Array<{ name: string; unit_pence: number; qty: number }> = [];

  // Pool line.
  let poolPence = 0;
  if (poolSpec) {
    if (typeof poolSpec.amount_pence === "number" && poolSpec.amount_pence > 0) {
      poolPence = Math.round(poolSpec.amount_pence);
    } else {
      poolPence = await feeFromConfig(
        poolSpec.reservation_date,
        startTime,
        poolSpec.duration_minutes,
      );
    }
    if (!Number.isFinite(poolPence) || poolPence <= 0) {
      return jsonResponse(
        { error: "Could not work out a positive pool fee" },
        { status: 400 },
      );
    }
    lineItems.push({
      name: `Pool table — ${durationLabel(poolSpec.duration_minutes)} on ${poolSpec.reservation_date} at ${startTime.slice(0, 5)}`,
      unit_pence: poolPence,
      qty: 1,
    });
  }

  // Golf line — per-person tickets.
  let golfUnit = 0;
  if (wantGolf) {
    golfUnit =
      typeof body.golf?.unit_pence === "number" && body.golf.unit_pence > 0
        ? Math.round(body.golf.unit_pence)
        : await addonRatePence("golf", 700);
    lineItems.push({
      name: `Golf — ${golfQty} ticket${golfQty === 1 ? "" : "s"}`,
      unit_pence: golfUnit,
      qty: golfQty,
    });
  }

  // Tokens line — packs of 5.
  let tokenUnit = 0;
  if (wantTokens) {
    tokenUnit =
      typeof body.tokens?.unit_pence === "number" && body.tokens.unit_pence > 0
        ? Math.round(body.tokens.unit_pence)
        : await addonRatePence("token_pack", 400);
    lineItems.push({
      name: `Tokens — ${tokenPacks} pack${tokenPacks === 1 ? "" : "s"} of 5`,
      unit_pence: tokenUnit,
      qty: tokenPacks,
    });
  }

  const totalPence = lineItems.reduce(
    (sum, li) => sum + li.unit_pence * li.qty,
    0,
  );
  if (totalPence <= 0) {
    return jsonResponse(
      { error: "Nothing to charge — every extra came to £0" },
      { status: 400 },
    );
  }

  const hasExtras = wantGolf || wantTokens; // golf/tokens stored on the parent

  // 1. INSERT the pool add-on row (if any) — this is what blocks the slot.
  let poolRowId: string | null = null;
  if (poolSpec) {
    const resourceCount = Math.max(
      1,
      Math.min(4, Math.round(poolSpec.resource_count ?? 1)),
    );
    const { data: row, error: insertErr } = await db
      .from("bar_reservations")
      .insert({
        kind: "pool",
        parent_reservation_id: parentId,
        reservation_date: poolSpec.reservation_date,
        start_time: startTime,
        duration_minutes: poolSpec.duration_minutes,
        party_size: parent.party_size ?? 1,
        resource_count: resourceCount,
        name: parent.name,
        email: parent.email,
        phone: parent.phone,
        notes: `Pool add-on for ${parent.name}'s table booking (office-added)`,
        heard_from: "Office pool add-on",
        marketing_opt_in: false,
        amount_pence: poolPence,
        // Office-added, so it's a confirmed hold straight away — no Confirm/
        // Cancel step needed. Payment is separate: stripe-webhook flips
        // 'confirmed' → 'paid' when the combined link is paid.
        status: "confirmed",
      })
      .select("id")
      .single();
    if (insertErr || !row) {
      return jsonResponse(
        {
          error: `Failed to save pool add-on: ${
            insertErr?.message ?? "unknown error"
          }`,
        },
        { status: 500 },
      );
    }
    poolRowId = row.id;
  }

  // 2. ONE Stripe Payment Link covering every extra line.
  //    metadata routes stripe-webhook:
  //      - reservation_id      → the pool row to flip paid (if any)
  //      - extras_parent_id    → the parent row to stamp extras_paid_at
  //                              (only when golf/tokens are on the link)
  let payUrl: string;
  try {
    const priceIds: Array<{ price: string; quantity: number }> = [];
    for (const li of lineItems) {
      const price = await stripe.prices.create({
        currency: "gbp",
        unit_amount: li.unit_pence,
        product_data: { name: li.name },
      });
      priceIds.push({ price: price.id, quantity: li.qty });
    }
    const meta: Record<string, string> = {
      kind: "pool_addon",
      parent_reservation_id: parentId,
    };
    if (poolRowId) meta.reservation_id = poolRowId;
    if (hasExtras) meta.extras_parent_id = parentId;
    const link = await stripe.paymentLinks.create({
      line_items: priceIds,
      metadata: meta,
      payment_intent_data: { metadata: meta },
      // One-off basket — a single completed payment, then the link stops
      // accepting payments on its own so nobody double-pays.
      restrictions: { completed_sessions: { limit: 1 } },
      after_completion: {
        type: "hosted_confirmation",
        hosted_confirmation: {
          custom_message:
            "Thanks — that's all paid. See you at No Dice, London Fields!",
        },
      },
    });
    if (!link.url) throw new Error("Stripe returned no link URL");
    payUrl = link.url;
  } catch (e) {
    // Roll back the orphan pool row so we never leave a blocked slot with
    // no way for the customer to pay.
    if (poolRowId) {
      await db.from("bar_reservations").delete().eq("id", poolRowId).catch(() => {});
    }
    return jsonResponse(
      {
        error: `Stripe payment link failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      },
      { status: 502 },
    );
  }

  // 3. Stamp the link where each surface expects it.
  const warnings: string[] = [];

  // 3a. Pool-ONLY add (no golf/tokens) keeps the historic behaviour: the
  //     link lives on the pool row's pool_pay_url so the pay-reminder cron
  //     still nudges. When extras are on the link we DON'T stamp
  //     pool_pay_url (the reminder would understate the amount) — the
  //     combined link lives on the parent's extras_pay_url instead.
  if (poolRowId && !hasExtras) {
    const { error: updErr } = await db
      .from("bar_reservations")
      .update({ pool_pay_url: payUrl })
      .eq("id", poolRowId);
    if (updErr) warnings.push(`pool link not stamped: ${updErr.message}`);
  }

  // 3b. When golf/tokens are on the link, record the whole basket on the
  //     parent so re-opening the booking shows what was added and the
  //     confirmation email can itemise it behind ONE pay button. A
  //     pool-ONLY add (no golf/tokens) is left entirely to the legacy path
  //     above (pool_pay_url on the pool row) — we DON'T touch the parent's
  //     extras_* columns, so the email's paid-state logic stays correct.
  if (hasExtras) {
    const parentUpdate: Record<string, unknown> = {
      extras_pay_url: payUrl,
      extras_total_pence: totalPence,
    };
    if (wantGolf) {
      parentUpdate.golf_qty = golfQty;
      parentUpdate.golf_unit_pence = golfUnit;
    }
    if (wantTokens) {
      parentUpdate.token_packs = tokenPacks;
      parentUpdate.token_unit_pence = tokenUnit;
    }
    const { error: pUpdErr } = await db
      .from("bar_reservations")
      .update(parentUpdate)
      .eq("id", parentId);
    if (pUpdErr) warnings.push(`extras not stamped on booking: ${pUpdErr.message}`);
  }

  return jsonResponse({
    reservation_id: poolRowId,
    parent_reservation_id: parentId,
    pay_url: payUrl,
    amount_pence: totalPence,
    pool_pence: poolPence,
    golf_pence: wantGolf ? golfUnit * golfQty : 0,
    token_pence: wantTokens ? tokenUnit * tokenPacks : 0,
    ...(warnings.length ? { warning: warnings.join("; ") } : {}),
  });
});
