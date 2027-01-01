// =============================================================
// golf-paylink — office creates a golf booking + a Stripe PAY LINK
// =============================================================
// POST /functions/v1/golf-paylink
// Body:
//   {
//     slot_date: "YYYY-MM-DD",
//     slot_time: "HH:MM",
//     customer_name: string,
//     customer_email?: string,   // if real, the link is emailed to them
//     customer_phone?: string,
//     tickets: [{ name: string, quantity: number }],  // names match `tickets`
//     notes?: string
//   }
//
// The golf equivalent of the CRM's "send pay link" (enquiry-payment). The
// office takes a phone / walk-up booking and, instead of "paid at venue" or
// "comp", sends the customer a link to pay online in their own time:
//   1. Insert the booking as PENDING (holds nothing the public flow wouldn't —
//      it simply shows as "awaiting payment" in the bookings list). Same
//      bookings / booking_slots / booking_tickets rows the manual form writes.
//   2. Build ONE Stripe Payment Link over the ticket lines (inline prices,
//      single completed session so it can't be paid twice) — the proven
//      pool-addon / enquiry-payment shape.
//   3. Stamp pay_url + pay_link_id on the booking.
//   4. If a real email is given, email the customer the link from info@ via
//      Resend (the same channel as every other No Dice email).
//
// Like enquiry-payment, this DELIBERATELY does not touch the shared
// stripe-webhook. metadata.kind='golf_paylink' + booking_id is set so a
// future webhook branch can auto-settle it; until then the booking stays
// PENDING and the office confirms it once Stripe shows the payment (the
// bookings admin already has a Pending filter + a confirm action).
//
// Office-initiated; called with the anon key as bearer, same as the other
// admin edge calls (enquiry-payment, pool-addon). Deploy WITHOUT
// --no-verify-jwt (the anon key is a valid JWT):
//   supabase functions deploy golf-paylink --project-ref rntcujcpsozvuxvmlejv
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
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM_EMAIL = "info@nodice.bar";

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

// A real-looking email (quick guard so we never email a placeholder).
function looksLikeRealEmail(e: string): boolean {
  const s = (e || "").trim();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) && !/example\.com$/i.test(s);
}

function poundsFromPence(p: number): string {
  return p % 100 === 0 ? `£${p / 100}` : `£${(p / 100).toFixed(2)}`;
}

// Short, phone-friendly reference, same shape as the manual golf booking.
function manualGolfRef(): string {
  const r = () => Math.random().toString(36).slice(2, 6).toUpperCase();
  return `ND-${r()}-${r()}`;
}

function formatWhen(dateIso: string, time: string): string {
  try {
    const d = new Date(`${dateIso}T00:00:00`);
    const day = d.toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
    const [h, m] = time.split(":").map(Number);
    const ampm = h >= 12 ? "pm" : "am";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    const t = m ? `${h12}:${String(m).padStart(2, "0")}${ampm}` : `${h12}${ampm}`;
    return `${day} at ${t}`;
  } catch {
    return `${dateIso} ${time}`;
  }
}

