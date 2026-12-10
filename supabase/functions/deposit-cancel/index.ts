// =============================================================
// No Dice — deposit-cancel  (customer self-service)
// =============================================================
// POST /functions/v1/deposit-cancel
// Body: { deposit_token: string }
//
// The "manage / cancel my booking" action behind the deposit link.
// Founder rule (LOCKED 3 Dec 2026): a booking cancelled 24h+ before the
// reservation is released free. Inside 24h we refuse (423) with the
// policy — the card stays saved so the team can still charge the no-show.
//
// No Stripe call: because we only SAVED a card (never held funds), a
// cancellation just marks the row released. Nothing to refund.
// =============================================================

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

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const CANCEL_WINDOW_HOURS = 24;
const CANCEL_WINDOW_MS = CANCEL_WINDOW_HOURS * 60 * 60 * 1000;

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
    .select("id, reservation_date, start_time, hold_status, cancelled_at, charged_at")
    .eq("deposit_token", token)
    .maybeSingle();
  if (error) return jsonResponse({ error: `DB error: ${error.message}` }, { status: 500 });
  if (!row) return jsonResponse({ error: "not_found" }, { status: 404 });

  // Idempotent / terminal states.
  if (row.hold_status === "cancelled" || row.cancelled_at) {
    return jsonResponse({ ok: true, released: true, already: true });
  }
  if (row.hold_status === "charged" || row.charged_at) {
    return jsonResponse(
      { ok: false, error: "This booking has already been settled and can't be cancelled here." },
      { status: 409 },
    );
  }

  const resMs = reservationMs(row.reservation_date, row.start_time);
  const msUntil = resMs - Date.now();
  if (msUntil < CANCEL_WINDOW_MS) {
    return jsonResponse(
      {
        ok: false,
        error:
          `Free cancellation closes ${CANCEL_WINDOW_HOURS} hours before your booking. ` +
          `It's now inside that window, so this one can't be cancelled online — ` +
          `give us a call or pop in and we'll help.`,
      },
      { status: 423 },
    );
  }

  const nowIso = new Date().toISOString();
  const { error: updErr } = await db
    .from("bar_reservations")
    .update({ hold_status: "cancelled", cancelled_at: nowIso, status: "cancelled" })
    .eq("id", row.id);
  if (updErr) {
    return jsonResponse({ error: `DB update error: ${updErr.message}` }, { status: 500 });
  }

  return jsonResponse({ ok: true, released: true });
});
