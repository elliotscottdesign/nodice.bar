// =============================================================
// No-show table deposits — shared client constants + copy helpers
// =============================================================
// Founder decisions LOCKED 3 Dec 2026:
//   • every online table booking SAVES A CARD at £10/head (Stripe
//     SetupIntent — nothing is charged up front).
//   • money is only taken AFTER the night, and only if the party
//     did not arrive. The team confirms each no-show charge.
//   • charging is whole-booking (someone arrived → cleared; nobody
//     showed → full £10 × heads).
//   • a booking cancelled 24h+ before the date is released free.
//
// The deposit RATE lives on each bar_reservations row as
// `deposit_rate_pence` (DB default 1000). This file holds the single
// client-side DEFAULT used for copy BEFORE a row exists (the public
// /book/table pre-booking blurb). Never hard-code "£10" in a string —
// always format from the rate so one change flows everywhere.
// =============================================================

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/stripe";

/** £10 per head, in pence. Matches the bar_reservations.deposit_rate_pence
 *  DB default. The engine reads the per-row value when it charges; this is
 *  only the figure shown in pre-booking copy. */
export const DEPOSIT_RATE_PENCE = 1000;

/** Free-cancellation window before the reservation, in hours. */
export const DEPOSIT_CANCEL_WINDOW_HOURS = 24;

/** Fri/Sat "Book a Base" (founder 13 Dec 2026): on busy Friday & Saturday
 *  nights a booking is a BASE — two tables, under-seat storage, seating for
 *  6 — held for the whole night. The no-show hold is a flat £60 (6 seats ×
 *  the per-head rate), whatever the group size. One number, never hard-coded:
 *  BASE_SEATS × DEPOSIT_RATE_PENCE. */
export const BASE_SEATS = 6;

// Edge-function endpoints (Supabase). Mirrors lib/stripe.ts style.
export const DEPOSIT_CREATE_URL = `${SUPABASE_URL}/functions/v1/deposit-create`;
export const DEPOSIT_PREPARE_URL = `${SUPABASE_URL}/functions/v1/deposit-prepare`;
export const DEPOSIT_CONFIRM_URL = `${SUPABASE_URL}/functions/v1/deposit-confirm`;
export const DEPOSIT_CANCEL_URL = `${SUPABASE_URL}/functions/v1/deposit-cancel`;
export const DEPOSIT_CHARGE_URL = `${SUPABASE_URL}/functions/v1/deposit-charge`;

export { SUPABASE_ANON_KEY };

/** "£10" — whole-pounds when it divides evenly, else £X.XX. */
export function fmtPounds(pence: number): string {
  if (pence % 100 === 0) return `£${pence / 100}`;
  return `£${(pence / 100).toFixed(2)}`;
}

/** Per-head rate, pretty. e.g. "£10 per head". */
export function rateCopy(ratePence: number = DEPOSIT_RATE_PENCE): string {
  return `${fmtPounds(ratePence)} per head`;
}

/**
 * The one no-show policy sentence, generated from the live rate so the
 * number is never hard-coded. Used on /book/table and the card-save page.
 */
export function depositPolicyCopy(ratePence: number = DEPOSIT_RATE_PENCE): string {
  return (
    `${fmtPounds(ratePence)} per head no-show fee — your card is saved, ` +
    `nothing is charged unless you don't turn up. ` +
    `Free cancellation up to ${DEPOSIT_CANCEL_WINDOW_HOURS} hours before.`
  );
}

/**
 * Fri/Sat "Book a Base" no-show policy sentence — a flat £60 (6 seats ×
 * rate) hold for the whole-night base, generated from the live rate so the
 * figure is never hard-coded. Used on /book/table when the chosen date is a
 * Friday or Saturday.
 */
export function baseDepositCopy(ratePence: number = DEPOSIT_RATE_PENCE): string {
  const total = BASE_SEATS * ratePence;
  return (
    `${fmtPounds(total)} to hold your base — seating for ${BASE_SEATS}, ` +
    `your card is saved and nothing is charged unless nobody turns up. ` +
    `Free cancellation up to ${DEPOSIT_CANCEL_WINDOW_HOURS} hours before.`
  );
}

/** Build the customer-facing card-save / manage link for a token. */
export function depositLink(token: string, origin?: string): string {
  const base =
    origin ||
    (typeof window !== "undefined" ? window.location.origin : "https://nodice.bar");
  return `${base}/deposit?t=${encodeURIComponent(token)}`;
}

export type HoldStatus =
  | "link_sent"
  | "held"
  | "released"
  | "charged"
  | "charge_failed"
  | "cancelled";