Deno.serve(async (req) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;
  if (req.method !== "POST") {
    return jsonResponse({ error: "POST only" }, { status: 405 });
  }
  if (!STRIPE_SECRET_KEY) {
    return jsonResponse({ error: "STRIPE_SECRET_KEY not configured" }, { status: 500 });
  }

  let body: {
    slot_date?: string;
    slot_time?: string;
    customer_name?: string;
    customer_email?: string;
    customer_phone?: string;
    tickets?: { name?: string; quantity?: number }[];
    notes?: string;
  };
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  const slotDate = (body.slot_date ?? "").trim();
  const slotTime = (body.slot_time ?? "").trim();
  const customerName = (body.customer_name ?? "").trim();
  const customerEmail = (body.customer_email ?? "").trim();
  const customerPhone = (body.customer_phone ?? "").trim();
  const notes = (body.notes ?? "").trim();

  if (!slotDate || !slotTime) {
    return jsonResponse({ error: "slot_date and slot_time are required" }, { status: 400 });
  }
  if (!customerName) {
    return jsonResponse({ error: "customer_name is required" }, { status: 400 });
  }

  const wanted = (body.tickets ?? [])
    .map((t) => ({ name: String(t?.name ?? "").trim(), quantity: Math.round(Number(t?.quantity ?? 0)) }))
    .filter((t) => t.name && t.quantity > 0);
  if (!wanted.length) {
    return jsonResponse({ error: "Add at least one player / ticket." }, { status: 400 });
  }

  // Golf venue (slug 'hackney') + the active ticket rows we're selling.
  const [{ data: venue, error: venueErr }, { data: ticketRows, error: tErr }] =
    await Promise.all([
      db.from("venues").select("id, name").eq("slug", "hackney").single(),
      db.from("tickets").select("id, name, price_pence").eq("active", true),
    ]);
  if (venueErr || !venue) {
    return jsonResponse({ error: venueErr?.message || "Golf venue not found" }, { status: 500 });
  }
  if (tErr) return jsonResponse({ error: tErr.message }, { status: 500 });

  const ticketByName = new Map((ticketRows ?? []).map((t) => [t.name, t]));

  let subtotal = 0;
  const ticketLineData: { ticket_id: string; quantity: number; unit_price_pence: number }[] = [];
  const stripeLines: { name: string; unit_pence: number; quantity: number }[] = [];
  for (const l of wanted) {
    const t = ticketByName.get(l.name);
    if (!t) return jsonResponse({ error: `Ticket "${l.name}" not found` }, { status: 400 });
    subtotal += t.price_pence * l.quantity;
    ticketLineData.push({ ticket_id: t.id, quantity: l.quantity, unit_price_pence: t.price_pence });
    stripeLines.push({ name: l.name, unit_pence: t.price_pence, quantity: l.quantity });
  }
  const partySize = wanted.reduce((n, l) => n + l.quantity, 0);
  const total = subtotal;
  if (total < 100) {
    return jsonResponse({ error: "A pay link needs a total of at least £1." }, { status: 400 });
  }
  if (total > 10_000_00) {
    return jsonResponse({ error: "Total looks too large (max £10,000)." }, { status: 400 });
  }

  // ---------- 1. Insert the PENDING booking ----------
  const reference = manualGolfRef();
  const { data: booking, error: bErr } = await db
    .from("bookings")
    .insert({
      reference,
      venue_id: venue.id,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone || null,
      heard_from: "Manual admin entry (pay link)",
      marketing_opt_in: false,
      notes: notes ? notes.slice(0, 500) : null,
      party_size: partySize,
      subtotal_pence: subtotal,
      discount_pence: 0,
      total_pence: total,
      currency: "gbp",
      status: "pending",
    })
    .select("id, reference")
    .single();
  if (bErr || !booking) {
    return jsonResponse({ error: bErr?.message || "Booking insert failed" }, { status: 500 });
  }

  const { error: sErr } = await db.from("booking_slots").insert({
    booking_id: booking.id,
    slot_date: slotDate,
    slot_time: slotTime,
    count: partySize,
  });
  if (sErr) {
    await db.from("bookings").delete().eq("id", booking.id);
    return jsonResponse({ error: `Slot insert failed: ${sErr.message}` }, { status: 500 });
  }

  const { error: tlErr } = await db
    .from("booking_tickets")
    .insert(ticketLineData.map((t) => ({ ...t, booking_id: booking.id })));
  if (tlErr) {
    await db.from("booking_slots").delete().eq("booking_id", booking.id);
    await db.from("bookings").delete().eq("id", booking.id);
    return jsonResponse({ error: `Ticket lines failed: ${tlErr.message}` }, { status: 500 });
  }

  // ---------- 2. Stripe Payment Link (one-off, single session) ----------
  let payUrl: string;
  let payLinkId: string;
  try {
    const meta = { kind: "golf_paylink", booking_id: booking.id, reference };
    const linkItems: { price: string; quantity: number }[] = [];
    for (const row of stripeLines) {
      const price = await stripe.prices.create({
        currency: "gbp",
        unit_amount: row.unit_pence,
        product_data: { name: `${row.name} — No Dice Crazy Golf` },
      });
      linkItems.push({ price: price.id, quantity: row.quantity });
    }
    const link = await stripe.paymentLinks.create({
      line_items: linkItems,
      metadata: meta,
      payment_intent_data: { metadata: meta },
      restrictions: { completed_sessions: { limit: 1 } },
      after_completion: {
        type: "hosted_confirmation",
        hosted_confirmation: {
          custom_message:
            "Thanks — payment received. See you at No Dice, London Fields!",
        },
      },
    });
    if (!link.url) throw new Error("Stripe returned no link URL");
    payUrl = link.url;
    payLinkId = link.id;
  } catch (e) {
    // Roll the booking back so we never leave an unpayable pending row.
    await db.from("booking_tickets").delete().eq("booking_id", booking.id);
    await db.from("booking_slots").delete().eq("booking_id", booking.id);
    await db.from("bookings").delete().eq("id", booking.id);
    return jsonResponse(
      { error: `Stripe payment link failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 502 },
    );
  }

  // ---------- 3. Stamp the link on the booking ----------
  const { error: updErr } = await db
    .from("bookings")
    .update({ pay_url: payUrl, pay_link_id: payLinkId })
    .eq("id", booking.id);
  // A failed stamp is non-fatal — the link is live and returned below.

  // ---------- 4. Email the customer the link (if a real email) ----------
  let emailed = false;
  if (looksLikeRealEmail(customerEmail) && RESEND_API_KEY) {
    const when = formatWhen(slotDate, slotTime);
    const html = `
      <div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#111">
        <h2 style="margin:0 0 12px">Your No Dice golf booking</h2>
        <p style="margin:0 0 8px">Hi ${customerName.split(" ")[0] || "there"},</p>
        <p style="margin:0 0 8px">Here's the link to pay for your crazy golf booking
        on <strong>${when}</strong> — ${partySize} player${partySize === 1 ? "" : "s"},
        total <strong>${poundsFromPence(total)}</strong>.</p>
        <p style="margin:16px 0">
          <a href="${payUrl}" style="background:#e6007e;color:#fff;text-decoration:none;
          padding:12px 22px;border-radius:999px;font-weight:bold;display:inline-block">
          Pay ${poundsFromPence(total)} now</a>
        </p>
        <p style="margin:0 0 8px;font-size:13px;color:#555">Booking ref ${reference}.
        Your slot is held until the payment is made.</p>
        <p style="margin:16px 0 0;font-size:13px;color:#555">See you soon,<br/>No Dice,
        London Fields</p>
      </div>`;
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: `No Dice <${FROM_EMAIL}>`,
          to: [customerEmail],
          reply_to: FROM_EMAIL,
          subject: `Pay for your No Dice golf booking — ${poundsFromPence(total)}`,
          html,
        }),
      });
      emailed = res.ok;
    } catch {
      emailed = false;
    }
  }

  return jsonResponse({
    reference: booking.reference,
    booking_id: booking.id,
    pay_url: payUrl,
    total_pence: total,
    emailed,
    stamp_warning: updErr ? updErr.message : undefined,
  });
});
