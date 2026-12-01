"use client";

import { supabase } from "@/lib/supabase";

// =============================================================
// bookingOrders — a booking's pre-ordered items (the "ticket")
// =============================================================
// Founder's vision (26 Nov 2026): the food / party packages / drinks / Xmas
// extras agreed with the office in the CRM should flow end-to-end — to the
// TILL, to a manager SHIFT WARNING 2h before, and to the staff PROFILE
// "Reservations" view — so a booking is transparent from the moment it's
// agreed online to the staff-facing profile.
//
// This is the FOUNDATION: the admin-side capture + lock. Three sibling lanes
// build the downstream till / shift-warning / profile views. They READ a
// booking's order through the SECURITY DEFINER RPCs (loadBookingOrderPublic /
// loadBookingOrdersPublic below) — NOT the tables (those are admin-only).
//
// A booking = a `bar_reservations` row. Each has at most one `booking_orders`
// row (unique reservation_id) holding `booking_order_items` lines. Every line
// SNAPSHOTS name + unit_price_pence at add-time, so a locked ("confirmed")
// order never drifts when the live menu price changes later.
//
// Migration: 20261127000001_booking-preorders.sql
// =============================================================

export type BookingOrderKind = "food" | "drink" | "package" | "other";
export type BookingOrderStatus = "draft" | "confirmed";

export const KIND_LABEL: Record<BookingOrderKind, string> = {
  food: "Food",
  drink: "Drinks",
  package: "Package",
  other: "Custom",
};

// A row for EDITING (admin, full table access — carries ids).
export type BookingOrderItem = {
  id: string;
  order_id: string;
  kind: BookingOrderKind;
  ref: string | null;
  name: string;
  unit_price_pence: number;
  qty: number;
  notes: string;
  sort_order: number;
  created_at: string;
};

export type BookingOrder = {
  id: string;
  reservation_id: string;
  enquiry_id: string | null;
  status: BookingOrderStatus;
  confirmed_at: string | null;
  total_pence: number;
  notes: string;
  created_at: string;
  updated_at: string;
};

export type BookingOrderFull = {
  order: BookingOrder;
  items: BookingOrderItem[];
};

// The non-PII read projection returned by the RPCs (what the team-hub
// till/profile/shift views consume). No ids on the lines, no customer PII.
export type BookingOrderPublic = {
  reservation_id: string;
  status: BookingOrderStatus;
  confirmed_at: string | null;
  total_pence: number;
  item_count: number;
  notes: string;
  updated_at: string;
  items: {
    kind: BookingOrderKind;
    ref: string | null;
    name: string;
    unit_price_pence: number;
    qty: number;
    line_pence: number;
    notes: string;
  }[];
};

const ORDER_COLS =
  "id, reservation_id, enquiry_id, status, confirmed_at, total_pence, notes, created_at, updated_at";
const ITEM_COLS =
  "id, order_id, kind, ref, name, unit_price_pence, qty, notes, sort_order, created_at";

// ---- Admin capture (authenticated, direct table access) -----

// Fetch a booking's order + lines for editing. Returns null if there's no
// order yet (the office hasn't started a pre-order for this booking).
export async function loadBookingOrderFull(
  reservationId: string,
): Promise<BookingOrderFull | null> {
  const db = supabase();
  const { data: order, error } = await db
    .from("booking_orders")
    .select(ORDER_COLS)
    .eq("reservation_id", reservationId)
    .maybeSingle();
  if (error) throw error;
  if (!order) return null;
  const { data: items, error: iErr } = await db
    .from("booking_order_items")
    .select(ITEM_COLS)
    .eq("order_id", (order as BookingOrder).id)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (iErr) throw iErr;
  return {
    order: order as BookingOrder,
    items: (items ?? []) as BookingOrderItem[],
  };
}

// Make sure a draft order exists for this booking, and return it. Idempotent —
// upserts on the unique reservation_id. Optionally remembers which enquiry the
// booking came from.
export async function ensureBookingOrder(
  reservationId: string,
  enquiryId?: string | null,
): Promise<BookingOrder> {
  const db = supabase();
  const existing = await db
    .from("booking_orders")
    .select(ORDER_COLS)
    .eq("reservation_id", reservationId)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return existing.data as BookingOrder;
  const { data, error } = await db
    .from("booking_orders")
    .insert({ reservation_id: reservationId, enquiry_id: enquiryId ?? null })
    .select(ORDER_COLS)
    .single();
  if (error) throw error;
  return data as BookingOrder;
}

export type NewBookingOrderItem = {
  kind: BookingOrderKind;
  ref?: string | null;
  name: string;
  unit_price_pence: number;
  qty?: number;
  notes?: string;
  sort_order?: number;
};

// Add a line. The DB blocks this while the order is 'confirmed' (locked) —
// re-open it first. Returns the inserted row.
export async function addBookingOrderItem(
  orderId: string,
  item: NewBookingOrderItem,
): Promise<BookingOrderItem> {
  const { data, error } = await supabase()
    .from("booking_order_items")
    .insert({
      order_id: orderId,
      kind: item.kind,
      ref: item.ref ?? null,
      name: item.name,
      unit_price_pence: item.unit_price_pence,
      qty: item.qty ?? 1,
      notes: item.notes ?? "",
      sort_order: item.sort_order ?? 0,
    })
    .select(ITEM_COLS)
    .single();
  if (error) throw error;
  return data as BookingOrderItem;
}

export async function updateBookingOrderItem(
  id: string,
  patch: Partial<Pick<BookingOrderItem, "qty" | "notes" | "name" | "unit_price_pence" | "kind" | "sort_order">>,
): Promise<void> {
  const { error } = await supabase()
    .from("booking_order_items")
    .update(patch)
    .eq("id", id);
  if (error) throw error;
}

