// =============================================================
// tournament-checkout — secure tournament entry endpoint
// =============================================================
// POST /functions/v1/tournament-checkout
// Body (full entry data — no row exists yet on the client side):
//   {
//     tournament_id: string,       // event id (events table)
//     team_name: string,
//     captain_name: string,
//     captain_email: string,
//     captain_phone: string,
//     player_count?: number | null,
//     notes?: string | null,
//     heard_from?: string | null,
//     marketing_opt_in?: boolean
//   }
//
// Flow:
//   1. Validate body server-side.
//   2. Look up the events row (events table is the source of truth
//      since the events-platform migration; tournament_id is the
//      event id, which equals the legacy tournaments.id).
//   3. Look up the active ticket_types row for the entry fee — never
//      trust the client price.
//   4. Capacity check vs paid + recent-pending entries.
//   5. Create a Stripe PaymentIntent.
//   6. INSERT the tournament_entries row using the service_role key
//      with the intent_id already stamped.
//   7. Return { entry_id, client_secret }.
//
// Why this shape:
//   The customer-site browser holds only the anon key. With RLS
//   enabled on tournament_entries, anon cannot insert directly. So
//   the insert lives here, where the service_role key bypasses RLS
//   server-side.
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
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const stripe = new Stripe(STRIPE_SECRET_KEY, {
  apiVersion: "2024-06-20",
  httpClient: Stripe.createFetchHttpClient(),
});

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});


// Accepts any real spelling of a UK mobile and returns canonical 07 form, or
// null when it isn't one (landlines, foreign numbers, typos). Founder rule:
// texts, pay links and prize codes go to this number — but never block a
// legitimate +44 spelling of it (that blocked real customers, 20 Aug 2026).
function normUkMobile(v: unknown): string | null {
  let n = String(v ?? "").replace(/[^0-9+]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  if (n.startsWith("00")) n = n.slice(2);
  if (n.startsWith("44")) n = "0" + n.slice(2);
  return /^07\d{9}$/.test(n) ? n : null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TournamentEntryInput = {
  tournament_id: string;
  team_name: string;
  captain_name: string;
  captain_email: string;
  captain_phone: string;
  // Doubles collect BOTH players (founder rule 6 Aug 2026): the prize tab
  // splits half-and-half and each half is emailed separately.
  partner_name?: string | null;
  partner_email?: string | null;
  partner_phone?: string | null;
  partner_phone?: string | null;
  player_count?: number | null;
  notes?: string | null;
  heard_from?: string | null;
  marketing_opt_in?: boolean;
};

function validate(body: Partial<TournamentEntryInput>): {
  ok: true;
  input: TournamentEntryInput;
} | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Body must be a JSON object" };
  }
  if (!body.tournament_id || !UUID_RE.test(body.tournament_id)) {
    return { ok: false, error: "tournament_id must be a UUID" };
  }
  if (
    !body.team_name ||
    typeof body.team_name !== "string" ||
    body.team_name.trim().length < 2
  ) {
    return { ok: false, error: "team_name is required" };
  }
  if (
    !body.captain_name ||
    typeof body.captain_name !== "string" ||
    body.captain_name.trim().length < 2
  ) {
    return { ok: false, error: "captain_name is required" };
  }
  if (
    !body.captain_email ||
    typeof body.captain_email !== "string" ||
    !EMAIL_RE.test(body.captain_email)
  ) {
    return { ok: false, error: "valid captain_email is required" };
  }
  if (
    !body.captain_phone ||
    typeof body.captain_phone !== "string" ||
    !normUkMobile(body.captain_phone)
  ) {
    return { ok: false, error: "A UK mobile number is required (starting 07 or +44 7)." };
  }
  if (
    body.partner_email != null &&
    body.partner_email !== "" &&
    (typeof body.partner_email !== "string" || !EMAIL_RE.test(body.partner_email))
  ) {
    return { ok: false, error: "partner_email must be a valid email" };
  }
  if (
    body.partner_phone != null &&
    body.partner_phone !== "" &&
    (typeof body.partner_phone !== "string" || !normUkMobile(body.partner_phone))
  ) {
    return { ok: false, error: "Partner's number must be a UK mobile (starting 07 or +44 7)." };
  }
  if (
    body.partner_phone != null &&
    body.partner_phone !== "" &&
    (typeof body.partner_phone !== "string" || !/^07\d{9}$/.test(body.partner_phone.replace(/\s+/g, "")))
  ) {
    return { ok: false, error: "partner_phone must be a UK mobile — 11 digits starting 07." };
  }
  return {
    ok: true,
    input: {
      tournament_id: body.tournament_id,
      team_name: body.team_name.trim(),
      captain_name: body.captain_name.trim(),
      captain_email: body.captain_email.trim(),
      captain_phone: normUkMobile(body.captain_phone)!,
      partner_name:
        typeof body.partner_name === "string" ? body.partner_name.trim() || null : null,
      partner_email:
        typeof body.partner_email === "string" ? body.partner_email.trim() || null : null,
      partner_phone:
        typeof body.partner_phone === "string" ? normUkMobile(body.partner_phone) : null,
      partner_phone:
        typeof body.partner_phone === "string" ? body.partner_phone.replace(/\s+/g, "") || null : null,
      player_count:
        typeof body.player_count === "number" ? body.player_count : null,
      notes: typeof body.notes === "string" ? body.notes.trim() || null : null,
      heard_from:
        typeof body.heard_from === "string" ? body.heard_from.trim() || null : null,
      marketing_opt_in: !!body.marketing_opt_in,
    },
  };
}

