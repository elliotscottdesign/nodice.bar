// =============================================================
// No Dice — deposit-create
// =============================================================
// POST /functions/v1/deposit-create
// Body: { reservation_id: string, heads?: number }
//
// Sets up a no-show CARD HOLD on an existing bar_reservations row:
//   1. Load the reservation (service_role — RLS/anon can't).
//   2. heads = body.heads (office types it for big groups) or the
//      booking's party_size (online /book/table). Clamp 1..200.
//   3. rate  = row.deposit_rate_pence ?? 1000  (£10/head default).
//      deposit_pence = heads × rate.
//   4. Ensure a Stripe Customer (reuse row.stripe_customer_id).
//   5. Ensure a Stripe SetupIntent (usage: off_session) so the
//      customer can SAVE a card — nothing is charged now.
//   6. Ensure a single-use deposit_token.
//   7. Stamp it all on the row, hold_status = 'link_sent'.
//
// Returns { deposit_token, deposit_pence, deposit_rate_pence, heads,
//           hold_status }. The caller builds the /deposit?t= link with
//           its own origin.
//
// Called with the anon key as bearer (same posture as
// create-table-reservation / send-invitation). Reservation ids are
// unguessable UUIDs; the worst an anon caller can do is attach a card-
// save token to a booking — no money moves here.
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
    headers: { ...corsHeaders, "content-type": "application/json", ...(init.headers || {}) },
  });
}

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const DEFAULT_RATE_PENCE = 1000; // £10/head

// URL-safe single-use token.
function makeToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") return jsonResponse({ error: "POST only" }, { status: 405 });
  if (!STRIPE_SECRET_KEY) {
    return jsonResponse({ error: "STRIPE_SECRET_KEY not configured" }, { status: 500 });
  }

  let body: { reservation_id?: string; heads?: number };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }
  const reservationId = (body.reservation_id || "").trim();
  if (!reservationId) {
    return jsonResponse({ error: "reservation_id is required" }, { status: 400 });
  }

  const { data: row, error: loadErr } = await db
    .from("bar_reservations")
    .select(
      "id, name, email, party_size, reservation_date, deposit_rate_pence, " +
        "deposit_token, stripe_customer_id, stripe_setup_intent_id, hold_status",
    )
    .eq("id", reservationId)
    .maybeSingle();
  if (loadErr) {
    return jsonResponse({ error: `DB error: ${loadErr.message}` }, { status: 500 });
  }
  if (!row) return jsonResponse({ error: "Reservation not found" }, { status: 404 });

  // Already fully settled — don't re-open a charged/cancelled hold.
  if (row.hold_status === "charged") {
    return jsonResponse({ error: "This booking's deposit has already been charged." }, { status: 409 });
  }

  const rate = Number(row.deposit_rate_pence) > 0
    ? Number(row.deposit_rate_pence)
    : DEFAULT_RATE_PENCE;

  let heads = Number.isFinite(body.heads) && (body.heads as number) > 0
    ? Math.floor(body.heads as number)
    : Number(row.party_size) || 0;
  heads = Math.max(1, Math.min(200, heads));
  const depositPence = heads * rate;

  // ---- Stripe Customer (reuse if we already have one) ----
  let customerId = row.stripe_customer_id as string | null;
  if (!customerId) {
    try {
      const customer = await stripe.customers.create({
        name: row.name || undefined,
        email: row.email || undefined,
        metadata: { reservation_id: row.id, kind: "table_deposit" },
      });
      customerId = customer.id;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return jsonResponse({ error: `Stripe customer error: ${msg}` }, { status: 502 });
    }
  }

  // ---- SetupIntent (reuse if present) ----
  let setupIntentId = row.stripe_setup_intent_id as string | null;
  if (setupIntentId) {
    try {
      const si = await stripe.setupIntents.retrieve(setupIntentId);
      // If it got cancelled on Stripe's side, make a fresh one.
      if (si.status === "canceled") setupIntentId = null;
    } catch {
      setupIntentId = null;
    }
  }
  if (!setupIntentId) {
    try {
      const si = await stripe.setupIntents.create({
        customer: customerId,
        payment_method_types: ["card"],
        usage: "off_session",
        metadata: { reservation_id: row.id, kind: "table_deposit" },
      });
      setupIntentId = si.id;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return jsonResponse({ error: `Stripe setup error: ${msg}` }, { status: 502 });
    }
  }

  const token = (row.deposit_token as string | null) || makeToken();

  // Don't downgrade a card that's already saved.
  const nextHoldStatus = row.hold_status === "held" ? "held" : "link_sent";

  const { error: updErr } = await db
    .from("bar_reservations")
    .update({
      deposit_heads: heads,
      deposit_rate_pence: rate,
      deposit_pence: depositPence,
      stripe_customer_id: customerId,
      stripe_setup_intent_id: setupIntentId,
      deposit_token: token,
      hold_status: nextHoldStatus,
    })
    .eq("id", row.id);
  if (updErr) {
    return jsonResponse({ error: `DB update error: ${updErr.message}` }, { status: 500 });
  }

  return jsonResponse({
    deposit_token: token,
    deposit_pence: depositPence,
    deposit_rate_pence: rate,
    heads,
    hold_status: nextHoldStatus,
  });
});
