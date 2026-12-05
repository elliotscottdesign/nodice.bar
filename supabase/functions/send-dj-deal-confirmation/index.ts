// =============================================================
// send-dj-deal-confirmation — email + SMS a DJ drinks-deal code
// =============================================================
// POST /functions/v1/send-dj-deal-confirmation  { entry_id }
//
// Fired by stripe-webhook when a DJ early-bird drinks deal is paid. Sends the
// buyer their unique redemption code by EMAIL (Resend) and TEXT (Twilio), to
// show at the bar. ENTRY IS ALWAYS FREE — the email/SMS say so and never use
// ticket/admission wording. Idempotent-ish: the webhook only calls it on the
// fresh paid transition, but re-sends are harmless.
//
// Auth: called by the webhook with the service-role key as a Bearer token
// (a valid JWT to Edge Functions), so JWT verification can stay ON.
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
// Same Twilio secrets the food-order / kiosk functions already use.
const TW_SID = Deno.env.get("TWILIO_ACCOUNT_SID") ?? "";
const TW_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") ?? "";
const TW_SMS_FROM = Deno.env.get("TWILIO_SMS_FROM") || "NoDice";

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const FROM = "No Dice <info@nodice.bar>";
const REPLY_TO = "info@nodice.bar";
const WORDMARK = "https://nodice.bar/nodice-wordmark.png";
const VENUE = "No Dice · Arch 407, Mentmore Terrace, London Fields, E8 3PH";

function formatDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}
function formatPounds(pence: number): string {
  return pence % 100 === 0 ? `£${pence / 100}` : `£${(pence / 100).toFixed(2)}`;
}
// UK mobile → E.164 for Twilio.
function toE164(uk: string): string | null {
  const n = String(uk ?? "").replace(/[^0-9]/g, "");
  if (/^07\d{9}$/.test(n)) return "+44" + n.slice(1);
  return null;
}

async function sendSMS(to: string, bodyText: string): Promise<boolean> {
  if (!TW_SID || !TW_TOKEN) return false;
  const e164 = toE164(to);
  if (!e164) return false;
  try {
    const r = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`),
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ From: TW_SMS_FROM, To: e164, Body: bodyText }),
      },
    );
    return r.ok;
  } catch {
    return false;
  }
}

function emailHtml(opts: {
  name: string;
  nightName: string;
  dateLabel: string;
  dealLabel: string;
  code: string;
  price: string;
}): string {
  return `<!doctype html><html><body style="margin:0;background:#0c0c0c;font-family:Inter,system-ui,-apple-system,sans-serif;color:#F5EFE3;">
<div style="max-width:560px;margin:0 auto;padding:32px 24px;">
  <img src="${WORDMARK}" alt="No Dice" width="140" style="display:block;margin:0 auto 24px;" />
  <div style="text-align:center;font-size:11px;font-weight:700;letter-spacing:0.28em;text-transform:uppercase;color:#DA1B33;">Early Bird Deal</div>
  <h1 style="text-align:center;font-size:28px;line-height:1.1;margin:10px 0 4px;color:#F5EFE3;">${opts.nightName}</h1>
  <div style="text-align:center;font-size:15px;color:rgba(245,239,227,0.75);margin-bottom:20px;">${opts.dateLabel}</div>
  <p style="font-size:15px;line-height:1.6;color:rgba(245,239,227,0.85);">Hi ${opts.name}, you're sorted. You've bought the Early Bird Deal — <strong>${opts.dealLabel}</strong> for ${opts.price}. Show this code at the bar on the night to claim your drink.</p>
  <div style="margin:24px 0;padding:20px;border:1px solid rgba(245,239,227,0.15);border-radius:14px;text-align:center;background:rgba(255,255,255,0.03);">
    <div style="font-size:10px;font-weight:700;letter-spacing:0.3em;text-transform:uppercase;color:rgba(245,239,227,0.55);">Your code</div>
    <div style="font-size:34px;font-weight:700;letter-spacing:0.12em;margin-top:8px;color:#46B4A5;">${opts.code}</div>
  </div>
  <div style="padding:14px 16px;border:1px solid rgba(70,180,165,0.35);border-radius:12px;background:rgba(70,180,165,0.08);font-size:14px;line-height:1.5;color:rgba(245,239,227,0.9);">
    🎟️ <strong>Entry is free</strong> — no door charge, just turn up. This code is for your pre-bought drink, redeemed once at the bar. All proceeds go to the DJ on the night.
  </div>
  <p style="font-size:13px;line-height:1.6;color:rgba(245,239,227,0.6);margin-top:20px;">Keep this handy on your phone. Questions? Just reply to this email. See you on the night — <a href="https://nodice.bar/events" style="color:rgba(245,239,227,0.6);">nodice.bar</a></p>
  <p style="font-size:12px;color:rgba(245,239,227,0.4);margin-top:16px;">${VENUE}</p>
</div></body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let entryId = "";
  try {
    const b = await req.json();
    entryId = String(b?.entry_id ?? "");
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (!entryId) return json({ error: "entry_id required" }, 400);

  const { data: entry, error } = await db
    .from("event_entries")
    .select(
      "id, attendee_name, attendee_email, attendee_phone, amount_paid_pence, redemption_code, event_id, ticket_type_id",
    )
    .eq("id", entryId)
    .maybeSingle();
  if (error) return json({ error: error.message }, 500);
  if (!entry || !entry.redemption_code) {
    return json({ error: "entry not found or has no code" }, 404);
  }

  const { data: ev } = await db
    .from("events")
    .select("name, event_date")
    .eq("id", entry.event_id)
    .maybeSingle();
  const { data: tt } = await db
    .from("ticket_types")
    .select("name")
    .eq("id", entry.ticket_type_id)
    .maybeSingle();

  const nightName = (ev?.name as string) || "No Dice";
  const dateLabel = ev?.event_date ? formatDate(ev.event_date as string) : "";
  const dealLabel = (tt?.name as string) || "Early Bird Deal";
  const price =
    entry.amount_paid_pence != null ? formatPounds(Number(entry.amount_paid_pence)) : "";
  const name = (entry.attendee_name as string)?.split(" ")[0] || "there";
  const code = entry.redemption_code as string;

  // ── SMS (best-effort) ──
  const smsBody =
    `No Dice — your Early Bird Deal for ${nightName}${dateLabel ? ` (${dateLabel})` : ""}. ` +
    `Show code ${code} at the bar for your drink. Entry is free. nodice.bar/events`;
  const smsOk = await sendSMS(entry.attendee_phone as string, smsBody);

  // ── Email ──
  let emailOk = false;
  let emailError: string | null = null;
  if (!RESEND_API_KEY) {
    emailError = "RESEND_API_KEY not configured";
  } else {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: FROM,
          to: [entry.attendee_email],
          reply_to: REPLY_TO,
          subject: `Your No Dice Early Bird Deal — ${nightName} (${code})`,
          html: emailHtml({ name, nightName, dateLabel, dealLabel, code, price }),
        }),
      });
      emailOk = res.ok;
      if (!res.ok) emailError = await res.text().catch(() => `HTTP ${res.status}`);
    } catch (e) {
      emailError = e instanceof Error ? e.message : String(e);
    }
  }

  return json({ ok: emailOk || smsOk, emailOk, smsOk, emailError });
});
