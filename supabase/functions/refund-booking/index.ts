// =============================================================
// refund-booking — issue a real Stripe refund from the admin bookings area
// =============================================================
// POST /functions/v1/refund-booking
// Body: {
//   source_table: "bar_reservations" | "tournament_entries" | "bookings",
//   source_id: string,                 // the booking/entry row id
//   line: "fee" | "extras" | "entry" | "payment",
//   amount_pence?: number,             // default = full remaining on that payment
//   reason?: string
// }
//
// Replaces the old "link out to Stripe and refund by hand" flow: the office
// clicks Refund on a booking and the money actually goes back. Works for pool
// & table bookings (the booking fee/deposit AND separately the paid extras —
// golf/tokens), special-event & tournament entries, and other bookings.
//
// SAFETY:
//  • Admin-only. verify_jwt is on, AND we require a real logged-in Supabase Auth
//    user (not the bare anon key) — the browser sends the admin's session token.
//    A refund moves money OUT, so the public anon key is NOT enough.
//  • The payment intent is NEVER taken from the request. It's read from the
//    booking row we loaded (or, for extras, resolved from that booking's own
//    Stripe payment link), so a caller can't refund an arbitrary charge.
//  • Double-refund proof: Stripe's own remaining amount (amount − amount_refunded)
//    is the cap. A fully-refunded payment returns "already refunded".
//  • Every refund is written to booking_refunds (audit + who did it).
//
// Deploy: supabase functions deploy refund-booking --project-ref <ref>
// (verify_jwt stays ON — do NOT pass --no-verify-jwt.)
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
function json(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { ...corsHeaders, "content-type": "application/json", ...(init.headers || {}) },
  });
}

const STRIPE_SECRET_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SOURCES = ["bar_reservations", "tournament_entries", "event_entries", "bookings"];
const LINES = ["fee", "extras", "entry", "payment"];

