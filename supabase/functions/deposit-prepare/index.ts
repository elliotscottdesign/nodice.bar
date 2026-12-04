// =============================================================
// No Dice — deposit-prepare
// =============================================================
// POST /functions/v1/deposit-prepare
// Body: { deposit_token: string }
//
// Powers the hosted card-save / manage page (/deposit?t=<token>).
// Looks the booking up by its single-use token and returns a safe,
// customer-facing summary. When the card still needs saving it also
// returns the SetupIntent client_secret so the page can render the
// Stripe Payment Element. No admin fields, no Stripe ids are exposed.
//
// Anon-callable (the customer opens the link). The token is the
// capability — only someone holding it can see the (minimal) summary.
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

const CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;

// Reservation start as an epoch ms. start_time is London wall-clock; we
// read it as-is (a ±1h DST wobble on a 24h window errs in the customer's
// favour, never the other way). Falls back to start-of-day when no time.
function reservationMs(dateIso: string, startTime: string | null): number {
  const t = (startTime || "00:00:00").slice(0, 8);
  const hhmm = t.length === 5 ? `${t}:00` : t;
  const ms = Date.parse(`${dateIso}T${hhmm}Z`);
  return Number.isNaN(ms) ? Date.parse(`${dateIso}T00:00:00Z`) : ms;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") return jsonResponse({ error: "POST only" }, { status: 405 });

  let body: { deposit_token?: string };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }
  const token = (body.deposit_token || "").trim();
  if (!token) return jsonResponse({ error: "deposit_token is required" }, { status: 400 });

  const { data: row, error } = await db
    .from("bar_reservations")
    .select(
      "id, name, reservation_date, start_time, party_size, deposit_heads, " +
        "deposit_pence, deposit_rate_pence, hold_status, stripe_setup_intent_id, " +
        "arrived_at, cancelled_at, charged_at, card_saved_at",
    )
    .eq("deposit_token", token)
    .maybeSingle();
  if (error) return jsonResponse({ error: `DB error: ${error.message}` }, { status: 500 });
  if (!row) return jsonResponse({ error: "not_found" }, { status: 404 });

  const now = Date.now();
  const resMs = reservationMs(row.reservation_date, row.start_time);
  const cancellable = resMs - now >= CANCEL_WINDOW_MS && row.hold_status !== "cancelled";

  const summary = {
    name: row.name,
    reservation_date: row.reservation_date,
    start_time: row.start_time,
    party_size: row.party_size,
    heads: row.deposit_heads ?? row.party_size,
    deposit_pence: row.deposit_pence,
    deposit_rate_pence: row.deposit_rate_pence ?? 1000,
    hold_status: row.hold_status || "link_sent",
    card_saved: !!row.card_saved_at,
    cancelled: !!row.cancelled_at,
    charged: !!row.charged_at,
    cancellable,
  };

  // Card already saved (or settled) — no client_secret needed.
  if (row.hold_status && row.hold_status !== "link_sent") {
    return jsonResponse({ ...summary, client_secret: null });
  }

  // Still needs the card. Retrieve the SetupIntent's client_secret.
  if (!row.stripe_setup_intent_id) {
    return jsonResponse({ error: "no_setup_intent" }, { status: 409 });
  }
  let clientSecret: string | null = null;
  try {
    const si = await stripe.setupIntents.retrieve(row.stripe_setup_intent_id as string);
    // If Stripe already has the card saved, reflect that instead of a form.
    if (si.status === "succeeded") {
      return jsonResponse({ ...summary, hold_status: "held", card_saved: true, client_secret: null });
    }
    clientSecret = si.client_secret;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse({ error: `Stripe error: ${msg}` }, { status: 502 });
  }

  return jsonResponse({ ...summary, client_secret: clientSecret });
});
