// =============================================================
// scanner-watchdog — alert when the CRM email scanner goes silent
// =============================================================
// The Gmail scanner (Apps Script on elliot@nodice.bar) pings
// crm_settings.scanner_last_run every 5 minutes. If it stops — OAuth scope
// lost, trigger disabled, Apps Script quota — customer replies SILENTLY stop
// syncing onto the CRM board. That is exactly what happened ~10–15 Dec 2026:
// the scanner died for days and nobody knew until replies had piled up.
//
// This watchdog, run by pg_cron every 15 min, emails Elliot within ~45 min of
// the scanner going dark (and once more when it recovers), so an outage is
// caught in under an hour instead of a week. It only READS a timestamp and
// conditionally sends an email — it never touches enquiries or mail.
//
// Cooldown: while the scanner stays down it re-nudges at most every 6h, so a
// prolonged outage never spams. State is kept in crm_settings (no new table).
//
// Deploy: supabase functions deploy scanner-watchdog --no-verify-jwt
//         (pg_cron calls it with no JWT).
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

const ALERT_TO = "elliot@nodice.bar";
const SENDER = "No Dice CRM <info@nodice.bar>";
const STALE_MIN = 45; // alert when there's been no heartbeat for this long
const REMIND_HOURS = 6; // while still down, re-nudge at most this often

const db = createClient(SUPABASE_URL, SERVICE, { auth: { persistSession: false } });

function j(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
}

async function getSetting(key: string): Promise<string | null> {
  const { data } = await db.from("crm_settings").select("value").eq("key", key).maybeSingle();
  return (data?.value as string) ?? null;
}
async function setSetting(key: string, value: string) {
  const now = new Date().toISOString();
  await db.from("crm_settings").upsert({ key, value, updated_at: now }, { onConflict: "key" }).then(() => {}, () => {});
}

async function sendEmail(subject: string, html: string): Promise<boolean> {
  if (!RESEND_API_KEY) return false;
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: SENDER, to: [ALERT_TO], subject, html }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

Deno.serve(async () => {
  const lastRun = await getSetting("scanner_last_run");
  const now = Date.now();
  const lastMs = lastRun ? new Date(lastRun).getTime() : 0;
  const staleMin = lastRun ? Math.round((now - lastMs) / 60000) : 999999;
  const isStale = staleMin > STALE_MIN;

  const state = (await getSetting("scanner_watchdog_state")) ?? "up";
  const alertedAt = await getSetting("scanner_watchdog_alerted_at");
  const alertedHrsAgo = alertedAt ? (now - new Date(alertedAt).getTime()) / 3600000 : 999;

  let action = "none";

  if (isStale) {
    const firstAlert = state !== "down";
    const dueReminder = alertedHrsAgo >= REMIND_HOURS;
    if (firstAlert || dueReminder) {
      const human = lastRun ? `${staleMin} minutes ago (${lastRun})` : "never";
      await sendEmail(
        "⚠️ No Dice CRM email scanner has gone quiet",
        `<p>The CRM email scanner hasn't checked in for <b>${staleMin} minutes</b> (last run: ${human}).</p>
         <p>While it's down, <b>customer replies stop syncing onto the CRM board</b> — this is the fault that hit in mid-December.</p>
         <p><b>What to do:</b> open the Apps Script project on <b>elliot@nodice.bar</b> (the "CRM" script), check it's still authorised and its 5-minute trigger is on. If it asks to re-authorise, allow it.</p>
         <p>You'll get one more email here when it's syncing again.</p>`,
      );
      await setSetting("scanner_watchdog_state", "down");
      await setSetting("scanner_watchdog_alerted_at", new Date().toISOString());
      action = firstAlert ? "alerted-down" : "reminded";
    } else {
      action = "down-quiet";
    }
  } else {
    if (state === "down") {
      await sendEmail(
        "✅ No Dice CRM email scanner is back",
        `<p>The CRM email scanner is checking in normally again (last run ${staleMin} min ago). Customer replies are syncing to the board as usual.</p>`,
      );
      await setSetting("scanner_watchdog_state", "up");
      action = "recovered";
    } else {
      action = "healthy";
    }
  }

  return j({ ok: true, staleMin, isStale, state, action });
});