// Online entry closes this many minutes before a tournament starts.
const TOURNAMENT_CLOSE_LEAD_MIN = 30;

function timeToMin(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}
// Now in Europe/London as the calendar date + minutes-since-midnight,
// so the cutoff is correct whether this runs in a UTC edge runtime or
// a London browser.
function londonNowParts(now = new Date()): { iso: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  let hour = parseInt(parts.hour, 10);
  if (hour === 24) hour = 0;
  return {
    iso: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: hour * 60 + parseInt(parts.minute, 10),
  };
}

Deno.serve(async (req) => {
  const preflight = handlePreflight(req);
  if (preflight) return preflight;
  if (req.method !== "POST") {
    return jsonResponse({ error: "POST only" }, { status: 405 });
  }
  if (!STRIPE_SECRET_KEY) {
    return jsonResponse(
      { error: "STRIPE_SECRET_KEY not configured" },
      { status: 500 },
    );
  }

  let raw: Partial<TournamentEntryInput>;
  try {
    raw = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }

  const v = validate(raw);
  if (!v.ok) return jsonResponse({ error: v.error }, { status: 400 });
  const input = v.input;

  // Look up the tournament event (events table — the events-platform
  // migration moved tournament metadata here; ticket_types now holds
  // the entry fee). The id equals the legacy tournaments.id for
  // backfilled tournaments, so this works for both old and new.
  const { data: evRow, error: evErr } = await db
    .from("events")
    .select(
      "id, name, category, tags, registration_open, bookable, max_attendees, paid_entries_count, event_date, start_time",
    )
    .eq("id", input.tournament_id)
    .maybeSingle();
  if (evErr) {
    return jsonResponse(
      { error: `DB error on tournament lookup: ${evErr.message}` },
      { status: 500 },
    );
  }
  // Ping pong Sunday team nights live in the legacy `tournaments` table
  // (tournament_type='teams'), not the events platform — fall back there when
  // the events lookup misses (public /pingpong page, founder 6 Aug 2026).
  let ev = evRow as {
    id: string; name: string; category: string; tags: string[] | null;
    registration_open: boolean;
    bookable: boolean; max_attendees: number | null; paid_entries_count: number;
    event_date: string | null; start_time: string | null;
  } | null;
  let fallbackFee: number | null = null;
  if (!ev) {
    const { data: tRow, error: tErr } = await db
      .from("tournaments")
      .select("id, name, tournament_type, registration_open, bookable, max_teams, paid_entries_count, entry_fee_pence, event_date, start_time")
      .eq("id", input.tournament_id)
      .eq("tournament_type", "teams")
      .maybeSingle();
    if (tErr) {
      return jsonResponse(
        { error: `DB error on tournament lookup: ${tErr.message}` },
        { status: 500 },
      );
    }
    if (!tRow) {
      return jsonResponse({ error: "Tournament not found" }, { status: 404 });
    }
    ev = {
      id: tRow.id, name: tRow.name, category: "pingpong_tournament_teams", tags: null,
      registration_open: tRow.registration_open, bookable: tRow.bookable,
      max_attendees: tRow.max_teams, paid_entries_count: tRow.paid_entries_count,
      event_date: tRow.event_date, start_time: tRow.start_time,
    };
    fallbackFee = tRow.entry_fee_pence;
  }
  if (!ev.registration_open) {
    return jsonResponse(
      { error: "Registration is closed for this tournament" },
      { status: 409 },
    );
  }
  if (!ev.bookable) {
    return jsonResponse(
      { error: "This event is invitation only — not publicly bookable" },
      { status: 409 },
    );
  }
  // Entry cutoff: online entry closes 30 minutes before the tournament
  // starts (founder rule 9 Oct 2026). After that, enter in person.
  if (ev.event_date && ev.start_time) {
    const { iso: todayIso, minutes: nowMin } = londonNowParts();
    if (ev.event_date < todayIso) {
      return jsonResponse(
        { error: "That tournament has already taken place." },
        { status: 409 },
      );
    }
    if (ev.event_date === todayIso) {
      const startMin = timeToMin(ev.start_time);
      if (nowMin >= startMin - TOURNAMENT_CLOSE_LEAD_MIN) {
        return jsonResponse(
          {
            error:
              "Online entry for tonight's tournament has closed — we stop 30 minutes before it starts. Come down and enter at the bar.",
          },
          { status: 409 },
        );
      }
    }
  }
  // A night qualifies by CATEGORY or by carrying the POOL tag (founder,
  // 9 Dec 2026). The tag route is how a SPECIALS night — CUE KILLER NIGHT,
  // CUE 9 BALL NIGHT — stays bookable: picking SPECIALS in the admin rewrites
  // the category to special_event, which used to fail here at the very last
  // step, after the customer had filled the whole form in.
  const poolTagged = (ev.tags ?? []).includes("POOL");
  if (
    !poolTagged &&
    ev.category !== "pool_tournament_doubles" &&
    ev.category !== "pool_tournament_singles" &&
    ev.category !== "pool_special" &&
    ev.category !== "pingpong_tournament_teams"
  ) {
    return jsonResponse(
      { error: "Event is not a tournament" },
      { status: 400 },
    );
  }
  // 22 Sep 2026: partner details are OPTIONAL at booking — the shortened
  // doubles form (10 Sep) stopped collecting them, and this old requirement
  // was silently refusing EVERY doubles/teams booking since. When no partner
  // email is held, the prize engine issues one full voucher to the captain
  // instead of splitting (already shipped 10 Sep). Partner details, when
  // provided (ops walk-up flow), are still validated and stored above.

  // Entry fee: teams nights carry it on the tournaments row; events-platform
  // nights read the first active ticket type (mirrors loadOpenTournaments).
  let feePence: number | null = fallbackFee;
  if (feePence == null) {
    const { data: tt, error: ttErr } = await db
      .from("ticket_types")
      .select("id, price_pence, active")
      .eq("event_id", input.tournament_id)
      .eq("active", true)
      .order("sort_order", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (ttErr) {
      return jsonResponse(
        { error: `DB error on ticket lookup: ${ttErr.message}` },
        { status: 500 },
      );
    }
    feePence = tt?.price_pence ?? null;
  }
  // A real, configured £0 fee means a FREE night (handled below) — only a
  // missing (null) or negative fee is a misconfiguration. Previously `<= 0`
  // rejected free nights too; keeping `> 0` on the paid path unchanged.
  if (feePence == null || feePence < 0) {
    return jsonResponse(
      { error: "Tournament has no entry fee configured" },
      { status: 500 },
    );
  }

  // ── One entry per person per night (founder rule 2 Sep 2026) ──────────────
  // Paying for a mate is welcome — but the SECOND booking must carry the
  // mate's own details, or texts/prizes/league points all land on the payer
  // (the Tom & Bruno tangle). Blocks only against PAID entries, so a retry
  // after a failed payment is never refused.
  {
    const email = input.captain_email.toLowerCase();
    const phone = input.captain_phone;
    const { data: dupes } = await db
      .from("tournament_entries")
      .select("id, captain_email, captain_phone, partner_email, partner_phone")
      .eq("tournament_id", input.tournament_id)
      .eq("status", "paid");
    const clash = (dupes || []).some((d) =>
      (d.captain_email || "").toLowerCase() === email ||
      (d.partner_email || "").toLowerCase() === email ||
      d.captain_phone === phone ||
      d.partner_phone === phone
    );
    if (clash) {
      return jsonResponse(
        { error: "These details are already entered for this night. Booking for a friend? Enter THEIR name, email and mobile — their texts, prizes and league points all go to these details." },
        { status: 409 },
      );
    }
  }

  // Capacity check — count paid entries + pending entries created in
  // the last 15 min (treat older pending as abandoned).
  const FIFTEEN_MIN_AGO = new Date(Date.now() - 15 * 60 * 1000).toISOString();
  const { count: activeCount, error: countErr } = await db
    .from("tournament_entries")
    .select("id", { count: "exact", head: true })
    .eq("tournament_id", input.tournament_id)
    .or(
      `status.eq.paid,and(status.eq.pending_payment,created_at.gte.${FIFTEEN_MIN_AGO})`,
    );
  if (countErr) {
    return jsonResponse(
      { error: `Capacity check failed: ${countErr.message}` },
      { status: 500 },
    );
  }
  const maxTeams = ev.max_attendees ?? 12;
  if ((activeCount ?? 0) >= maxTeams) {
    return jsonResponse(
      {
        error: `Sorry, this tournament just filled up — ${maxTeams} teams already secured. Pick another date.`,
      },
      { status: 409 },
    );
  }

  // ── Free entry (entry_fee_pence === 0) ────────────────────────────────────
  // Free Sunday ping pong nights (founder, 11 Oct 2026): capture the sign-up
  // exactly like a paid entry, but skip Stripe entirely — there is nothing to
  // collect. Mark the row 'paid' (with paid_at) so it counts toward capacity
  // and shows in the roster just like a confirmed team, mirroring the manual
  // walk-up entry path. The Stripe path below is untouched and only runs when
  // feePence > 0.
  if (feePence === 0) {
    const { data: freeEntry, error: freeErr } = await db
      .from("tournament_entries")
      .insert({
        tournament_id: input.tournament_id,
        team_name: input.team_name,
        captain_name: input.captain_name,
        captain_email: input.captain_email,
        captain_phone: input.captain_phone,
        partner_name: input.partner_name,
        partner_email: input.partner_email,
        partner_phone: input.partner_phone,
        player_count: input.player_count,
        notes: input.notes,
        heard_from: input.heard_from,
        marketing_opt_in: input.marketing_opt_in,
        status: "paid",
        paid_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (freeErr || !freeEntry) {
      return jsonResponse(
        {
          error: `Failed to save entry: ${
            freeErr?.message ?? "unknown error"
          }`,
        },
        { status: 500 },
      );
    }
    return jsonResponse({ entry_id: freeEntry.id, free: true });
  }

  // Stripe FIRST — if it fails, we never write an orphan entry.
  let intent: Stripe.PaymentIntent;
  try {
    intent = await stripe.paymentIntents.create({
      amount: feePence,
      currency: "gbp",
      receipt_email: input.captain_email,
      description: `${ev.name} — entry for team "${input.team_name}"`,
      automatic_payment_methods: { enabled: true },
      metadata: {
        kind: "tournament_entry",
        tournament_id: ev.id,
        team_name: input.team_name,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return jsonResponse(
      { error: `Stripe create-intent failed: ${msg}` },
      { status: 502 },
    );
  }

  if (!intent.client_secret) {
    return jsonResponse(
      { error: "Stripe returned no client_secret" },
      { status: 502 },
    );
  }

  // INSERT the entry with intent already stamped.
  const { data: entry, error: insertErr } = await db
    .from("tournament_entries")
    .insert({
      tournament_id: input.tournament_id,
      team_name: input.team_name,
      captain_name: input.captain_name,
      captain_email: input.captain_email,
      captain_phone: input.captain_phone,
      partner_name: input.partner_name,
      partner_email: input.partner_email,
      partner_phone: input.partner_phone,
      partner_phone: input.partner_phone,
      player_count: input.player_count,
      notes: input.notes,
      heard_from: input.heard_from,
      marketing_opt_in: input.marketing_opt_in,
      stripe_payment_intent_id: intent.id,
    })
    .select("id")
    .single();
  if (insertErr || !entry) {
    await stripe.paymentIntents
      .cancel(intent.id, { cancellation_reason: "abandoned" })
      .catch(() => {});
    return jsonResponse(
      {
        error: `Failed to save entry: ${
          insertErr?.message ?? "unknown error"
        }`,
      },
      { status: 500 },
    );
  }

  // Stamp the entry_id back onto Stripe metadata for the webhook.
  await stripe.paymentIntents
    .update(intent.id, {
      metadata: {
        ...intent.metadata,
        entry_id: entry.id,
      },
    })
    .catch((e) => {
      console.warn(`Could not update PaymentIntent metadata: ${e}`);
    });

  return jsonResponse({
    entry_id: entry.id,
    client_secret: intent.client_secret,
  });
});
