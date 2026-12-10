"use client";

// =============================================================
// No-show table deposits — client data layer
// =============================================================
// Thin wrappers over the deposit-* Edge Functions + the one direct DB
// write that needs no Stripe (releaseHold). Mirrors lib/db/barReservations
// conventions: anon key bearer for public fns, the admin's own session
// token for the money-moving charge.
// =============================================================

import { supabase } from "@/lib/supabase";
import {
  SUPABASE_ANON_KEY,
  DEPOSIT_CREATE_URL,
  DEPOSIT_PREPARE_URL,
  DEPOSIT_CONFIRM_URL,
  DEPOSIT_CANCEL_URL,
  DEPOSIT_CHARGE_URL,
  depositLink,
  type HoldStatus,
} from "@/lib/deposits";

async function postJson(
  url: string,
  body: unknown,
  bearer: string = SUPABASE_ANON_KEY,
): Promise<{ res: Response; data: Record<string, unknown> }> {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { res, data };
}

export type DepositCreateResult = {
  deposit_token: string;
  deposit_pence: number;
  deposit_rate_pence: number;
  heads: number;
  hold_status: HoldStatus;
  link: string;
};

/** Office/CRM + online flow: set up (or refresh) a card hold on a booking
 *  and get the single-use card-save link back. */
export async function createDepositLink(
  reservationId: string,
  heads?: number,
): Promise<DepositCreateResult> {
  const { res, data } = await postJson(DEPOSIT_CREATE_URL, {
    reservation_id: reservationId,
    heads,
  });
  if (!res.ok) throw new Error((data.error as string) || `Create failed (${res.status})`);
  const token = data.deposit_token as string;
  return {
    deposit_token: token,
    deposit_pence: data.deposit_pence as number,
    deposit_rate_pence: data.deposit_rate_pence as number,
    heads: data.heads as number,
    hold_status: data.hold_status as HoldStatus,
    link: depositLink(token),
  };
}

export type DepositSummary = {
  name: string;
  reservation_date: string;
  start_time: string | null;
  party_size: number;
  heads: number;
  deposit_pence: number;
  deposit_rate_pence: number;
  hold_status: HoldStatus;
  card_saved: boolean;
  cancelled: boolean;
  charged: boolean;
  cancellable: boolean;
  client_secret: string | null;
};

/** Card-save page: fetch the booking summary + (if the card still needs
 *  saving) the SetupIntent client_secret. */
export async function prepareDeposit(token: string): Promise<DepositSummary> {
  const { res, data } = await postJson(DEPOSIT_PREPARE_URL, { deposit_token: token });
  if (!res.ok) {
    if (data.error === "not_found" || res.status === 404) {
      throw new Error("not_found");
    }
    throw new Error((data.error as string) || `Lookup failed (${res.status})`);
  }
  return data as unknown as DepositSummary;
}

/** Card-save page: after confirmSetup() resolves, verify + stamp held. */
export async function confirmDeposit(
  token: string,
): Promise<{ ok: boolean; status: string }> {
  const { res, data } = await postJson(DEPOSIT_CONFIRM_URL, { deposit_token: token });
  // 409 = not yet succeeded; surface as ok:false rather than throwing.
  if (res.status === 409) return { ok: false, status: (data.status as string) || "processing" };
  if (!res.ok) throw new Error((data.error as string) || `Confirm failed (${res.status})`);
  return { ok: data.ok as boolean, status: data.status as string };
}

/** Customer manage/cancel. Throws with the policy message inside 24h. */
export async function cancelDeposit(
  token: string,
): Promise<{ ok: boolean; released: boolean }> {
  const { res, data } = await postJson(DEPOSIT_CANCEL_URL, { deposit_token: token });
  if (!res.ok) throw new Error((data.error as string) || `Cancel failed (${res.status})`);
  return { ok: data.ok as boolean, released: !!data.released };
}

/** Admin no-show charge. Uses the signed-in admin's session token (not the
 *  anon key) — the edge fn requires an authenticated role. */
export async function chargeNoShow(
  reservationId: string,
): Promise<{ ok: boolean; charged_pence?: number; status?: string }> {
  const { data: sess } = await supabase().auth.getSession();
  const token = sess.session?.access_token;
  if (!token) throw new Error("Not signed in — refresh and sign in again.");
  const { res, data } = await postJson(
    DEPOSIT_CHARGE_URL,
    { reservation_id: reservationId },
    token,
  );
  if (!res.ok) {
    throw new Error((data.error as string) || `Charge failed (${res.status})`);
  }
  return {
    ok: data.ok as boolean,
    charged_pence: data.charged_pence as number | undefined,
    status: data.status as string | undefined,
  };
}

/** Clear a hold with NO charge (party arrived, or office waived it). No
 *  Stripe call — the card was only saved, not held. Authenticated admin
 *  session has update grants on bar_reservations. */
export async function releaseHold(reservationId: string): Promise<void> {
  const { error } = await supabase()
    .from("bar_reservations")
    .update({ hold_status: "released", released_at: new Date().toISOString() })
    .eq("id", reservationId);
  if (error) throw error;
}

// ─── No-show review queue ──────────────────────────────────────────

export type DepositReservation = {
  id: string;
  kind: string;
  name: string;
  email: string;
  phone: string | null;
  reservation_date: string;
  start_time: string | null;
  party_size: number;
  deposit_heads: number | null;
  deposit_rate_pence: number | null;
  deposit_pence: number | null;
  hold_status: HoldStatus | null;
  deposit_token: string | null;
  card_saved_at: string | null;
  arrived_at: string | null;
  released_at: string | null;
  charged_at: string | null;
  cancelled_at: string | null;
};

const DEPOSIT_COLUMNS =
  "id, kind, name, email, phone, reservation_date, start_time, party_size, " +
  "deposit_heads, deposit_rate_pence, deposit_pence, hold_status, deposit_token, " +
  "card_saved_at, arrived_at, released_at, charged_at, cancelled_at";

/** Every booking that has a deposit hold of any kind, newest date first.
 *  The review-queue client buckets these into "to review / settled". */
export async function loadDepositReservations(): Promise<DepositReservation[]> {
  const { data, error } = await supabase()
    .from("bar_reservations")
    .select(DEPOSIT_COLUMNS)
    .not("hold_status", "is", null)
    .order("reservation_date", { ascending: false })
    .order("start_time", { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []) as unknown as DepositReservation[];
}

/** Load one booking's deposit fields by id (for a row refresh after an
 *  action, without reloading the whole list). */
export async function loadDepositReservationById(
  id: string,
): Promise<DepositReservation | null> {
  const { data, error } = await supabase()
    .from("bar_reservations")
    .select(DEPOSIT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as unknown as DepositReservation) ?? null;
}
