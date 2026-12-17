// =============================================================
// enquiry-sent-sync — append Gmail thread messages onto the CRM thread
// =============================================================
// POST /functions/v1/enquiry-sent-sync
// Body (thread sync): { app: "nodice-crm-scanner", items: [
//   { gmail_message_id, sent_at (ISO), subject, body,
//     direction?: "in" | "out",      // default "out" (older scanners)
//     from_email?, to_email?, thread_message_ids?: string[] }
// ] }
//
// Also serves a scanner liveness heartbeat for the CRM's "Last synced" chip:
//   { app, heartbeat: true }  → records now() (app-tag guarded). The scanner
//                               pings this once per run, synced or not.
//   { read_heartbeat: true }  → { last_run: <iso|null> }. OPEN (no app tag) so
//                               the CRM board reads it with just the anon key.
//
// The Gmail scanner reads recent conversations (Sent + Inbox) and posts every
// message in them here. For each we find the matching enquiry and append it to
// its thread — so the CRM shows the FULL back-and-forth, not just the first
// email: staff replies typed straight into Gmail (direction 'out'), AND customer
// follow-ups that arrive in an existing thread (direction 'in').
//
// Matching (most accurate first):
//  1. By Gmail THREAD — the scanner sends thread_message_ids (every message id in
//     the Gmail thread). The enquiry whose stored email_message_id (its original
//     email) is one of those ids is the exact enquiry this message belongs to.
//     Right even when a customer has several enquiries.
//  2. Fallback (outbound only): the most recent enquiry for the recipient's
//     email. Inbound is thread-only (the recipient is us, not the customer).
//
// Dedupe:
//  - Skip a message whose gmail_message_id is already on the enquiry.
//  - Skip the enquiry's ORIGINAL email (gmail_message_id == its email_message_id)
//    — that one was logged when the enquiry was created.
//  - Outbound only: if the CRM already logged an 'out' via='crm' within ±15 min
//    (the reply was sent FROM the CRM, which also lands in Sent), skip to avoid a
//    double, and stamp the gmail id on that CRM row.
//
// Idempotent, so it can run every scan. Guard: the fixed app tag. Deploy
// --no-verify-jwt.
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};
function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
}

const APP_TAG = "nodice-crm-scanner";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Item = {
  gmail_message_id?: string;
  sent_at?: string;
  subject?: string;
  body?: string;
  direction?: string; // "in" | "out" (default "out")
  from_email?: string;
  to_email?: string;
  thread_message_ids?: string[];
};

type Enq = { id: string; anchor: string | null };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let b: { app?: string; items?: Item[]; heartbeat?: boolean; read_heartbeat?: boolean };
  try { b = await req.json(); } catch { return json({ error: "Invalid JSON body" }, 400); }

  // Heartbeat READ — open (no app tag needed), so the CRM board can show a
  // "Last synced — Xm ago" chip with just the anon key. Returns when the scanner
  // last pinged (ISO), or null if it never has. Non-sensitive (a timestamp).
  if (b.read_heartbeat) {
    const { data } = await db
      .from("crm_settings")
      .select("value")
      .eq("key", "scanner_last_run")
      .maybeSingle();
    return json({ last_run: (data?.value as string) ?? null });
  }

  if (b.app !== APP_TAG) return json({ error: "unauthorized" }, 401);

  // Heartbeat WRITE — the scanner pings once per trigger run (even when nothing
  // synced), so "last synced" reflects that the scanner is alive, not just that
  // mail moved. Stored in the existing crm_settings key/value store (no new
  // table). Guarded by the app tag like every other write here.
  if (b.heartbeat) {
    const now = new Date().toISOString();
    await db
      .from("crm_settings")
      .upsert({ key: "scanner_last_run", value: now, updated_at: now }, { onConflict: "key" })
      .then(() => {}, () => {});
    return json({ ok: true, heartbeat: true, last_run: now });
  }

  const items = Array.isArray(b.items) ? b.items : [];

  let logged = 0, skipped = 0;
  for (const it of items) {
    const gid = (it.gmail_message_id ?? "").trim();
    const when = (it.sent_at ?? "").trim();
    const dir = it.direction === "in" ? "in" : "out";
    const to = (it.to_email ?? "").trim().toLowerCase();
    if (!gid || !when) { skipped++; continue; }
    // Outbound needs either a thread or a recipient to match on; inbound is
    // thread-only (its recipient is us).
    const threadIds = Array.isArray(it.thread_message_ids)
      ? it.thread_message_ids.filter((x) => typeof x === "string" && x.trim()).slice(0, 200)
      : [];
    if (!threadIds.length && (dir === "in" || !EMAIL_RE.test(to))) { skipped++; continue; }

    // 1. Exact match by Gmail thread.
    let enq: Enq | null = null;
    if (threadIds.length) {
      const { data: byThread } = await db
        .from("enquiries")
        .select("id, email_message_id, created_at")
        .in("email_message_id", threadIds)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (byThread) enq = { id: byThread.id as string, anchor: (byThread as { email_message_id?: string }).email_message_id ?? null };
    }
    // 2. Fallback (outbound only): most recent enquiry for the recipient email.
    if (!enq && dir === "out" && EMAIL_RE.test(to)) {
      const { data: byEmail } = await db
        .from("enquiries")
        .select("id, email_message_id")
        .ilike("contact_email", to)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (byEmail) enq = { id: byEmail.id as string, anchor: (byEmail as { email_message_id?: string }).email_message_id ?? null };
    }
    if (!enq) { skipped++; continue; }

    // The enquiry's original email was logged at creation — never re-add it.
    if (enq.anchor && gid === enq.anchor) { skipped++; continue; }

    // Already captured this exact message on this enquiry?
    const { data: dupe } = await db
      .from("enquiry_messages")
      .select("id")
      .eq("enquiry_id", enq.id)
      .eq("gmail_message_id", gid)
      .limit(1)
      .maybeSingle();
    if (dupe) { skipped++; continue; }

    // Outbound: is this the CRM-sent reply landing in Sent? Skip if a via='crm'
    // out exists within ±15 min, and stamp the gmail id on it.
    if (dir === "out") {
      const t = new Date(when).getTime();
      const lo = new Date(t - 15 * 60 * 1000).toISOString();
      const hi = new Date(t + 15 * 60 * 1000).toISOString();
      const { data: crmOut } = await db
        .from("enquiry_messages")
        .select("id")
        .eq("enquiry_id", enq.id)
        .eq("direction", "out")
        .eq("via", "crm")
        .gte("created_at", lo)
        .lte("created_at", hi)
        .limit(1)
        .maybeSingle();
      if (crmOut) {
        await db.from("enquiry_messages").update({ gmail_message_id: gid }).eq("id", crmOut.id).then(() => {}, () => {});
        skipped++;
        continue;
      }
    }

    const { error: insErr } = await db.from("enquiry_messages").insert({
      enquiry_id: enq.id,
      direction: dir,
      channel: "email",
      via: "email",
      gmail_message_id: gid,
      subject: (it.subject ?? "").slice(0, 300),
      body: (it.body ?? "").slice(0, 8000),
      created_at: when,
    });
    if (insErr) { skipped++; continue; }

    // Stamp last_emailed_at when WE emailed the customer, so "needs a reply"
    // reflects the real last contact. (Best-effort.)
    if (dir === "out") {
      await db.from("enquiries").update({ last_emailed_at: when }).eq("id", enq.id).then(() => {}, () => {});
    }
    logged++;
  }

  return json({ ok: true, logged, skipped });
});
