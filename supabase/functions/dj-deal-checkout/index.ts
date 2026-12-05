// =============================================================
// dj-deal-checkout — buy a DJ night's early-bird drinks deal
// =============================================================
// POST /functions/v1/dj-deal-checkout
// Body (same shape the shared EventTicketBooking already sends):
//   { event_id, name, email, phone, marketing_opt_in }
//
// What's sold is NOT admission. ENTRY IS ALWAYS FREE. This buys a pre-bought
// "early-bird drinks deal" — one special drink from the day's menu — redeemed
// once at the bar TILL by a unique code. Each purchase is stored as an ordinary
// `event_entries` row on the DJ night's shadow events row (so it flows through
// the same /events de-dupe + promoter portal + paid-count triggers as every
// other ticketed event), PLUS a unique `redemption_code` the till reads.
//
// Flow (mirrors tournament-checkout — the proven, RLS-safe pattern):
//   1. Validate the body server-side.
//   2. Look up the events row; require it's a DJ drinks-deal event that's on
//      sale (dj_night_key set, requires_ticket, registration_open).
//   3. Look up the active ticket_type (the deal) for the price + label — never
//      trust a client price. Price must be > 0.
//   4. Capacity check (only if the event caps attendees).
//   5. Mint a unique redemption code.
//   6. Create a Stripe PaymentIntent, then INSERT the event_entries row (service
//      role) with the code + intent stamped, and stamp entry_id back onto the
//      intent for the webhook.
//   7. Return { entry_id, client_secret }.
//
// On payment success the stripe-webhook `dj_deal` handler flips the row to paid
// and texts + emails the buyer their code. The team-hub TILL lane reads the row
// and redeems the one drink.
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

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Accepts any real spelling of a UK mobile and returns canonical 07 form, or
// null when it isn't one. The buyer's code is TEXTED to this number, so it must
// be a real UK mobile.
function normUkMobile(v: unknown): string | null {
  let n = String(v ?? "").replace(/[^0-9+]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  if (n.startsWith("00")) n = n.slice(2);
  if (n.startsWith("44")) n = "0" + n.slice(2);
  return /^07\d{9}$/.test(n) ? n : null;
}

// A short, readable, hard-to-mistype code the bar reads off the till. Crockford
// base32 (no I/L/O/U, no 0/1 ambiguity) so "ND-7Q4K2P" can be spoken/typed. The
// DB unique index is the real guard; we retry on the rare collision.
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
function mintCode(): string {
  let s = "";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 6; i++) s += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return `ND-${s}`;
}

type DealInput = {
  event_id: string;
  name: string;
  email: string;
  phone: string;
  marketing_opt_in?: boolean;
};

