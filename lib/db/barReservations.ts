"use client";

import { supabase } from "@/lib/supabase";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/stripe";

// Email the invitation saved on a booking to its customer (or a given test
// address). Calls the send-invitation edge function with the anon key as bearer
// — same as the other admin table-reservation edge calls. The office confirms
// the recipient first (styled dialog) before this runs.
export async function sendBookingInvitation(
  reservationId: string,
  toEmail?: string,
): Promise<{ ok: boolean; sent_to: string }> {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/send-invitation`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ reservation_id: reservationId, to_email: toEmail }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error((data.error as string) || `Send failed (${res.status})`);
  return data as { ok: boolean; sent_to: string };
}

// Public-side helper for the /book/pool and /book/table reservation
// forms. Inserts a pending reservation; the admin confirms or
// cancels via the admin panel. Stripe is not wired up yet — every
// reservation lands as 'pending' regardless of amount.

export type BarReservationKind = "pool" | "table";

export type DbBarReservation = {
  id: string;
  kind: BarReservationKind;
  reservation_date: string;   // YYYY-MM-DD
  start_time: string;          // HH:MM[:SS]
  duration_minutes: number;
  party_size: number;
  resource_count: number;
  name: string;
  email: string;
  phone: string | null;
  notes: string | null;
  /** "Where did you hear about us?" — free text captured at booking. */
  heard_from: string | null;
  /** GDPR newsletter opt-in. Unchecked by default. */
  marketing_opt_in: boolean;
  /** Total charged in pence (£6 per 30 min for pool, null for legacy). */
  amount_pence: number | null;
  stripe_payment_intent_id: string | null;
  paid_at: string | null;
  status: "pending" | "paid" | "confirmed" | "cancelled" | "refunded";
  /** Office pool add-on: the parent TABLE reservation this pool row hangs
   *  off (null for a standalone booking). See the pool-addon Edge Fn. */
  parent_reservation_id: string | null;
  /** Office pool add-on: the Stripe Payment Link the customer pays later. */
  pool_pay_url: string | null;
  /** Booking extras (office-added golf tickets / token packs) — stored on
   *  the booking row. Everything added (pool + golf + tokens) shares ONE
   *  combined pay-later link (extras_pay_url) and one confirmation email.
   *  See the pool-addon Edge Fn + migration 20261207000001. */
  golf_qty: number | null;
  golf_unit_pence: number | null;
  token_packs: number | null;
  token_unit_pence: number | null;
  /** The ONE Stripe Payment Link covering pool + golf + tokens. */
  extras_pay_url: string | null;
  /** Stripe payment-link id (plink_…) of that one link, so a later add can
   *  deactivate it before issuing a replacement (no double-pay). */
  extras_pay_link_id: string | null;
  /** Sum of every extras line on that one link, in pence. */
  extras_total_pence: number | null;
  /** Stamped when the combined extras link is paid. */
  extras_paid_at: string | null;
  /** Party invitation built for this booking (🎟 Invitation maker). The
   *  rendered artwork + the recipe it was built from, kept on the booking. */
  poster_url: string | null;
  poster_recipe: Record<string, unknown> | null;
  /** Manager's running count of how many of the party actually turned up on
   *  the night. null = not recorded yet. Editable while arrived_locked_at is
   *  null; frozen once locked at end of night. Separate from arrived_at (the
   *  "group is here" tick). */
  arrived_count: number | null;
  /** When the manager locked the final arrived headcount (end of night).
   *  null = still open to edit. */
  arrived_locked_at: string | null;
  /** Fri/Sat "Book a Base": which of the 5 bases (1–5) this booking sits on.
   *  Base 1 = Tables 1&2 … Base 5 = Tables 9&10. NULL = not yet assigned.
   *  Staff-assigned in the CRM; the customer only books "a base". */
  base_number: number | null;
  // ── No-show deposit (£10/head card hold) ──────────────────────────
  /** Heads the deposit was sized for (defaults to party_size). */
  deposit_heads: number | null;
  /** Per-head rate in pence (DB default 1000 = £10). */
  deposit_rate_pence: number | null;
  /** deposit_heads × rate, in pence. */
  deposit_pence: number | null;
  /** Single-use token for the customer's /deposit card-save link. */
  deposit_token: string | null;
  /** Provisional-hold TTL: an online booking counts toward the concurrent
   *  seated cap only while this is in the future; cleared on card-save. */
  deposit_hold_expires_at: string | null;
  /** link_sent | held | released | charged | charge_failed | cancelled. */
  hold_status: string | null;
  /** Stripe ids for the saved-card hold / no-show charge. */
  stripe_customer_id: string | null;
  stripe_setup_intent_id: string | null;
  stripe_pm_id: string | null;
  noshow_payment_intent_id: string | null;
  /** Lifecycle stamps for the deposit. */
  card_saved_at: string | null;
  released_at: string | null;
  charged_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  updated_at: string;
};

// Save / clear the invitation the office built for this booking. Minimal
// update, no select-back — the caller reloads the list.
export async function setBarReservationPoster(
  id: string,
  poster: { poster_url: string; poster_recipe: Record<string, unknown> | null },
): Promise<void> {
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ poster_url: poster.poster_url, poster_recipe: poster.poster_recipe })
    .eq("id", id);
  if (error) throw error;
}
export async function clearBarReservationPoster(id: string): Promise<void> {
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ poster_url: null, poster_recipe: null })
    .eq("id", id);
  if (error) throw error;
}

// ── Fri/Sat "Book a Base" ─────────────────────────────────────────────
// On Friday & Saturday nights the floor runs as 5 whole-night bases, each a
// pair of tables. The customer books "a base"; staff then assign WHICH base so
// two groups never land on the same one. (One table is physically removed for
// elbow room — not tracked here; there are exactly 5 assignable bases.)
export const FRI_SAT_BASES = [1, 2, 3, 4, 5] as const;
export const BASE_TABLE_LABEL: Record<number, string> = {
  1: "Tables 1 & 2",
  2: "Tables 3 & 4",
  3: "Tables 5 & 6",
  4: "Tables 7 & 8",
  5: "Tables 9 & 10",
};
/** True for a Friday or Saturday (the Book-a-Base nights). iso = "YYYY-MM-DD". */
export function isBaseNightIso(iso: string): boolean {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 5 || d === 6;
}

// Assign (or clear with null) which base a Fri/Sat booking sits on. Minimal
// update, no select-back — the caller reloads the list.
export async function setBarReservationBase(
  id: string,
  base_number: number | null,
): Promise<void> {
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ base_number })
    .eq("id", id);
  if (error) throw error;
}

export type NewBarReservation = Omit<
  DbBarReservation,
  | "id"
  | "status"
  | "created_at"
  | "updated_at"
  | "heard_from"
  | "marketing_opt_in"
  | "amount_pence"
  | "stripe_payment_intent_id"
  | "paid_at"
  | "deposit_heads"
  | "deposit_rate_pence"
  | "deposit_pence"
  | "deposit_token"
  | "deposit_hold_expires_at"
  | "hold_status"
  | "stripe_customer_id"
  | "stripe_setup_intent_id"
  | "stripe_pm_id"
  | "noshow_payment_intent_id"
  | "card_saved_at"
  | "released_at"
  | "charged_at"
  | "cancelled_at"
> & {
  heard_from?: string | null;
  marketing_opt_in?: boolean;
};

export async function createBarReservation(
  input: NewBarReservation,
): Promise<DbBarReservation> {
  const { data, error } = await supabase()
    .from("bar_reservations")
    .insert(input)
    .select()
    .single();
  if (error) throw error;
  return data as DbBarReservation;
}

// Admin-side: load every reservation, newest first.
export async function loadBarReservations(): Promise<DbBarReservation[]> {
  const { data, error } = await supabase()
    .from("bar_reservations")
    .select("*")
    .order("reservation_date", { ascending: false })
    .order("start_time", { ascending: false });
  if (error) throw error;
  return (data ?? []) as DbBarReservation[];
}

// Load one reservation by id (all fields). Used by the shared booking-edit
// modal — the admin calendar opens a booking for editing by id without having
// the full row to hand.
export async function loadBarReservationById(
  id: string,
): Promise<DbBarReservation | null> {
  const { data, error } = await supabase()
    .from("bar_reservations")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as DbBarReservation) ?? null;
}

// The ONE write path for editing a bar reservation's core fields. Both the
// reservations page (inline Edit) and the calendar (edit modal) call this, so
// a save goes through the same update + validation and every view that
// re-reads bar_reservations (table / pool reservations + calendar) shows it.
export type BarReservationEdit = {
  reservation_date: string;
  start_time: string;        // "HH:MM" or "HH:MM:SS"
  duration_minutes: number;
  party_size: number;
  name: string;
  email: string;
  phone: string;
  notes: string;
};

export async function updateBarReservation(
  id: string,
  fields: BarReservationEdit,
): Promise<void> {
  const duration = Math.max(30, Math.min(300, fields.duration_minutes || 60));
  const party = Math.max(1, Math.min(80, fields.party_size || 2));
  const start =
    fields.start_time.length === 5 ? `${fields.start_time}:00` : fields.start_time;
  const { error } = await supabase()
    .from("bar_reservations")
    .update({
      reservation_date: fields.reservation_date,
      start_time: start,
      duration_minutes: duration,
      party_size: party,
      name: fields.name.trim(),
      email: fields.email.trim(),
      phone: fields.phone.trim() || null,
      notes: fields.notes.trim() || null,
    })
    .eq("id", id);
  if (error) throw error;
}

// ─── Arrived headcount (on the night) ────────────────────────────
// How many of the party actually turned up — the manager's running count,
// open throughout the evening and locked at end of night (manager's
// discretion whether the group honoured the booking). Minimal updates, no
// select-back; the caller keeps its own optimistic state or reloads.

// Set / clear the running arrived count. Pass null to clear it back to
// "not recorded". Refuses silently to write while locked is the caller's job
// (the UI hides editing once locked); this is the raw write.
export async function setArrivedCount(
  id: string,
  count: number | null,
): Promise<void> {
  const value =
    count == null || !Number.isFinite(count)
      ? null
      : Math.max(0, Math.min(1000, Math.round(count)));
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ arrived_count: value })
    .eq("id", id);
  if (error) throw error;
}

// Lock the final headcount at end of night. Idempotent-ish: stamps now() if
// not already locked.
export async function lockArrivedCount(id: string): Promise<string> {
  const now = new Date().toISOString();
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ arrived_locked_at: now })
    .eq("id", id)
    .is("arrived_locked_at", null);
  if (error) throw error;
  return now;
}

// Manager override — re-open a locked headcount so it can be edited again.
export async function reopenArrivedCount(id: string): Promise<void> {
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ arrived_locked_at: null })
    .eq("id", id);
  if (error) throw error;
}

export async function setBarReservationStatus(
  id: string,
  status: DbBarReservation["status"],
): Promise<DbBarReservation> {
  const { data, error } = await supabase()
    .from("bar_reservations")
    .update({ status })
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data as DbBarReservation;
}

// ─── Unified admin loader ─────────────────────────────────────────
// A single list of "things sat at a table tonight" — the bar_reservations
// rows (table bookings + office pool add-ons), each shaped to the same
// render row for /admin/table-reservations.
// ─────────────────────────────────────────────────────────────────

export type UnifiedReservation = DbBarReservation & {
  /** When set, this row is sourced from event_entries (a paid match
   *  ticket) and the match name shown on the card. */
  match_name?: string;
  /** Source: 'bar' = bar_reservations row, 'event' = event_entries row. */
  source: "bar" | "event";
  /** Office pool add-on hung off this TABLE row (most recent non-cancelled),
   *  attached for display so the pool time + pay link shows inside the one
   *  table booking instead of as a separate card. */
  pool_addon?: DbBarReservation | null;
};

const TODAY_MINUS_30 = () => {
  const d = new Date();
  d.setDate(d.getDate() - 30);
  return d.toISOString().slice(0, 10);
};

// Load the table-surface reservations (bar_reservations), newest-date first,
// dropping anything older than 30 days so the list stays focused on what's
// coming. (Match-night event_entries were removed with World Cup, Oct 2026.)
export async function loadAllTableSurfaceReservations(): Promise<
  UnifiedReservation[]
> {
  const since = TODAY_MINUS_30();
  const sb = supabase();
  const barRes = await sb
    .from("bar_reservations")
    .select("*")
    .gte("reservation_date", since)
    .order("reservation_date", { ascending: false })
    .order("start_time", { ascending: false });
  if (barRes.error) throw barRes.error;
  const barRows = (barRes.data ?? []) as DbBarReservation[];
  // Pool add-ons (office-added pool time) are kind='pool' rows that point
  // at a parent TABLE row. Attach the most recent non-cancelled add-on to
  // its parent so the table card can show it as a pool line + pay link.
  // The add-on rows still appear on the Pool page as genuine holds (the
  // slot IS blocked); they just don't show as a second card on the Table
  // page because that page only lists kind='table' / event rows.
  const addonByParent = new Map<string, DbBarReservation>();
  for (const row of barRows) {
    if (row.kind === "pool" && row.parent_reservation_id && row.status !== "cancelled") {
      const existing = addonByParent.get(row.parent_reservation_id);
      if (!existing || row.created_at > existing.created_at) {
        addonByParent.set(row.parent_reservation_id, row);
      }
    }
  }
  const bar: UnifiedReservation[] = barRows.map((r) => ({
    ...r,
    source: "bar",
    pool_addon: addonByParent.get(r.id) ?? null,
  }));
  return bar.sort((a, b) => {
    if (a.reservation_date !== b.reservation_date) {
      return a.reservation_date < b.reservation_date ? 1 : -1;
    }
    return (a.start_time ?? "") < (b.start_time ?? "") ? 1 : -1;
  });
}

// Update status on either source. Routes by `source` so the matching
// table gets the patch.
export async function setUnifiedReservationStatus(
  row: Pick<UnifiedReservation, "id" | "source">,
  status: DbBarReservation["status"],
): Promise<void> {
  await setBarReservationStatus(row.id, status);
}
