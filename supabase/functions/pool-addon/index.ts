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
// Also accepts { parent_reservation_id, recombine: true } with no new
// items — rebuilds the one combined link from whatever is already unpaid
// (repairs a booking split across two old links).
//
// What it does (the single-link rule):
//   1. Load the parent reservation (must exist).
//   2. If pool: work out the fee (bookable_price_windows, same rate the
//      public pool flow uses, unless the office overrode it) and INSERT
//      a SEPARATE pool row (kind='pool', parent_reservation_id = parent).
//      This is what BLOCKS the pool slot. Golf + tokens do NOT block a
//      slot — they're money-only lines stored on the parent row.
//   3. SWEEP every still-UNPAID extra on the booking into ONE basket: all
//      unpaid pool child rows + the parent's unpaid golf/tokens + whatever
//      is being added now. Already-paid extras are never re-charged.
//   4. Build ONE Stripe PAYMENT LINK over that whole basket and stamp it on
//      the PARENT row (extras_pay_url + extras_pay_link_id + extras_total_
//      pence + combined golf_*/token_* quantities). Clear pool_pay_url on
//      every pool child so there's never a second live link. metadata routes
//      stripe-webhook to settle the pool children AND the parent together.
//   5. DEACTIVATE the previous combined link (by its stored id) so nobody
//      can double-pay an old link.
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
    // Rebuild the one combined link from existing unpaid extras only.
    recombine?: boolean;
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
  // "recombine" rebuilds the single combined link from whatever is already
  // unpaid on the booking, without adding anything new. It powers the admin
  // "Combine into one link" button that repairs a booking split across two
  // old links (pool on its own link + golf/tokens on another).
  const wantRecombine = body.recombine === true;

  if (!poolSpec && !wantGolf && !wantTokens && !wantRecombine) {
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
    .select(
      "id, kind, name, email, phone, party_size, reservation_date, golf_qty, golf_unit_pence, token_packs, token_unit_pence, extras_paid_at, extras_pay_url, extras_pay_link_id",
    )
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

  // ---------- Price the NEW pool line (if any) ----------
  // Golf/token unit prices are resolved below once we know the combined
  // quantities (existing unpaid + newly added).
  let poolPence = 0;
  if (poolSpec) {
    // Pool is ALWAYS priced from the live config (£6/30min), never from a
    // client-supplied amount — so a mistyped figure can't underprice pool (a
    // booking once got pool at £0.50 for 90 min via the free-text field).
    // A genuine discount must be a separate, deliberate action, not this field.
    poolPence = await feeFromConfig(
      poolSpec.reservation_date,
      startTime,
      poolSpec.duration_minutes,
    );
    if (!Number.isFinite(poolPence) || poolPence <= 0) {
      return jsonResponse(
        { error: "Could not work out a positive pool fee" },
        { status: 400 },
      );
    }
  }

  // 1. INSERT the new pool add-on row (if any) FIRST — this is what blocks
  //    the slot, and it joins the sweep of unpaid pool children below.
  let newPoolRowId: string | null = null;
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
        // Office-added, so it's a confirmed hold straight away. Payment is
        // separate: stripe-webhook flips 'confirmed' → 'paid' when the one
        // combined link is paid.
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
    newPoolRowId = row.id;
  }

  // Helper to roll back a freshly-inserted pool row on any later failure, so
  // we never leave a blocked slot with no live way to pay for it.
  async function rollbackNewPool() {
    if (newPoolRowId) {
      await db.from("bar_reservations").delete().eq("id", newPoolRowId).catch(
        () => {},
      );
    }
  }

  // 2. SWEEP every currently-UNPAID extra on this booking into ONE basket.
  //    The goal: all extras (pool + golf + tokens) add up to one list and one
  //    pay link, never split across two. We gather:
  //      - every unpaid pool child row (incl. the one just inserted)
  //      - the parent's golf/tokens, but only while they're still unpaid
  //        (extras_paid_at IS NULL) — already-paid extras are never recharged
  //      - whatever golf/tokens are being added on this call
  const lineItems: Array<{ name: string; unit_pence: number; qty: number }> = [];

  // 2a. Unpaid pool children (money still owed, slot still held).
  const { data: poolChildrenRaw, error: poolChildErr } = await db
    .from("bar_reservations")
    .select("id, reservation_date, start_time, duration_minutes, amount_pence, status, pool_pay_url")
    .eq("parent_reservation_id", parentId)
    .eq("kind", "pool")
    .order("created_at", { ascending: true });
  if (poolChildErr) {
    await rollbackNewPool();
    return jsonResponse(
      { error: `Could not load pool add-ons: ${poolChildErr.message}` },
      { status: 500 },
    );
  }
  const poolChildren = (poolChildrenRaw ?? []) as Array<{
    id: string;
    reservation_date: string;
    start_time: string;
    duration_minutes: number;
    amount_pence: number | null;
    status: string;
    pool_pay_url: string | null;
  }>;
  const PAID_STATES = new Set(["paid", "refunded", "cancelled"]);
  const unpaidPool = poolChildren.filter((c) => !PAID_STATES.has(c.status));
  // Any legacy pool-only link URL we're about to orphan (we can't deactivate
  // those via the API — no plink id was ever stored for them).
  const hadLegacyPoolLink = poolChildren.some((c) => !!c.pool_pay_url);
  for (const c of unpaidPool) {
    lineItems.push({
      name: `Pool table — ${durationLabel(c.duration_minutes)} on ${c.reservation_date} at ${String(c.start_time).slice(0, 5)}`,
      unit_pence: Math.round(c.amount_pence ?? 0),
      qty: 1,
    });
  }

  // 2b. Golf — combine the parent's still-unpaid tickets with any added now.
  const parentExtrasUnpaid = parent.extras_paid_at == null;
  const existingGolfQty = parentExtrasUnpaid ? Math.max(0, parent.golf_qty ?? 0) : 0;
  const existingTokenPacks = parentExtrasUnpaid
    ? Math.max(0, parent.token_packs ?? 0)
    : 0;

  const combinedGolfQty = existingGolfQty + golfQty;
  let golfUnit = 0;
  if (combinedGolfQty > 0) {
    golfUnit = wantGolf
      ? (typeof body.golf?.unit_pence === "number" && body.golf.unit_pence > 0
          ? Math.round(body.golf.unit_pence)
          : await addonRatePence("golf", 700))
      : (parent.golf_unit_pence && parent.golf_unit_pence > 0
          ? parent.golf_unit_pence
          : await addonRatePence("golf", 700));
    lineItems.push({
      name: `Golf — ${combinedGolfQty} ticket${combinedGolfQty === 1 ? "" : "s"}`,
      unit_pence: golfUnit,
      qty: combinedGolfQty,
    });
  }

  // 2c. Tokens — same combine (packs of 5).
  const combinedTokenPacks = existingTokenPacks + tokenPacks;
  let tokenUnit = 0;
  if (combinedTokenPacks > 0) {
    tokenUnit = wantTokens
      ? (typeof body.tokens?.unit_pence === "number" && body.tokens.unit_pence > 0
          ? Math.round(body.tokens.unit_pence)
          : await addonRatePence("token_pack", 400))
      : (parent.token_unit_pence && parent.token_unit_pence > 0
          ? parent.token_unit_pence
          : await addonRatePence("token_pack", 400));
    lineItems.push({
      name: `Tokens — ${combinedTokenPacks} pack${combinedTokenPacks === 1 ? "" : "s"} of 5`,
      unit_pence: tokenUnit,
      qty: combinedTokenPacks,
    });
  }

  const totalPence = lineItems.reduce(
    (sum, li) => sum + li.unit_pence * li.qty,
    0,
  );
  if (totalPence <= 0) {
    await rollbackNewPool();
    return jsonResponse(
      {
        error: wantRecombine
          ? "Nothing unpaid left to combine on this booking."
          : "Nothing to charge — every extra came to £0",
      },
      { status: 400 },
    );
  }

  // 3. Build the ONE combined Stripe Payment Link covering every unpaid line.
  //    metadata routes stripe-webhook to settle EVERYTHING together:
  //      - extras_parent_id    → parent row to stamp extras_paid_at
  //      - pool_reservation_ids→ CSV of pool child rows to flip paid
  const unpaidPoolIds = unpaidPool.map((c) => c.id);
  let payUrl: string;
  let newLinkId: string;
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
      extras_parent_id: parentId,
    };
    if (unpaidPoolIds.length) meta.pool_reservation_ids = unpaidPoolIds.join(",");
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
    newLinkId = link.id;
  } catch (e) {
    await rollbackNewPool();
    return jsonResponse(
      {
        error: `Stripe payment link failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      },
      { status: 502 },
    );
  }

  const warnings: string[] = [];
  const oldLinkId = parent.extras_pay_link_id ?? null;

  // 4. Stamp the one combined link on the PARENT (single source of truth) and
  //    record the combined basket. extras_paid_at is reset to null — this is a
  //    fresh unpaid basket (if it had been paid, the already-paid items were
  //    excluded above, so only genuinely-unpaid items are on this link).
  const parentUpdate: Record<string, unknown> = {
    extras_pay_url: payUrl,
    extras_pay_link_id: newLinkId,
    extras_total_pence: totalPence,
    extras_paid_at: null,
    golf_qty: combinedGolfQty > 0 ? combinedGolfQty : null,
    golf_unit_pence: combinedGolfQty > 0 ? golfUnit : null,
    token_packs: combinedTokenPacks > 0 ? combinedTokenPacks : null,
    token_unit_pence: combinedTokenPacks > 0 ? tokenUnit : null,
  };
  const { error: pUpdErr } = await db
    .from("bar_reservations")
    .update(parentUpdate)
    .eq("id", parentId);
  if (pUpdErr) {
    // Couldn't persist the new link — kill it so it can't be paid, roll back
    // the new pool row, and bail. The OLD link (if any) is still live + valid.
    await stripe.paymentLinks.update(newLinkId, { active: false }).catch(() => {});
    await rollbackNewPool();
    return jsonResponse(
      { error: `Failed to stamp extras on booking: ${pUpdErr.message}` },
      { status: 500 },
    );
  }

  // 5. Clear pool_pay_url on every pool child of this parent — the combined
  //    link on the parent is now the ONLY live link, so no second link and no
  //    stale pay-reminder can fire off a pool child.
  if (poolChildren.length) {
    const { error: clrErr } = await db
      .from("bar_reservations")
      .update({ pool_pay_url: null })
      .eq("parent_reservation_id", parentId)
      .eq("kind", "pool")
      .not("pool_pay_url", "is", null);
    if (clrErr) warnings.push(`couldn't clear old pool links: ${clrErr.message}`);
  }

  // 6. Deactivate the PREVIOUS combined link so nobody double-pays. Best-effort
  //    — the new link is already the stored source of truth; a failure here
  //    just leaves a stale (now-unlinked) Stripe link alive.
  if (oldLinkId && oldLinkId !== newLinkId) {
    try {
      await stripe.paymentLinks.update(oldLinkId, { active: false });
    } catch (e) {
      warnings.push(
        `old pay link not deactivated: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }
  // Legacy pool-only links (stamped as pool_pay_url before this change) stored
  // no plink id, so they can't be deactivated here — flag it so the office can
  // kill them in Stripe if needed. Going forward every link's id is stored.
  if (hadLegacyPoolLink && !oldLinkId) {
    warnings.push(
      "a pre-existing pool-only pay link couldn't be auto-deactivated (made before this fix) — the new combined link replaces it on the booking.",
    );
  }

  return jsonResponse({
    reservation_id: newPoolRowId,
    parent_reservation_id: parentId,
    pay_url: payUrl,
    pay_link_id: newLinkId,
    amount_pence: totalPence,
    pool_pence: unpaidPool.reduce((s, c) => s + Math.round(c.amount_pence ?? 0), 0),
    golf_pence: combinedGolfQty * golfUnit,
    token_pence: combinedTokenPacks * tokenUnit,
    ...(warnings.length ? { warning: warnings.join("; ") } : {}),
  });
});
