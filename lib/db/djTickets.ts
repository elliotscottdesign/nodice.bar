"use client";

// =============================================================
// djTickets — ticketed DJ nights ("DJ Special Events")
// =============================================================
// Selected DJ nights sell online tickets with a promoter, reusing the
// EXISTING special-event ticketing + promoter portal. The DJ night stays the
// single source of truth (date, DJ, artwork) and renders ONCE on /events as a
// synthetic read-only card from `lib/db/djNights.ts`. A ticketed `events` row
// — the SHADOW — is created for that night, keyed to it by `events.dj_night_key
// = dj-<date>-<slot>` (the same synthetic id djNights builds). The shadow only
// carries the ticket tiers, the promoter and the /event?o=<id> checkout page;
// it never draws its own calendar card (the DJ card does, with a Buy-Tickets
// CTA pointing at the shadow's /event page).
//
// Everything here degrades gracefully if the `dj_night_key` column hasn't been
// added yet (migration 20261202000001) — reads return empty, so the public
// site keeps working and simply shows no Buy-Tickets button until it lands.
// =============================================================

import { supabase } from "@/lib/supabase";
import { djEventKey } from "@/lib/db/djNights";

const PROJECT = "https://rntcujcpsozvuxvmlejv.supabase.co";
// Team-hub public confirmed-nights feed (same Supabase project).
const DJ_FEED = `${PROJECT}/functions/v1/events-feed`;
// Team-hub DJ admin edge function — the sanctioned path to flip a DJ night's
// ticket state (also gates the public feed's sells_tickets/ticket_url fields).
const DJ_ADMIN = `${PROJECT}/functions/v1/dj-admin`;
// The public SEND_SECRET shared across this project's functions (team-hub side
// already ships it). Authorises the setTickets write-back below.
const SEND_SECRET = "33394275513216b85489a6f16f61fb6646ace49365b12f74";

// The customer-facing apex. The written-back Buy-Tickets URL must be absolute
// so it works pasted into the DJ tool's flyer / zine / listing.
const PUBLIC_ORIGIN = "https://nodice.bar";

/** The stable, paste-anywhere checkout page for a shadow events row. */
export function buyTicketsUrl(eventId: string): string {
  return `${PUBLIC_ORIGIN}/event?o=${eventId}`;
}

export type DjShadowEvent = {
  id: string;
  dj_night_key: string;
  requires_ticket: boolean;
  registration_open: boolean;
};

// Map the SHADOW events rows for a set of DJ-night keys. Scoped to the given
// keys so the query never grows with the table, and skipped entirely when no
// DJ nights are in range. Never throws: a missing `dj_night_key` column (pre-
// migration) or any error yields an empty map, so callers just fall back to
// "no tickets yet".
export async function loadDjShadowEventsByKeys(
  keys: string[],
): Promise<Map<string, DjShadowEvent>> {
  const out = new Map<string, DjShadowEvent>();
  if (!keys.length) return out;
  try {
    const { data, error } = await supabase()
      .from("events")
      .select("id, dj_night_key, requires_ticket, registration_open")
      .in("dj_night_key", keys);
    if (error || !Array.isArray(data)) return out;
    for (const r of data as DjShadowEvent[]) {
      if (r.dj_night_key) out.set(r.dj_night_key, r);
    }
    return out;
  } catch {
    return out;
  }
}

type FeedNight = { date?: string; slot?: string | null };

// Recover a DJ night's RAW slot (null vs a literal value) from the public feed
// by matching its synthetic key. The key alone can't tell `slot=null` from a
// slot literally named "main" (djEventKey folds both to "main"), and the team
// hub's dj_slots row is keyed on the real slot — so we look it up rather than
// guess. Returns `{ date, slot }` or null if the night isn't on the feed.
async function resolveDateSlot(
  djKey: string,
): Promise<{ date: string; slot: string | null } | null> {
  try {
    const res = await fetch(DJ_FEED, { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data)) return null;
    for (const n of data as FeedNight[]) {
      if (typeof n?.date !== "string") continue;
      if (djEventKey(n.date, n.slot) === djKey) {
        return { date: n.date, slot: n.slot ?? null };
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Publish the shadow's public Buy-Tickets URL back onto the DJ night via the
// team hub's `dj-admin` setTickets action, so the DJ tool's flyer / zine /
// listing all show the button. `on=false` clears it (tickets taken down).
// Never throws — a write-back failure must not block the admin save; the
// caller surfaces the returned ok/error instead.
export async function publishDjTicketsWriteBack(
  djKey: string,
  opts: { ticketUrl: string; promoterRef: string | null; on: boolean },
): Promise<{ ok: boolean; error: string | null }> {
  const ds = await resolveDateSlot(djKey);
  if (!ds) {
    return {
      ok: false,
      error:
        "Couldn't find this DJ night on the team-hub feed, so the Buy-Tickets button wasn't pushed to the DJ tool. The website ticket page still works.",
    };
  }
  try {
    const res = await fetch(DJ_ADMIN, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        secret: SEND_SECRET,
        action: "setTickets",
        date: ds.date,
        slot: ds.slot,
        on: opts.on,
        ticketUrl: opts.on ? opts.ticketUrl : null,
        promoterRef: opts.on ? opts.promoterRef : null,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      return { ok: false, error: txt || `dj-admin returned ${res.status}` };
    }
    return { ok: true, error: null };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "network error" };
  }
}
