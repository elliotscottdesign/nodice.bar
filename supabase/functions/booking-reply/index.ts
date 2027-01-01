// =============================================================
// booking-reply — email a free-text reply to a golf / pool customer
// =============================================================
// POST /functions/v1/booking-reply
// Body: { source: "bookings" | "bar_reservations", id: string,
//         subject?: string, body: string }
//
// The booking equivalent of the CRM's enquiry-reply. A customer can leave a
// note/question on their booking ("2 of us playing, buy 1 get 1 free?"); this
// lets the office answer it straight from the golf bookings table or the pool
// (bar_reservations) list. Emails the typed message from info@nodice.bar
// (reply-to info@ so their reply lands in the inbox), quoting the customer's
// original note underneath so it reads like a normal email thread.
//
// Send-only: it does not change the booking. Office-initiated; called with the
// anon key as bearer, like the other admin edge calls. Deploy:
//   supabase functions deploy booking-reply --project-ref rntcujcpsozvuxvmlejv
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SENDER = "No Dice <info@nodice.bar>";
const REPLY_TO = "info@nodice.bar";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function esc(s: unknown): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function textToHtml(bodyText: string): string {
  return bodyText
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;">${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

// The quoted customer note beneath the reply, so they see what we're answering.
function buildQuote(note: string, whoName: string): string {
  const raw = (note ?? "").trim();
  if (!raw) return "";
  const original = raw.length > 2000 ? raw.slice(0, 2000) + "\n…" : raw;
  const who = (whoName ?? "").trim() || "You";
  return (
    `<div style="margin-top:24px;padding-top:16px;border-top:1px solid rgba(245,239,227,0.15);">` +
    `<p style="margin:0 0 10px;font-size:12px;color:rgba(245,239,227,0.5);">${esc(who)} wrote on your booking:</p>` +
    `<blockquote style="margin:0;padding:4px 0 4px 14px;border-left:2px solid rgba(245,239,227,0.25);color:rgba(245,239,227,0.6);font-size:14px;line-height:1.5;">` +
    `${esc(original).replace(/\n/g, "<br>")}` +
    `</blockquote></div>`
  );
}

function renderHtml(innerHtml: string): string {
  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"></head>
<body style="margin:0;padding:0;background:#000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#f5efe3;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#000;"><tr><td align="center" style="padding:28px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
      <tr><td align="center" style="padding:12px 0 20px;">
        <img src="https://nodice.bar/nodice-wordmark.png" alt="No Dice" style="display:block;width:180px;max-width:70%;height:auto;border:0;">
      </td></tr>
      <tr><td style="background:#0c0c0c;border:1px solid rgba(245,239,227,0.1);border-radius:16px;padding:28px;font-size:15px;line-height:1.55;color:#f5efe3;">
        ${innerHtml}
      </td></tr>
      <tr><td align="center" style="padding:20px 0 8px;font-size:11px;color:rgba(245,239,227,0.4);line-height:1.6;">
        No Dice · Arch 407, Mentmore Terrace, London Fields, Hackney, E8 3PH<br>
        <a href="https://nodice.bar" style="color:rgba(245,239,227,0.6);text-decoration:underline;">nodice.bar</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY not configured" }, 500);

  let b: { source?: string; id?: string; subject?: string; body?: string };
  try {
    b = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }

  const source = (b.source ?? "").trim();
  const id = (b.id ?? "").trim();
  const message = (b.body ?? "").trim();
  if (source !== "bookings" && source !== "bar_reservations") {
    return json({ error: "source must be 'bookings' or 'bar_reservations'" }, 400);
  }
  if (!id) return json({ error: "id is required" }, 400);
  if (!message) return json({ error: "Write a message to send." }, 400);
  if (message.length > 5000) return json({ error: "Message is too long (max 5000 chars)." }, 400);

  // Load the customer's email, name and original note from the right table.
  let email = "";
  let name = "";
  let note = "";
  if (source === "bookings") {
    const { data, error } = await db
      .from("bookings")
      .select("customer_email, customer_name, notes")
      .eq("id", id)
      .maybeSingle();
    if (error) return json({ error: `Lookup failed: ${error.message}` }, 500);
    if (!data) return json({ error: "Booking not found" }, 404);
    email = (data.customer_email ?? "").trim();
    name = (data.customer_name ?? "").trim();
    note = (data.notes ?? "").trim();
  } else {
    const { data, error } = await db
      .from("bar_reservations")
      .select("email, name, notes")
      .eq("id", id)
      .maybeSingle();
    if (error) return json({ error: `Lookup failed: ${error.message}` }, 500);
    if (!data) return json({ error: "Reservation not found" }, 404);
    email = (data.email ?? "").trim();
    name = (data.name ?? "").trim();
    note = (data.notes ?? "").trim();
  }

  if (!EMAIL_RE.test(email)) {
    return json({ error: "This booking has no valid email to reply to." }, 400);
  }

  const subject = (b.subject ?? "").trim() || "Re: your No Dice booking";
  const greeting = name ? `<p style="margin:0 0 14px;">Hi ${esc(name.split(" ")[0])},</p>` : "";
  const inner = greeting + textToHtml(message) + buildQuote(note, name);
  const html = renderHtml(inner);
  const text =
    (name ? `Hi ${name.split(" ")[0]},\n\n` : "") +
    message +
    (note ? `\n\n— On your booking you wrote:\n> ${note.replace(/\n/g, "\n> ")}` : "");

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: SENDER,
        to: [email],
        reply_to: REPLY_TO,
        subject,
        html,
        text,
      }),
    });
    if (!res.ok) {
      const t = await res.text();
      return json({ error: `Email send failed: HTTP ${res.status} ${t}` }, 502);
    }
  } catch (e) {
    return json({ error: `Email send errored: ${e instanceof Error ? e.message : String(e)}` }, 502);
  }

  return json({ ok: true, emailed_to: email });
});
