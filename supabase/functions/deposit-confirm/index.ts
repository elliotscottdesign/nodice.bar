// =============================================================
// No Dice — deposit-confirm
// =============================================================
// POST /functions/v1/deposit-confirm
// Body: { deposit_token: string }
//
// Called by the card-save page right after Stripe's confirmSetup()
// resolves. We DON'T trust the browser: we retrieve the SetupIntent
// from Stripe and only when its status is 'succeeded' do we stamp the
// saved payment method on the booking and flip hold_status → 'held'.
//
// Idempotent — safe to call again if the browser retries.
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
    .select("id, stripe_setup_intent_id, hold_status, card_saved_at, status, email")
    .eq("deposit_token", token)
    .maybeSingle();
  if (error) return jsonResponse({ error: `DB error: ${error.message}` }, { status: 500 });
  if (!row) return jsonResponse({ error: "not_found" }, { status: 404 });

  // Already recorded — idempotent success.
  if (row.hold_status === "held" && row.card_saved_at) {
    return jsonResponse({ ok: true, status: "held" });
  }
  if (!row.stripe_setup_intent_id) {
    return jsonResponse({ error: "no_setup_intent" }, { status: 409 });
  }

  let si: Stripe.SetupIntent;
  try {
    si = await stripe.setupIntents.retrieve(row.stripe_setup_intent_id as string);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse({ error: `Stripe error: ${msg}` }, { status: 502 });
  }

  if (si.status !== "succeeded") {
    // Card not actually saved yet — tell the page to keep waiting.
    return jsonResponse({ ok: false, status: si.status }, { status: 409 });
  }

  const pmId = typeof si.payment_method === "string"
    ? si.payment_method
    : si.payment_method?.id ?? null;
  if (!pmId) {
    return jsonResponse({ error: "setup_intent has no payment method" }, { status: 502 });
  }

  // Strict online flow: the table was only a provisional HOLD until the
  // card landed. Promote it to a real booking now. Office-sent links (the
  // booking is already 'confirmed'/'paid') just get the card stamped.
  const promote = row.status === "pending";
  const updates: Record<string, unknown> = {
    stripe_pm_id: pmId,
    card_saved_at: new Date().toISOString(),
    hold_status: "held",
  };
  if (promote) {
    updates.status = "confirmed";
    updates.deposit_hold_expires_at = null;
  }

  const { error: updErr } = await db
    .from("bar_reservations")
    .update(updates)
    .eq("id", row.id);
  if (updErr) {
    return jsonResponse({ error: `DB update error: ${updErr.message}` }, { status: 500 });
  }

  // Now — and only now — the seat is firm. Fire the founder alert + the
  // normal "your table's locked in" confirmation (fire-and-forget; a
  // hiccup must never fail the card-save). Only on the promotion, so an
  // office link re-saving a card doesn't re-email the customer.
  if (promote) {
    fetch(`${SUPABASE_URL}/functions/v1/notify-big-booking`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ reservation_id: row.id }),
    }).catch((e) => console.error(`Booking alert failed for ${row.id}:`, e));

    const email = String(row.email || "").trim().toLowerCase();
    if (email && email !== "info@nodice.bar") {
      fetch(`${SUPABASE_URL}/functions/v1/send-pool-confirmation`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
        body: JSON.stringify({
          reservation_id: row.id,
          include_notes: false,
          office_review: false,
        }),
      }).catch((e) => console.error(`Customer email failed for ${row.id}:`, e));
    }
  }

  return jsonResponse({ ok: true, status: "held" });
});