export async function deleteBookingOrderItem(id: string): Promise<void> {
  const { error } = await supabase()
    .from("booking_order_items")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

export async function setBookingOrderNotes(
  reservationId: string,
  notes: string,
): Promise<void> {
  const { error } = await supabase()
    .from("booking_orders")
    .update({ notes, updated_at: new Date().toISOString() })
    .eq("reservation_id", reservationId);
  if (error) throw error;
}

// ---- Lock on confirmation + manager override ----------------
// nd_lock_booking_order() is the founder's "confirmed - final" moment, fired
// the instant the confirmation email goes to the client. Idempotent (re-locking
// keeps the first confirmed_at). The CRM email lane can call the same RPC from
// its confirmation path — this is the shared hook.
export async function lockBookingOrder(
  reservationId: string,
): Promise<BookingOrderPublic | null> {
  const { data, error } = await supabase().rpc("nd_lock_booking_order", {
    p_reservation_id: reservationId,
  });
  if (error) throw error;
  return (data as BookingOrderPublic) ?? null;
}

// Manager override — re-open a locked order so the deal can change again.
export async function reopenBookingOrder(
  reservationId: string,
): Promise<BookingOrderPublic | null> {
  const { data, error } = await supabase().rpc("nd_reopen_booking_order", {
    p_reservation_id: reservationId,
  });
  if (error) throw error;
  return (data as BookingOrderPublic) ?? null;
}

// ---- Read contract for the team hub (till / shift / profile) -
// The downstream lanes call these (anon key is fine — SECURITY DEFINER RPCs,
// non-PII projection). Single booking, or a batch for a whole shift.
export async function loadBookingOrderPublic(
  reservationId: string,
): Promise<BookingOrderPublic | null> {
  const { data, error } = await supabase().rpc("nd_booking_order", {
    p_reservation_id: reservationId,
  });
  if (error) throw error;
  return (data as BookingOrderPublic) ?? null;
}

export async function loadBookingOrdersPublic(
  reservationIds: string[],
): Promise<Record<string, BookingOrderPublic>> {
  const ids = Array.from(new Set(reservationIds.filter(Boolean)));
  if (ids.length === 0) return {};
  const { data, error } = await supabase().rpc("nd_booking_orders_for", {
    p_reservation_ids: ids,
  });
  if (error) throw error;
  return (data as Record<string, BookingOrderPublic>) ?? {};
}

// ---- Live pickers: On A Roll food + party packages ----------
// Both live JSONB document stores are served via public edge functions (their
// tables are RLS-locked with no anon/auth policy). The fn host is the live
// nodice-bar project (matches barMenu.ts / XmasPackageBuilder.tsx).

const FN_HOST =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://rntcujcpsozvuxvmlejv.supabase.co";

async function callFn(fn: string, body: unknown): Promise<any> {
  const r = await fetch(`${FN_HOST}/functions/v1/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

// A pickable catalogue entry — what the office taps to add a snapshotted line.
export type PickItem = {
  ref: string | null;
  name: string;
  unit_price_pence: number;
  kind: BookingOrderKind;
  desc?: string;
};
export type PickGroup = { title: string; items: PickItem[] };

const toPence = (pounds: unknown): number => {
  const n = parseFloat(String(pounds));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

// Live On A Roll food (menu_catalog via the `menu` fn → getMenu). Flattened to
// one group per non-archived section, each item carrying its live sell price.
export async function loadOnARollFood(): Promise<PickGroup[]> {
  const j = await callFn("menu", { action: "getMenu" }).catch(() => null);
  const sections: any[] = Array.isArray(j?.sections) ? j.sections : [];
  const groups: PickGroup[] = [];
  for (const s of sections) {
    if (!s || s.archived) continue;
    const items: PickItem[] = (Array.isArray(s.items) ? s.items : [])
      .filter((i: any) => i && !i.archived && i.name)
      .map((i: any) => ({
        ref: String(i.id ?? ""),
        name: String(i.name),
        unit_price_pence: Number(i.sell_pence) || 0,
        kind: "food" as const,
        desc: i.desc || "",
      }));
    if (items.length) groups.push({ title: String(s.name || "Food"), items });
  }
  return groups;
}

// Live party packages + drinks + extras (xmas_packages via the `xmas-packages`
// fn → get). Options are grouped by their category; prices are per-head pounds.
// `note` info-pills are skipped (they're display-only, no price).
export async function loadPartyPackages(): Promise<PickGroup[]> {
  const j = await callFn("xmas-packages", { action: "get" }).catch(() => null);
  const opts: any[] = Array.isArray(j?.data?.options) ? j.data.options : [];
  const categoryKind = (c: string): BookingOrderKind =>
    c === "drinks" ? "drink" : c === "food" ? "food" : "package";
  const buckets: Record<string, PickItem[]> = {};
  for (const o of opts) {
    if (!o || o.note || !o.name) continue;
    const cat = String(o.category || "extras");
    (buckets[cat] ||= []).push({
      ref: `xmas:${String(o.id)}`,
      name: String(o.name),
      unit_price_pence: toPence(o.price),
      kind: categoryKind(cat),
      desc: o.desc || "",
    });
  }
  const labelFor: Record<string, string> = {
    drinks: "Drinks",
    entertainment: "Entertainment & extras",
    food: "Food packages",
    extras: "Extras",
  };
  return Object.keys(buckets).map((c) => ({
    title: labelFor[c] || c.charAt(0).toUpperCase() + c.slice(1),
    items: buckets[c],
  }));
}