function validate(
  body: Partial<DealInput>,
): { ok: true; input: DealInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Body must be a JSON object" };
  }
  if (!body.event_id || !UUID_RE.test(body.event_id)) {
    return { ok: false, error: "event_id must be a UUID" };
  }
  const name = String(body.name ?? "").trim();
  if (name.length < 2) return { ok: false, error: "Please enter your name." };
  const email = String(body.email ?? "").trim();
  if (!EMAIL_RE.test(email)) {
    return { ok: false, error: "Please enter a valid email so we can send your code." };
  }
  const phone = normUkMobile(body.phone);
  if (!phone) {
    return { ok: false, error: "Please enter a UK mobile (07…), we text you the code." };
  }
  return {
    ok: true,
    input: {
      event_id: body.event_id,
      name,
      email,
      phone,
      marketing_opt_in: Boolean(body.marketing_opt_in),
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "POST only" }, { status: 405 });
  }

  let body: Partial<DealInput>;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }
  const v = validate(body);
  if (!v.ok) return jsonResponse({ error: v.error }, { status: 400 });
  const input = v.input;

  // 2) The event — must be a DJ drinks-deal event that's on sale.
  const { data: ev, error: evErr } = await db
    .from("events")
    .select(
      "id, name, category, dj_night_key, requires_ticket, registration_open, bookable, max_attendees, paid_entries_count",
    )
    .eq("id", input.event_id)
    .maybeSingle();
  if (evErr) {
    return jsonResponse({ error: `DB error: ${evErr.message}` }, { status: 500 });
  }
  if (!ev || !ev.dj_night_key) {
    return jsonResponse({ error: "This isn't a DJ Early Bird Deal event." }, { status: 404 });
  }
  if (!ev.requires_ticket || !ev.registration_open || ev.bookable === false) {
    return jsonResponse(
      { error: "This Early Bird Deal isn't on sale right now." },
      { status: 409 },
    );
  }

  // 3) The deal tier — first active ticket_type. Server owns the price.
  const { data: tt, error: ttErr } = await db
    .from("ticket_types")
    .select("id, name, price_pence")
    .eq("event_id", ev.id)
    .eq("active", true)
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (ttErr) {
    return jsonResponse({ error: `DB error on deal lookup: ${ttErr.message}` }, { status: 500 });
  }
  if (!tt) {
    return jsonResponse({ error: "This Early Bird Deal has no price set yet." }, { status: 409 });
  }
  const pricePence = tt.price_pence ?? 0;
  if (pricePence <= 0) {
    return jsonResponse(
      { error: "This Early Bird Deal has no price set yet." },
      { status: 409 },
    );
  }

  // 4) Capacity — only when the event caps how many deals it sells.
  if (ev.max_attendees != null) {
    const FIFTEEN_MIN_AGO = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const { count, error: countErr } = await db
      .from("event_entries")
      .select("id", { count: "exact", head: true })
      .eq("event_id", ev.id)
      .or(
        `status.eq.paid,and(status.eq.pending_payment,created_at.gte.${FIFTEEN_MIN_AGO})`,
      );
    if (countErr) {
      return jsonResponse({ error: `Capacity check failed: ${countErr.message}` }, { status: 500 });
    }
    if ((count ?? 0) >= ev.max_attendees) {
      return jsonResponse(
        { error: "Sorry — this Early Bird Deal has sold out for the night." },
        { status: 409 },
      );
    }
  }

  // 5) + 6) Stripe FIRST so a failure never writes an orphan entry.
  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.create({
      amount: pricePence,
      currency: "gbp",
      receipt_email: input.email,
      description: `${ev.name} — Early Bird Deal (${tt.name})`,
      automatic_payment_methods: { enabled: true },
      metadata: {
        kind: "dj_deal",
        event_id: ev.id,
        dj_night_key: ev.dj_night_key,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse({ error: `Stripe create-intent failed: ${msg}` }, { status: 502 });
  }
  if (!intent.client_secret) {
    return jsonResponse({ error: "Stripe returned no client_secret" }, { status: 502 });
  }

  // INSERT the entry with a unique code + intent stamped. Retry on the (rare)
  // code collision — the partial unique index on redemption_code is the guard.
  let entryId: string | null = null;
  let lastErr = "";
  for (let attempt = 0; attempt < 5 && !entryId; attempt++) {
    const code = mintCode();
    const { data: entry, error: insertErr } = await db
      .from("event_entries")
      .insert({
        event_id: ev.id,
        ticket_type_id: tt.id,
        attendee_name: input.name,
        attendee_email: input.email,
        attendee_phone: input.phone,
        marketing_opt_in: input.marketing_opt_in,
        quantity: 1,
        status: "pending_payment",
        stripe_payment_intent_id: intent.id,
        redemption_code: code,
        redeemed: false,
      })
      .select("id")
      .single();
    if (!insertErr && entry) {
      entryId = entry.id;
      break;
    }
    lastErr = insertErr?.message ?? "unknown error";
    // 23505 = unique_violation → almost always the code; loop regenerates it.
    if (!/duplicate key|unique/i.test(lastErr)) break;
  }
  if (!entryId) {
    await stripe.paymentIntents
      .cancel(intent.id, { cancellation_reason: "abandoned" })
      .catch(() => {});
    return jsonResponse({ error: `Failed to save purchase: ${lastErr}` }, { status: 500 });
  }

  await stripe.paymentIntents
    .update(intent.id, { metadata: { ...intent.metadata, entry_id: entryId } })
    .catch((e) => console.warn(`Could not update PaymentIntent metadata: ${e}`));

  return jsonResponse({ entry_id: entryId, client_secret: intent.client_secret });
});
