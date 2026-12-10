// =============================================================
// No Dice — deposit-charge  (ADMIN — the no-show charge)
// =============================================================
// POST /functions/v1/deposit-charge
// Body: { reservation_id: string }
// Auth: Authorization: Bearer <admin session JWT> (role 'authenticated').
//
// Takes the no-show deposit off a saved card. Because we only SAVED the
// card (SetupIntent), charging = an OFF-SESSION PaymentIntent for
// deposit_pence, confirmed immediately against the stored payment method.
//
// This is the one function that moves money, so it is gated two ways:
//   1. Caller must present an AUTHENTICATED (non-anon) Supabase JWT —
//      the admin's logged-in session, not the public anon key.
//   2. The booking must genuinely be a no-show: date passed, arrived_at
//      IS NULL, not cancelled, hold_status 'held' (or 'charge_failed'
//      retry). Whole-booking charge — founder rule.
//
// Success → stamp noshow_payment_intent_id + charged_at, hold_status
// 'charged'. Card declined / needs authentication (common off-session)
// → hold_status 'charge_failed' so the team sees it to chase.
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

// Decode a JWT payload without verifying the signature — we only need the
// `role` claim to distinguish an admin's authenticated session from the
// public anon key. (Supabase has already verified the signature upstream:
// this function keeps Verify-JWT ON, so a forged token never reaches here.)
function jwtRole(auth: string | null): string | null {
  if (!auth) return null;
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const json = JSON.parse(atob(b64));
    return typeof json.role === "string" ? json.role : null;
  } catch {
    return null;
  }
}

function londonTodayIso(now = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") return jsonResponse({ error: "POST only" }, { status: 405 });
  if (!STRIPE_SECRET_KEY) {
    return jsonResponse({ error: "STRIPE_SECRET_KEY not configured" }, { status: 500 });
  }

  // Gate 1 — authenticated admin only.
  const role = jwtRole(req.headers.get("authorization"));
  if (role !== "authenticated") {
    return jsonResponse({ error: "Not authorised." }, { status: 401 });
  }

  let body: { reservation_id?: string };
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
      "id, name, reservation_date, deposit_pence, deposit_heads, hold_status, " +
        "arrived_at, cancelled_at, charged_at, stripe_customer_id, stripe_pm_id, " +
        "noshow_payment_intent_id",
    )
    .eq("id", reservationId)
    .maybeSingle();
  if (loadErr) return jsonResponse({ error: `DB error: ${loadErr.message}` }, { status: 500 });
  if (!row) return jsonResponse({ error: "Reservation not found" }, { status: 404 });

  // Idempotent — already charged.
  if (row.hold_status === "charged" || row.charged_at) {
    return jsonResponse({ ok: true, already: true, charged_pence: row.deposit_pence });
  }

  // Gate 2 — must genuinely be a no-show.
  if (row.cancelled_at || row.hold_status === "cancelled") {
    return jsonResponse({ error: "This booking was cancelled — no charge." }, { status: 409 });
  }
  if (row.arrived_at) {
    return jsonResponse({ error: "This party arrived — cleared, no charge." }, { status: 409 });
  }
  if (row.hold_status !== "held" && row.hold_status !== "charge_failed") {
    return jsonResponse(
      { error: `No saved card to charge (status: ${row.hold_status ?? "none"}).` },
      { status: 409 },
    );
  }
  if (row.reservation_date >= londonTodayIso()) {
    return jsonResponse(
      { error: "This booking's date hasn't passed yet — wait until after the night." },
      { status: 409 },
    );
  }
  if (!row.stripe_customer_id || !row.stripe_pm_id) {
    return jsonResponse({ error: "No saved card on this booking." }, { status: 409 });
  }
  const amount = Number(row.deposit_pence) || 0;
  if (amount <= 0) {
    return jsonResponse({ error: "Deposit amount is zero." }, { status: 409 });
  }

  // Off-session charge.
  let pi: Stripe.PaymentIntent;
  try {
    pi = await stripe.paymentIntents.create({
      amount,
      currency: "gbp",
      customer: row.stripe_customer_id as string,
      payment_method: row.stripe_pm_id as string,
      off_session: true,
      confirm: true,
      description: `No Dice no-show deposit — ${row.name ?? ""} — ${row.reservation_date}`,
      metadata: {
        reservation_id: row.id,
        kind: "table_noshow",
        heads: String(row.deposit_heads ?? ""),
      },
    });
  } catch (e) {
    // Off-session cards often decline or need authentication — record it so
    // the team can chase, and surface the reason.
    const err = e as Stripe.errors.StripeError;
    const piId = (err?.payment_intent?.id as string | undefined) ?? row.noshow_payment_intent_id ?? null;
    await db
      .from("bar_reservations")
      .update({ hold_status: "charge_failed", noshow_payment_intent_id: piId })
      .eq("id", row.id);
    return jsonResponse(
      {
        ok: false,
        status: "charge_failed",
        error: err?.message || "Card charge failed.",
        decline_code: err?.code || null,
      },
      { status: 402 },
    );
  }

  if (pi.status !== "succeeded") {
    await db
      .from("bar_reservations")
      .update({ hold_status: "charge_failed", noshow_payment_intent_id: pi.id })
      .eq("id", row.id);
    return jsonResponse(
      { ok: false, status: "charge_failed", error: `Charge not completed (${pi.status}).`, payment_intent_status: pi.status },
      { status: 402 },
    );
  }

  const { error: updErr } = await db
    .from("bar_reservations")
    .update({
      noshow_payment_intent_id: pi.id,
      charged_at: new Date().toISOString(),
      hold_status: "charged",
    })
    .eq("id", row.id);
  if (updErr) {
    // Money moved but the stamp failed — loud error so it's reconciled.
    return jsonResponse(
      { ok: false, error: `Charged on Stripe but DB stamp failed: ${updErr.message}`, payment_intent_id: pi.id },
      { status: 500 },
    );
  }

  return jsonResponse({ ok: true, status: "charged", charged_pence: amount, payment_intent_id: pi.id });
});