// Resolve the Stripe payment intent id for a given booking row + line. For a
// pool/table booking's extras the intent isn't stored, so we resolve it from the
// booking's own Stripe payment link (the one the extras were paid through).
async function resolvePaymentIntent(
  row: Record<string, unknown>,
  line: string,
): Promise<{ pi: string | null; err?: string }> {
  if (line === "extras") {
    const linkId = (row.extras_pay_link_id as string | null) ?? null;
    if (!linkId) return { pi: null, err: "This booking has no extras payment to refund." };
    // Payment Links spawn Checkout Sessions; find the paid one and read its PI.
    const sessions = await stripe.checkout.sessions.list({ payment_link: linkId, limit: 20 });
    const paid = sessions.data.find((s) => s.payment_status === "paid" && s.payment_intent);
    const pi = paid
      ? (typeof paid.payment_intent === "string" ? paid.payment_intent : paid.payment_intent?.id ?? null)
      : null;
    if (!pi) return { pi: null, err: "No completed extras payment found for this booking." };
    return { pi };
  }
  // fee / entry / payment → the intent stored on the row.
  const pi = (row.stripe_payment_intent_id as string | null) ?? null;
  if (!pi) return { pi: null, err: "This booking has no card payment on record to refund." };
  return { pi };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, { status: 405 });

  // ── Admin gate: require a real logged-in user, not the bare anon key ──
  const authz = req.headers.get("Authorization") ?? "";
  const token = authz.toLowerCase().startsWith("bearer ") ? authz.slice(7) : "";
  if (!token || token === SUPABASE_ANON_KEY) {
    return json({ error: "Sign in as an admin to issue refunds." }, { status: 401 });
  }
  let adminEmail = "";
  try {
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return json({ error: "Your admin session has expired — sign in again." }, { status: 401 });
    }
    adminEmail = userData.user.email ?? "";
  } catch {
    return json({ error: "Could not verify your admin session." }, { status: 401 });
  }

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: "Invalid JSON body" }, { status: 400 }); }

  const sourceTable = String(b.source_table ?? "").trim();
  const sourceId = String(b.source_id ?? "").trim();
  const line = String(b.line ?? "payment").trim();
  const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 300) : null;
  const requested = b.amount_pence === undefined || b.amount_pence === null
    ? null
    : Math.round(Number(b.amount_pence));

  if (!SOURCES.includes(sourceTable)) return json({ error: "Unknown booking type." }, { status: 400 });
  if (!sourceId) return json({ error: "Missing booking id." }, { status: 400 });
  if (!LINES.includes(line)) return json({ error: "Unknown payment line." }, { status: 400 });
  if (requested !== null && (!Number.isFinite(requested) || requested <= 0)) {
    return json({ error: "Enter a refund amount greater than zero." }, { status: 400 });
  }
  if (line === "extras" && sourceTable !== "bar_reservations") {
    return json({ error: "Only pool/table bookings have extras." }, { status: 400 });
  }

  // ── Load the booking row (service role) ──
  const { data: row, error: rowErr } = await db
    .from(sourceTable)
    .select("*")
    .eq("id", sourceId)
    .maybeSingle();
  if (rowErr) return json({ error: `Lookup failed: ${rowErr.message}` }, { status: 500 });
  if (!row) return json({ error: "Booking not found." }, { status: 404 });

  // ── Resolve the payment intent for this line (never from the request) ──
  const { pi, err: piErr } = await resolvePaymentIntent(row, line);
  if (!pi) return json({ error: piErr ?? "No payment to refund." }, { status: 400 });

  // ── Figure out what's left to refund, straight from Stripe (authoritative) ──
  let charged = 0;
  let alreadyRefunded = 0;
  try {
    const intent = await stripe.paymentIntents.retrieve(pi, { expand: ["latest_charge"] });
    const charge = intent.latest_charge && typeof intent.latest_charge !== "string"
      ? intent.latest_charge
      : null;
    if (charge) {
      charged = charge.amount ?? 0;
      alreadyRefunded = charge.amount_refunded ?? 0;
    } else {
      charged = intent.amount_received ?? intent.amount ?? 0;
    }
  } catch (e) {
    return json({ error: `Couldn't read the payment from Stripe: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }
  const remaining = Math.max(0, charged - alreadyRefunded);
  if (remaining <= 0) {
    return json({ error: "This payment has already been fully refunded." }, { status: 409 });
  }

  const amount = requested ?? remaining;
  if (amount > remaining) {
    return json({
      error: `That's more than is left on this payment. Up to £${(remaining / 100).toFixed(2)} can still be refunded.`,
      remaining_pence: remaining,
    }, { status: 400 });
  }

  // ── Do the refund ──
  let refundId = "";
  try {
    const refund = await stripe.refunds.create({
      payment_intent: pi,
      amount,
      reason: "requested_by_customer",
      metadata: { source_table: sourceTable, source_id: sourceId, line, by: adminEmail },
    });
    refundId = refund.id;
  } catch (e) {
    return json({ error: `Stripe refused the refund: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
  }

  // ── Record it (audit) ──
  const { error: insErr } = await db.from("booking_refunds").insert({
    source_table: sourceTable,
    source_id: sourceId,
    line,
    payment_intent_id: pi,
    amount_pence: amount,
    stripe_refund_id: refundId,
    reason,
    created_by: adminEmail,
  });
  if (insErr) {
    // The money IS refunded — don't fail the response over the audit write, but
    // say so, so it can be reconciled.
    console.error(`refund ${refundId} succeeded but audit insert failed: ${insErr.message}`);
  }

  // ── Reflect status on the booking when the payment is now fully refunded ──
  const fullyRefunded = amount >= remaining;
  if (fullyRefunded && line !== "extras") {
    const patch: Record<string, unknown> = { status: "refunded" };
    const { error: upErr } = await db.from(sourceTable).update(patch).eq("id", sourceId);
    if (upErr) console.error(`status update failed for ${sourceTable} ${sourceId}: ${upErr.message}`);
  }

  return json({
    ok: true,
    stripe_refund_id: refundId,
    refunded_pence: amount,
    remaining_pence: remaining - amount,
    fully_refunded: fullyRefunded,
  });
});
