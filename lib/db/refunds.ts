"use client";

// refunds — read the in-app refund history and issue new refunds from the
// admin bookings area. The actual money movement happens in the refund-booking
// edge function (service role + Stripe); the browser only ever asks for it with
// the signed-in admin's session token.

import { supabase } from "@/lib/supabase";

const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  "https://rntcujcpsozvuxvmlejv.supabase.co";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export type RefundSource =
  | "bar_reservations"
  | "tournament_entries"
  | "event_entries"
  | "bookings";
export type RefundLine = "fee" | "extras" | "entry" | "payment";

export type BookingRefund = {
  id: string;
  source_table: RefundSource;
  source_id: string;
  line: RefundLine;
  amount_pence: number;
  stripe_refund_id: string | null;
  reason: string | null;
  created_by: string | null;
  created_at: string;
};

// All refunds for a set of bookings of one type, newest first. Keyed by
// source_id so a list can show "£X refunded" against each row.
export async function loadRefundsFor(
  sourceTable: RefundSource,
  ids: string[],
): Promise<Map<string, BookingRefund[]>> {
  const map = new Map<string, BookingRefund[]>();
  const clean = Array.from(new Set(ids.filter(Boolean)));
  if (clean.length === 0) return map;
  // Keep the id list well under the PostgREST URL cap — page in chunks.
  const CHUNK = 150;
  for (let i = 0; i < clean.length; i += CHUNK) {
    const slice = clean.slice(i, i + CHUNK);
    const { data, error } = await supabase()
      .from("booking_refunds")
      .select("*")
      .eq("source_table", sourceTable)
      .in("source_id", slice)
      .order("created_at", { ascending: false });
    if (error) throw error;
    for (const r of (data ?? []) as BookingRefund[]) {
      const arr = map.get(r.source_id) ?? [];
      arr.push(r);
      map.set(r.source_id, arr);
    }
  }
  return map;
}

/** Total pence already refunded against one booking line. */
export function refundedPence(refunds: BookingRefund[] | undefined, line: RefundLine): number {
  if (!refunds) return 0;
  return refunds.filter((r) => r.line === line).reduce((n, r) => n + r.amount_pence, 0);
}

export type IssueRefundResult = {
  ok: true;
  stripe_refund_id: string;
  refunded_pence: number;
  remaining_pence: number;
  fully_refunded: boolean;
};

// Issue a refund. Sends the signed-in admin's access token so the edge function
// can confirm a real admin is asking (the anon key alone is refused for refunds).
export async function issueRefund(args: {
  source_table: RefundSource;
  source_id: string;
  line: RefundLine;
  amount_pence?: number;
  reason?: string;
}): Promise<IssueRefundResult> {
  const { data: sess } = await supabase().auth.getSession();
  const token = sess?.session?.access_token;
  if (!token) throw new Error("You're signed out — sign back in to issue a refund.");

  const res = await fetch(`${SUPABASE_URL}/functions/v1/refund-booking`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      // apikey satisfies the Supabase gateway; Authorization carries the admin's
      // own session token, which the function verifies as a real logged-in user.
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(args),
  });
  let body: Record<string, unknown> = {};
  try {
    body = await res.json();
  } catch {
    /* non-JSON error */
  }
  if (!res.ok || !body.ok) {
    throw new Error(
      (typeof body.error === "string" && body.error) ||
        `Refund failed (${res.status}).`,
    );
  }
  return body as unknown as IssueRefundResult;
}
