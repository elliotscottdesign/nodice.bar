"use client";

import { useEffect, useRef, useState } from "react";
import { confirmDialog, alertDialog } from "@/lib/dialog";
import { AdminCard } from "@/components/admin/AdminCard";
import { Hint } from "@/components/admin/InfoMode";
import AddReservationForm from "@/components/admin/AddReservationForm";
import BookingNoteReply from "@/components/admin/BookingNoteReply";
import TimeField from "@/components/admin/TimeField";
import DatePickerInput from "@/components/admin/DatePickerInput";
import BookingLockedTag from "@/components/admin/BookingLockedTag";
import {
  loadAllTableSurfaceReservations,
  setUnifiedReservationStatus,
  setBarReservationPoster,
  clearBarReservationPoster,
  sendBookingInvitation,
  updateBarReservation,
  type DbBarReservation,
  type UnifiedReservation,
} from "@/lib/db/barReservations";
import { loadEnquiryIdsByBookingIds } from "@/lib/db/enquiries";
import { supabase } from "@/lib/supabase";
import RefundControls from "@/components/admin/RefundControls";
import DepositControl from "@/components/admin/DepositControl";
import {
  loadRefundsFor,
  refundedPence,
  type BookingRefund,
} from "@/lib/db/refunds";
import EventPosterStudio from "@/components/admin/EventPosterStudio";
import PosterDownloads from "@/components/admin/PosterDownloads";
import PayStatusChip from "@/components/admin/PayStatusChip";
import EnquiryLink from "@/components/admin/EnquiryLink";
import ArrivedHeadcount from "@/components/admin/ArrivedHeadcount";
import Notice from "@/components/Notice";

const STRIPE_PAYMENT_URL = (pi: string) =>
  `https://dashboard.stripe.com/payments/${pi}`;

// For the confirm-time email offer on pending rows — same Edge Function
// the manual add form uses (handles both pool + table kinds).
const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  "https://rntcujcpsozvuxvmlejv.supabase.co";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SEND_CONFIRMATION_URL = `${SUPABASE_URL}/functions/v1/send-pool-confirmation`;
const POOL_ADDON_URL = `${SUPABASE_URL}/functions/v1/pool-addon`;

// Pool price windows drive the auto-filled fee in the Add-pool form. Same
// shape + rate logic the pool-checkout / pool-addon Edge Functions use, so
// the number the office sees matches what the server would compute.
type PriceWindow = {
  days_of_week: number[];
  start_time: string;
  end_time: string;
  price_per_30min_pence: number;
  is_default: boolean;
  priority: number;
};
function estimatePoolPence(
  windows: PriceWindow[],
  dateIso: string,
  timeHHMM: string,
  durationMin: number,
): number {
  if (!dateIso || !timeHHMM || !durationMin || durationMin <= 0) return 0;
  const t2m = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  const sorted = [...windows].sort((a, b) => b.priority - a.priority);
  const dow = new Date(`${dateIso}T00:00:00Z`).getUTCDay();
  const per30 = (slotMin: number) => {
    for (const w of sorted) {
      if (!w.days_of_week.includes(dow)) continue;
      const ws = t2m(w.start_time);
      const we = t2m(w.end_time);
      if (slotMin < ws || slotMin >= we) continue;
      return w.price_per_30min_pence;
    }
    const def = sorted.find((w) => w.is_default);
    return def ? def.price_per_30min_pence : 600;
  };
  const start = t2m(timeHHMM);
  const blocks = Math.ceil(durationMin / 30);
  let total = 0;
  for (let i = 0; i < blocks; i++) total += per30(start + i * 30);
  return total || Math.ceil(durationMin / 30) * 600;
}

function looksLikeRealEmail(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s || s === "info@nodice.bar") return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

const editInputCls =
  "w-full rounded-lg border border-cream/15 bg-ink/30 px-3 py-2 text-sm text-cream " +
  "placeholder:text-cream/40 focus:border-plonkPink focus:outline-none";

// Admin list view for /book/pool + /book/table reservations. The
// public booking forms drop rows in as 'pending' — the admin confirms
// or cancels here. Stripe / email confirmation are stubs for now;
// confirming today just updates the status.

type Filter = "pending" | "confirmed" | "cancelled" | "refunded" | "all";

function describe(err: unknown, fallback: string) {
  if (err instanceof Error) return err.message;
  return fallback;
}

function formatDate(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function formatTime(hhmm: string): string {
  // "19:30:00" -> "7:30pm" style.
  const [hStr, mStr] = hhmm.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  const ampm = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`}${ampm}`;
}

// Fri/Sat "Book a Base": 5 bases, each a table pair (Base N = tables 2N-1 & 2N).
// Stored on bar_reservations.base_numbers (smallint[]); the till reads + writes
// the SAME column, so an assignment here shows on every till and vice-versa.
function baseNumsOf(r: UnifiedReservation): number[] {
  const raw = (r as unknown as { base_numbers?: unknown }).base_numbers;
  return Array.isArray(raw)
    ? [...new Set(raw.map((n) => Math.round(Number(n))).filter((n) => n >= 1 && n <= 5))].sort((a, b) => a - b)
    : [];
}
function isBaseNight(iso: string): boolean {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return d === 5 || d === 6; // Fri or Sat
}
const baseTablesLabel = (n: number) => `T${n * 2 - 1}&${n * 2}`;

export default function BarReservationsClient({
  kindFilter = "all",
}: {
  // Restrict visible rows to a single kind. /admin/bar-reservations
  // (legacy combined URL) leaves this as "all"; /admin/table-reservations
  // and /admin/pool-reservations pass the matching value so each page
  // is focused on one product. Founder rule (2026-06-22): pool + table
  // live on separate admin pages so staff don't have to filter to read
  // their own shift.
  kindFilter?: "pool" | "table" | "all";
} = {}) {
  const [rows, setRows] = useState<UnifiedReservation[]>([]);
  // bookingId -> enquiryId for rows that came from a CRM enquiry (so we can
  // show a "View enquiry" link back to the comms thread). Batched reverse
  // lookup per load; empty when a booking has no enquiry.
  const [enquiryLinks, setEnquiryLinks] = useState<Record<string, string>>({});
  const [refunds, setRefunds] = useState<Map<string, BookingRefund[]>>(new Map());
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // Search box — matches name / email / phone / notes.
  const [search, setSearch] = useState("");
  // Date filter (2026-08-26 founder request): bookings stack closest
  // date first. "Upcoming" is the default working view; "Past" flips
  // to most-recent-first. The jump-to-date box overrides the pills.
  const [dateFilter, setDateFilter] = useState<
    "upcoming" | "today" | "week" | "past" | "all"
  >("upcoming");
  const [jumpDate, setJumpDate] = useState("");
  // Inline-edit state — only one row open at a time.
  const [editingId, setEditingId] = useState<string | null>(null);
  // The inline edit form opens BELOW a long booking card (past the arrived
  // panel, action row and any pool/extras panels), so without this it lands
  // off-screen and the office thinks "Edit" did nothing. Smooth-scroll it
  // into view on open — the repo's click-to-reveal → auto-scroll rule.
  const editRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!editingId) return;
    const id = requestAnimationFrame(() => {
      editRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => cancelAnimationFrame(id);
  }, [editingId]);
  // Invitation maker — which booking's invitation panel is open (one at a time).
  const [invId, setInvId] = useState<string | null>(null);
  // Add-pool-time state (office pool add-on on a table booking). One form
  // open at a time. priceWindows feed the auto-filled fee.
  const [priceWindows, setPriceWindows] = useState<PriceWindow[]>([]);
  const [poolFormId, setPoolFormId] = useState<string | null>(null);
  const [poolForm, setPoolForm] = useState<{
    date: string;
    time: string;
    duration: string;
    amount: string; // pounds, as typed
    email: boolean;
  } | null>(null);
  // Transient per-row note ("Pool time added — link copied", etc.).
  const [poolMsg, setPoolMsg] = useState<{ id: string; text: string } | null>(
    null,
  );
  // Golf-ticket + token-pack extras added to an existing booking — the office
  // add-on that mirrors "Add pool time" but for 🏌️ golf + 🪙 tokens. One form
  // open at a time; rates pre-fill from booking_addon_rates (fallback 700/400).
  const [extrasFormId, setExtrasFormId] = useState<string | null>(null);
  const [extrasForm, setExtrasForm] = useState<{
    golfQty: string;
    golfPrice: string; // £ per ticket, as typed
    tokenPacks: string;
    tokenPrice: string; // £ per pack of 5, as typed
    email: boolean;
  } | null>(null);
  const [golfRatePence, setGolfRatePence] = useState(700);
  const [tokenRatePence, setTokenRatePence] = useState(400);
  // Number fields kept as strings so the founder can clear the box
  // and type a new value — a raw number state coerces empty back to
  // the default the instant the input goes blank.
  const [editForm, setEditForm] = useState<{
    reservation_date: string;
    start_time: string;
    duration_minutes: string;
    party_size: string;
    name: string;
    email: string;
    phone: string;
    notes: string;
  } | null>(null);
  // Initial filter respects ?filter=all|pending|confirmed|cancelled in
  // the URL so the founder can bookmark "all bookings" or land staff
  // directly on the right tab via a shared link. Default is "all"
  // (founder 19 Oct 2026) — "pending" is usually empty, which left the
  // page looking blank; matches the golf + tournament lists.
  const [filter, setFilter] = useState<Filter>(() => {
    if (typeof window === "undefined") return "all";
    const q = new URLSearchParams(window.location.search).get("filter");
    if (
      q === "all" || q === "pending" || q === "confirmed" ||
      q === "cancelled" || q === "refunded"
    )
      return q;
    return "all";
  });

  async function reload() {
    setLoading(true);
    setErr("");
    try {
      // loadAllTableSurfaceReservations returns the bar_reservations
      // table + pool rows. The kindFilter below decides which subset to show.
      const data = await loadAllTableSurfaceReservations();
      setRows(data);
      // Which of these became a CRM enquiry? Non-fatal — a failure here just
      // hides the "View enquiry" links, it never blocks the list.
      try {
        setEnquiryLinks(await loadEnquiryIdsByBookingIds(data.map((r) => r.id)));
      } catch {
        setEnquiryLinks({});
      }
      // Refund history for these bookings — optional (no badges on failure).
      try {
        setRefunds(await loadRefundsFor("bar_reservations", data.map((r) => r.id)));
      } catch {
        setRefunds(new Map());
      }
    } catch (e) {
      setErr(describe(e, "Failed to load reservations"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
    // Load pool price windows once so the Add-pool form can auto-fill the
    // fee. Non-fatal if it fails — the office can still type an amount.
    supabase()
      .from("bookable_price_windows")
      .select(
        "days_of_week,start_time,end_time,price_per_30min_pence,is_default,priority",
      )
      .eq("product_id", "pool")
      .then(({ data }) => {
        if (data) setPriceWindows(data as PriceWindow[]);
      });
    // Golf + token add-on unit prices (edit per-booking). Fail-open to the
    // till rates (golf £7, token pack £4) if the config row can't be read.
    supabase()
      .from("booking_addon_rates")
      .select("id,unit_pence")
      .in("id", ["golf", "token_pack"])
      .then(({ data }) => {
        for (const row of (data ?? []) as { id: string; unit_pence: number }[]) {
          if (row.id === "golf") setGolfRatePence(row.unit_pence);
          if (row.id === "token_pack") setTokenRatePence(row.unit_pence);
        }
      });
  }, []);

  // ─── Add pool time (office pool add-on) ────────────────────────────
  function poundsFromEstimate(
    dateIso: string,
    timeHHMM: string,
    durationMin: number,
  ): string {
    const p = estimatePoolPence(priceWindows, dateIso, timeHHMM, durationMin);
    return p > 0 ? (p / 100).toFixed(2) : "";
  }
  function openPoolForm(r: UnifiedReservation) {
    if (poolFormId === r.id) {
      setPoolFormId(null);
      setPoolForm(null);
      return;
    }
    const date = r.reservation_date;
    const time = (r.start_time ?? "19:00").slice(0, 5);
    const duration = "60";
    setPoolForm({
      date,
      time,
      duration,
      amount: poundsFromEstimate(date, time, 60),
      email: false,
    });
    setPoolFormId(r.id);
  }
  // The pool fee is LOCKED to the config rate — always recompute it from
  // date/time/duration; it's never hand-editable (no mis-key possible).
  function updatePoolField(
    patch: Partial<{ date: string; time: string; duration: string; amount: string; email: boolean }>,
  ) {
    setPoolForm((f) => {
      if (!f) return f;
      const next = { ...f, ...patch };
      const mins = parseInt(next.duration, 10);
      next.amount = poundsFromEstimate(next.date, next.time, mins || 0);
      return next;
    });
  }
  async function submitPoolAddon(r: UnifiedReservation) {
    if (!poolForm) return;
    const mins = Math.max(15, Math.min(600, parseInt(poolForm.duration, 10) || 60));
    const amountPence = Math.round((parseFloat(poolForm.amount) || 0) * 100);
    if (amountPence <= 0) {
      setErr("Enter a pool fee greater than £0 (or clear the box to use the standard rate — but it came out as £0).");
      return;
    }
    setBusyId(r.id);
    setErr("");
    setPoolMsg(null);
    try {
      const res = await fetch(POOL_ADDON_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          parent_reservation_id: r.id,
          reservation_date: poolForm.date,
          start_time: poolForm.time,
          duration_minutes: mins,
          amount_pence: amountPence,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      const payUrl: string | undefined = json?.pay_url;
      // Optionally email the customer the pay link now — this re-sends the
      // table confirmation, which now carries the pool line + Pay button.
      let emailNote = "";
      if (poolForm.email && looksLikeRealEmail(r.email) && payUrl) {
        try {
          const em = await fetch(SEND_CONFIRMATION_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              apikey: SUPABASE_ANON_KEY,
              Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            },
            body: JSON.stringify({ reservation_id: r.id, include_notes: false }),
          });
          emailNote = em.ok
            ? " Pay link emailed to the customer."
            : ` (Email failed: HTTP ${em.status}.)`;
        } catch (e) {
          emailNote = ` (Email errored: ${describe(e, "network problem")})`;
        }
      } else if (poolForm.email) {
        emailNote = " (No email — the address looks like a placeholder.)";
      }
      // Copy the pay link to the clipboard for convenience.
      if (payUrl) {
        try {
          await navigator.clipboard.writeText(payUrl);
        } catch {
          /* clipboard may be blocked — the link still shows on the card */
        }
      }
      setPoolFormId(null);
      setPoolForm(null);
      setPoolMsg({
        id: r.id,
        text: `Pool time added — pay link ready${payUrl ? " (copied to clipboard)" : ""}.${emailNote}`,
      });
      await reload();
    } catch (e) {
      setErr(describe(e, "Failed to add pool time"));
    } finally {
      setBusyId(null);
    }
  }

  // ─── Add golf tickets + tokens (office extras add-on) ───────────────
  // Mirrors Add pool time but for 🏌️ golf + 🪙 tokens: no slot booked, just
  // paid extras on this booking via the same pool-addon fn (one pay link).
  function openExtrasForm(r: UnifiedReservation) {
    if (extrasFormId === r.id) {
      setExtrasFormId(null);
      setExtrasForm(null);
      return;
    }
    setPoolFormId(null); // only one add form open at a time
    setPoolForm(null);
    setExtrasForm({
      golfQty: "",
      golfPrice: (golfRatePence / 100).toFixed(2),
      tokenPacks: "",
      tokenPrice: (tokenRatePence / 100).toFixed(2),
      email: false,
    });
    setExtrasFormId(r.id);
  }

  async function submitExtras(r: UnifiedReservation) {
    if (!extrasForm) return;
    const golfQty = Math.max(0, parseInt(extrasForm.golfQty, 10) || 0);
    const tokenPacks = Math.max(0, parseInt(extrasForm.tokenPacks, 10) || 0);
    if (golfQty <= 0 && tokenPacks <= 0) {
      setErr("Add at least one golf ticket or token pack.");
      return;
    }
    const golfUnit = Math.round((parseFloat(extrasForm.golfPrice) || 0) * 100);
    const tokenUnit = Math.round((parseFloat(extrasForm.tokenPrice) || 0) * 100);
    setBusyId(r.id);
    setErr("");
    setPoolMsg(null);
    try {
      const payload: {
        parent_reservation_id: string;
        golf?: { qty: number; unit_pence?: number };
        tokens?: { packs: number; unit_pence?: number };
      } = { parent_reservation_id: r.id };
      if (golfQty > 0)
        payload.golf = { qty: golfQty, ...(golfUnit > 0 ? { unit_pence: golfUnit } : {}) };
      if (tokenPacks > 0)
        payload.tokens = {
          packs: tokenPacks,
          ...(tokenUnit > 0 ? { unit_pence: tokenUnit } : {}),
        };
      const res = await fetch(POOL_ADDON_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const payUrl: string | undefined = json?.pay_url;
      let emailNote = "";
      if (extrasForm.email && looksLikeRealEmail(r.email) && payUrl) {
        try {
          const em = await fetch(SEND_CONFIRMATION_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              apikey: SUPABASE_ANON_KEY,
              Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            },
            body: JSON.stringify({ reservation_id: r.id, include_notes: false }),
          });
          emailNote = em.ok
            ? " Pay link emailed to the customer."
            : ` (Email failed: HTTP ${em.status}.)`;
        } catch (e) {
          emailNote = ` (Email errored: ${describe(e, "network problem")})`;
        }
      } else if (extrasForm.email) {
        emailNote = " (No email — the address looks like a placeholder.)";
      }
      if (payUrl) {
        try {
          await navigator.clipboard.writeText(payUrl);
        } catch {
          /* clipboard may be blocked — the link still shows on the card */
        }
      }
      const added = [
        golfQty > 0 ? `${golfQty} golf` : "",
        tokenPacks > 0 ? `${tokenPacks} token pack${tokenPacks === 1 ? "" : "s"}` : "",
      ]
        .filter(Boolean)
        .join(" + ");
      setExtrasFormId(null);
      setExtrasForm(null);
      setPoolMsg({
        id: r.id,
        text: `Added ${added} — pay link ready${payUrl ? " (copied to clipboard)" : ""}.${emailNote}`,
      });
      await reload();
    } catch (e) {
      setErr(describe(e, "Failed to add golf / tokens"));
    } finally {
      setBusyId(null);
    }
  }

  // Roll every still-unpaid extra on this booking into ONE combined pay link,
  // without adding anything new. Repairs a booking split across two old links
  // (pool on its own link + golf/tokens on another) — the pool-addon fn sweeps
  // them together, clears the stale links, and deactivates the previous one.
  async function recombineExtras(r: UnifiedReservation) {
    setBusyId(r.id);
    setErr("");
    setPoolMsg(null);
    try {
      const res = await fetch(POOL_ADDON_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({ parent_reservation_id: r.id, recombine: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setPoolMsg({
        id: r.id,
        text: `Combined into one pay link.${json?.warning ? ` Note: ${json.warning}` : ""}`,
      });
      await reload();
    } catch (e) {
      setErr(describe(e, "Failed to combine the extras into one link"));
    } finally {
      setBusyId(null);
    }
  }

  async function emailPayLink(r: UnifiedReservation) {
    setBusyId(r.id);
    setErr("");
    setPoolMsg(null);
    try {
      const res = await fetch(SEND_CONFIRMATION_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({ reservation_id: r.id, include_notes: false }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setPoolMsg({ id: r.id, text: "Pay link emailed to the customer." });
    } catch (e) {
      setErr(describe(e, "Failed to email the pay link"));
    } finally {
      setBusyId(null);
    }
  }

  // 🪑 Fri/Sat "Book a Base": set this booking's base(s) and persist to the
  // shared bar_reservations.base_numbers column. Optimistic; reverts on error.
  async function setRowBases(r: UnifiedReservation, next: number[]) {
    const cur = baseNumsOf(r);
    const value: number[] | null = next.length ? next : null;
    setBusyId(r.id);
    setErr("");
    setRows((rs) =>
      rs.map((x) => (x.id === r.id ? ({ ...x, base_numbers: value } as UnifiedReservation) : x)),
    );
    const { error } = await supabase()
      .from("bar_reservations")
      .update({ base_numbers: value })
      .eq("id", r.id);
    setBusyId(null);
    if (error) {
      setRows((rs) =>
        rs.map((x) =>
          x.id === r.id
            ? ({ ...x, base_numbers: cur.length ? cur : null } as UnifiedReservation)
            : x,
        ),
      );
      setErr(describe(error, "Couldn't save the base. Try again."));
    }
  }
  function toggleBase(r: UnifiedReservation, n: number) {
    const cur = baseNumsOf(r);
    const next = cur.includes(n)
      ? cur.filter((x) => x !== n)
      : (cur.length >= 2 ? [...cur.slice(1), n] : [...cur, n]).sort((a, b) => a - b);
    void setRowBases(r, next);
  }

  async function setStatus(
    row: UnifiedReservation,
    status: DbBarReservation["status"],
  ) {
    setBusyId(row.id);
    setErr("");
    try {
      await setUnifiedReservationStatus(row, status);
      // Pending → confirmed is the moment a pencilled-in booking becomes
      // real, so offer the standard confirmation email here (manual
      // pending entries never emailed at creation). Only for rows with a
      // real-looking address — never the info@ walk-in placeholder.
      if (
        status === "confirmed" &&
        row.status === "pending" &&
        row.source === "bar" &&
        looksLikeRealEmail(row.email) &&
        (await confirmDialog(
          `Send ${row.name} the confirmation email now? (${row.email})`,
          { danger: false, confirmLabel: "Send", title: "Send confirmation?" },
        ))
      ) {
        try {
          const res = await fetch(SEND_CONFIRMATION_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              apikey: SUPABASE_ANON_KEY,
              Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
            },
            body: JSON.stringify({
              reservation_id: row.id,
              include_notes: false,
            }),
          });
          if (!res.ok)
            setErr(
              `Confirmed, but the email failed (HTTP ${res.status}) — you can resend by cancelling and re-confirming.`,
            );
        } catch (e) {
          setErr(
            `Confirmed, but the email errored: ${describe(e, "network problem")}`,
          );
        }
      }
      await reload();
    } catch (e) {
      setErr(describe(e, "Failed to update reservation"));
    } finally {
      setBusyId(null);
    }
  }

  function startEdit(r: UnifiedReservation) {
    setEditingId(r.id);
    setEditForm({
      reservation_date: r.reservation_date,
      start_time: r.start_time.slice(0, 5),
      duration_minutes: String(r.duration_minutes),
      party_size: String(r.party_size),
      name: r.name,
      email: r.email,
      phone: r.phone ?? "",
      notes: r.notes ?? "",
    });
  }

  function cancelEdit() {
    setEditingId(null);
    setEditForm(null);
  }

  async function saveEdit(r: UnifiedReservation) {
    if (!editForm) return;
    setBusyId(r.id);
    setErr("");
    try {
      // Shared write path — the calendar's edit modal saves through the same
      // helper, so a change made anywhere shows across all views on reload.
      await updateBarReservation(r.id, {
        reservation_date: editForm.reservation_date,
        start_time: editForm.start_time,
        duration_minutes: parseInt(editForm.duration_minutes, 10) || 60,
        party_size: parseInt(editForm.party_size, 10) || 2,
        name: editForm.name,
        email: editForm.email,
        phone: editForm.phone,
        notes: editForm.notes,
      });
      cancelEdit();
      await reload();
    } catch (e) {
      setErr(describe(e, "Failed to save changes"));
    } finally {
      setBusyId(null);
    }
  }

  const kindRows =
    kindFilter === "all"
      ? rows
      : kindFilter === "table"
      ? rows.filter((r) => r.kind === "table")
      : rows.filter((r) => r.kind === "pool");
  const q = search.trim().toLowerCase();
  const searchedRows = !q
    ? kindRows
    : kindRows.filter((r) =>
        [r.name, r.email, r.phone ?? "", r.notes ?? ""]
          .some((v) => v.toLowerCase().includes(q)),
      );

  // Date filter + closest-first sort. Local-timezone "today" so a 00:30
  // shift close doesn't flip bookings into "past" five hours early.
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const weekEnd = new Date(now.getTime() + 7 * 86400_000);
  const weekIso = `${weekEnd.getFullYear()}-${String(weekEnd.getMonth() + 1).padStart(2, "0")}-${String(weekEnd.getDate()).padStart(2, "0")}`;
  const sortKey = (r: UnifiedReservation) =>
    `${r.reservation_date}T${r.start_time}`;
  const dateRows = (() => {
    let rs = searchedRows;
    if (jumpDate) rs = rs.filter((r) => r.reservation_date === jumpDate);
    else if (dateFilter === "today")
      rs = rs.filter((r) => r.reservation_date === todayIso);
    else if (dateFilter === "upcoming")
      rs = rs.filter((r) => r.reservation_date >= todayIso);
    else if (dateFilter === "week")
      rs = rs.filter(
        (r) => r.reservation_date >= todayIso && r.reservation_date <= weekIso,
      );
    else if (dateFilter === "past")
      rs = rs.filter((r) => r.reservation_date < todayIso);
    // Closest date first. "Past" reads most-recent-first instead —
    // yesterday is more useful than last month.
    const pastMode = !jumpDate && dateFilter === "past";
    return [...rs].sort((a, b) =>
      pastMode
        ? sortKey(b).localeCompare(sortKey(a))
        : sortKey(a).localeCompare(sortKey(b)),
    );
  })();
  const filtered =
    filter === "all"
      ? dateRows
      : filter === "confirmed"
      ? // Paid = charged via Stripe = as confirmed as it gets (founder
        // rule 2026-09-08: anything charged shows as confirmed).
        dateRows.filter((r) => r.status === "confirmed" || r.status === "paid")
      : dateRows.filter((r) => r.status === filter);

  const pendingCount = kindRows.filter((r) => r.status === "pending").length;

  // Manual-entry surface is only meaningful on a kind-specific page.
  // On the combined /admin/bar-reservations view we don't render a
  // button (the founder would have to pick a kind anyway — easier
  // to just go to the dedicated page).
  const manualKind: "table" | "pool" | null =
    kindFilter === "table" ? "table" : kindFilter === "pool" ? "pool" : null;

  return (
    <div className="space-y-6">
      {err && (
        <div className="rounded-lg border border-plonkPink/40 bg-plonkPink/10 px-4 py-3 text-sm text-plonkPink">
          {err}
        </div>
      )}

      {manualKind && (
        <AddReservationForm
          kind={manualKind}
          onCreated={() => {
            // Show the booking that was just added — the page defaults to the
            // "Pending" tab (usually empty), so after a confirmed manual add
            // jump to "All" so it's visible rather than landing on a blank list.
            setFilter("all");
            reload();
          }}
        />
      )}

      <div className="flex flex-wrap gap-3">
        {/* Search input — matches name, email, phone, notes, match name. */}
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, email, phone, notes, match…"
          className="min-w-[220px] flex-1 rounded-full border border-cream/15 bg-ink/40 px-4 py-1.5 text-xs text-cream placeholder:text-cream/40 focus:border-plonkPink focus:outline-none"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: "all" as const, label: "All" },
            { id: "confirmed" as const, label: "Confirmed" },
            { id: "pending" as const, label: `Pending${pendingCount ? ` (${pendingCount})` : ""}` },
            { id: "cancelled" as const, label: "Cancelled" },
            { id: "refunded" as const, label: "Refunded" },
          ]
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => setFilter(t.id)}
            className={`rounded-full border px-4 py-1.5 text-xs font-bold uppercase tracking-wider transition ${
              filter === t.id
                ? "border-plonkPink bg-plonkPink text-white"
                : "border-cream/15 bg-ink/40 text-cream/75 hover:border-cream/40"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Date filters + calendar view (2026-08-26 founder request). */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: "upcoming" as const, label: "Upcoming" },
            { id: "today" as const, label: "Today" },
            { id: "week" as const, label: "Next 7 days" },
            { id: "past" as const, label: "Past" },
            { id: "all" as const, label: "All dates" },
          ]
        ).map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setDateFilter(t.id);
              setJumpDate("");
            }}
            className={`rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
              dateFilter === t.id && !jumpDate
                ? "border-plonkYellow bg-plonkYellow/15 text-plonkYellow"
                : "border-cream/15 bg-ink/40 text-cream/60 hover:border-cream/40"
            }`}
          >
            {t.label}
          </button>
        ))}
        <label className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-cream/45">
          Jump to
          <DatePickerInput
            value={jumpDate}
            onChange={setJumpDate}
            placeholder="Jump to date"
            buttonClassName={`rounded-full border px-3 py-1 text-xs font-semibold ${
              jumpDate
                ? "border-plonkYellow bg-plonkYellow/10 text-plonkYellow"
                : "border-cream/15 bg-ink/40 text-cream/75 focus:border-plonkPink"
            }`}
          />
        </label>
        {jumpDate && (
          <button
            onClick={() => setJumpDate("")}
            className="rounded-full border border-cream/15 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/60 hover:bg-cream/5"
          >
            ✕ Clear
          </button>
        )}
        <a
          href="/admin/calendar"
          className="ml-auto rounded-full border border-plonkTeal/50 bg-plonkTeal/10 px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/20"
        >
          📅 Calendar view
        </a>
      </div>

      {loading ? (
        <AdminCard>
          <p className="px-5 py-6 text-sm text-cream/55">Loading…</p>
        </AdminCard>
      ) : filtered.length === 0 ? (
        <AdminCard>
          <p className="px-5 py-6 text-sm text-cream/55">
            No {filter === "all" ? "" : filter + " "}reservations
            {jumpDate
              ? " on that date."
              : dateFilter === "upcoming"
              ? " coming up — try Past or All dates."
              : "."}
          </p>
        </AdminCard>
      ) : (
        <div className="space-y-3">
          {filtered.map((r) => {
            // Per-row extras state. The ONE combined pay link on the parent
            // (extras_pay_url) is the source of truth for pool + golf + tokens.
            const addon = r.pool_addon ?? null;
            const hasGolf = (r.golf_qty ?? 0) > 0;
            const hasTokens = (r.token_packs ?? 0) > 0;
            const unified = !!r.extras_pay_url; // combined link on the parent
            const poolOnLegacyLink = !!addon?.pool_pay_url; // child's own live link
            const splitLinks = unified && poolOnLegacyLink; // two links → combine
            const legacyPoolOnly = !unified && !!addon; // old pool-only add
            const showExtras = unified || hasGolf || hasTokens;
            return (
            <article
              key={r.id}
              className="rounded-2xl border border-cream/10 bg-ink/40 p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] ${
                        r.kind === "pool"
                          ? "bg-purple-500/15 text-purple-300"
                          : "bg-plonkYellow/15 text-plonkYellow"
                      }`}
                    >
                      {r.kind === "pool" ? "Pool" : "Table"}
                    </span>
                    {r.parent_reservation_id && (
                      <span className="rounded-full bg-cream/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] text-cream/60">
                        ↳ table add-on
                      </span>
                    )}
                    {r.status === "confirmed" || r.status === "paid" ? (
                      <BookingLockedTag name={r.name} />
                    ) : (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] ${
                          r.status === "pending"
                            ? "bg-amber-400/15 text-amber-300"
                            : "bg-cream/5 text-cream/40"
                        }`}
                      >
                        {r.status}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-2 font-display text-2xl">
                    {formatDate(r.reservation_date)} · {formatTime(r.start_time)}
                  </h3>
                  <p className="mt-1 text-sm text-cream/75">
                    {r.party_size} {r.party_size === 1 ? "guest" : "guests"}
                    {r.kind === "pool" && r.resource_count > 1
                      ? ` · ${r.resource_count} tables`
                      : ""}
                    {" · "}
                    {r.duration_minutes} min
                  </p>
                </div>

                {r.status === "pending" && (
                  <div className="flex gap-2">
                    <button
                      disabled={busyId === r.id}
                      onClick={() => setStatus(r, "confirmed")}
                      className="rounded-full bg-plonkPink px-4 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-plonkPink/90 disabled:opacity-50"
                    >
                      Confirm
                    </button>
                    <button
                      disabled={busyId === r.id}
                      onClick={() => setStatus(r, "cancelled")}
                      className="rounded-full border border-cream/15 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/75 transition hover:bg-cream/5 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  </div>
                )}
                {r.status === "confirmed" && (
                  <button
                    disabled={busyId === r.id}
                    onClick={() => setStatus(r, "cancelled")}
                    className="rounded-full border border-cream/15 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/75 transition hover:bg-cream/5 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                )}
                {r.status === "cancelled" && (
                  <button
                    disabled={busyId === r.id}
                    onClick={() => setStatus(r, "confirmed")}
                    className="rounded-full border border-cream/15 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/75 transition hover:bg-cream/5 disabled:opacity-50"
                  >
                    Restore
                  </button>
                )}
              </div>

              {r.kind === "table" && r.status !== "cancelled" && isBaseNight(r.reservation_date) && (() => {
                const mine = baseNumsOf(r);
                const takenElsewhere = new Map<number, string>();
                for (const o of rows) {
                  if (o.id === r.id || o.kind !== "table" || o.status === "cancelled") continue;
                  if (o.reservation_date !== r.reservation_date) continue;
                  for (const n of baseNumsOf(o)) if (!takenElsewhere.has(n)) takenElsewhere.set(n, o.name);
                }
                const clash = mine.filter((n) => takenElsewhere.has(n));
                return (
                  <div className="mt-4 border-t border-cream/10 pt-4">
                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cream/45">
                      🪑 Base — Fri/Sat · pick 1 or 2
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {[1, 2, 3, 4, 5].map((n) => {
                        const sel = mine.includes(n);
                        const taken = takenElsewhere.get(n);
                        return (
                          <button
                            key={n}
                            disabled={busyId === r.id}
                            onClick={() => toggleBase(r, n)}
                            title={taken ? `Also on ${taken}'s booking` : ""}
                            className={`rounded-full px-3 py-1.5 text-xs font-bold uppercase tracking-wider transition disabled:opacity-50 ${
                              sel
                                ? "bg-plonkYellow text-ink"
                                : taken
                                  ? "border border-plonkPink/50 text-plonkPink hover:bg-plonkPink/5"
                                  : "border border-cream/15 text-cream/75 hover:bg-cream/5"
                            }`}
                          >
                            Base {n} <span className="opacity-60">· {baseTablesLabel(n)}</span>
                          </button>
                        );
                      })}
                      {mine.length > 0 && (
                        <button
                          disabled={busyId === r.id}
                          onClick={() => void setRowBases(r, [])}
                          className="rounded-full border border-cream/15 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-cream/55 transition hover:bg-cream/5 disabled:opacity-50"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    {mine.length === 0 ? (
                      <p className="mt-1.5 text-xs text-amber-300">No base assigned yet.</p>
                    ) : (
                      <p className="mt-1.5 text-xs text-cream/60">
                        {mine.length === 1 ? `On Base ${mine[0]}` : `On Bases ${mine.join(" & ")}`} · tables{" "}
                        {mine.flatMap((n) => [n * 2 - 1, n * 2]).join(", ")}
                      </p>
                    )}
                    {clash.length > 0 && (
                      <p className="mt-1 text-xs font-semibold text-plonkPink">
                        ⚠ Base {clash.join(" & ")} also on {clash.map((n) => takenElsewhere.get(n)).join(", ")} — double-booked.
                      </p>
                    )}
                  </div>
                );
              })()}

              <div className="mt-4 grid gap-3 border-t border-cream/10 pt-4 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cream/45">
                    Contact
                  </p>
                  <p className="mt-1 text-sm text-cream">{r.name}</p>
                  <a
                    href={`mailto:${r.email}`}
                    className="text-sm text-plonkPink underline-offset-2 hover:underline"
                  >
                    {r.email}
                  </a>
                  {r.phone && (
                    <p className="text-sm text-cream/75">{r.phone}</p>
                  )}
                </div>
                {r.notes && (
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cream/45">
                      Notes
                    </p>
                    <p className="mt-1 whitespace-pre-line text-sm text-cream/85">
                      {r.notes}
                    </p>
                  </div>
                )}
                <BookingNoteReply
                  source="bar_reservations"
                  id={r.id}
                  email={r.email}
                  name={r.name}
                />
              </div>

              {/* Arrived headcount — on the night, how many of the party
                  actually turned up. Open all evening, locked at end of night
                  (manager's discretion). Hidden for cancelled bookings. */}
              {r.status !== "cancelled" && (
                <div className="mt-4 rounded-xl border border-cream/10 bg-ink/30 p-3">
                  <ArrivedHeadcount
                    reservationId={r.id}
                    partySize={r.party_size}
                    initialCount={r.arrived_count ?? null}
                    initialLockedAt={r.arrived_locked_at ?? null}
                  />
                </div>
              )}

              {/* Secondary action row — Edit + Refund. Shown beneath the
                  contact panel so the primary Confirm/Cancel actions
                  stay top-right. Refund opens Stripe in a new tab
                  (only when there's a real payment intent to refund).
                  Edit toggles the inline form below. */}
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    editingId === r.id ? cancelEdit() : startEdit(r)
                  }
                  className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider transition ${
                    editingId === r.id
                      ? "border-cream/50 bg-cream/15 text-cream"
                      : "border-cream/25 bg-cream/5 text-cream/75 hover:bg-cream/10"
                  }`}
                >
                  {editingId === r.id ? "Close edit" : "✏️ Edit booking"}
                </button>
                {/* No-show deposit — card-save link for this table booking.
                    Online /book/table bookings save a card themselves; this
                    is for office/CRM-created table bookings (type the heads,
                    get a single-use link to send). */}
                {r.kind === "table" && (
                  <DepositControl r={r} onReload={reload} />
                )}
                {/* Add pool time — office pool add-on, only on real table
                    bookings (not pool rows). */}
                {r.kind === "table" && (
                  <button
                    type="button"
                    onClick={() => openPoolForm(r)}
                    className="rounded-full border border-purple-500/45 bg-purple-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-purple-300 transition hover:bg-purple-500/20"
                  >
                    {poolFormId === r.id
                      ? "Close"
                      : r.pool_addon
                      ? "🎱 Add more pool"
                      : "🎱 Add pool time"}
                  </button>
                )}
                {/* Add golf tickets + tokens — paid extras on this booking
                    (one pay link, no slot booked), like Add pool time. */}
                <button
                  type="button"
                  onClick={() => openExtrasForm(r)}
                  className="rounded-full border border-orange-500/45 bg-orange-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-orange-300 transition hover:bg-orange-500/20"
                >
                  {extrasFormId === r.id
                    ? "Close"
                    : (r.golf_qty ?? 0) > 0 || (r.token_packs ?? 0) > 0
                    ? "🏌️ Add more golf / tokens 🪙"
                    : "🏌️ Add golf / tokens 🪙"}
                </button>
                {/* Invitation maker — build a branded party invitation for this
                    booking (birthday, etc.), kept on the booking. */}
                <button
                  type="button"
                  onClick={() => setInvId(invId === r.id ? null : r.id)}
                  className="rounded-full border border-fuchsia-500/45 bg-fuchsia-500/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-fuchsia-300 transition hover:bg-fuchsia-500/20"
                >
                  {invId === r.id
                    ? "Close"
                    : r.poster_url
                    ? "🎟 Edit invitation"
                    : "🎟 Invitation maker"}
                </button>
                {/* Real in-app refund — booking fee and paid extras as
                    separate lines, each editable (full or partial). Falls back
                    to nothing when there's no card payment to refund. */}
                <RefundControls
                  sourceTable="bar_reservations"
                  sourceId={r.id}
                  who={r.name}
                  lines={[
                    ...(r.stripe_payment_intent_id && (r.amount_pence ?? 0) > 0
                      ? [
                          {
                            line: "fee" as const,
                            label: "Booking fee",
                            paidPence: r.amount_pence ?? 0,
                            refundedPence: refundedPence(refunds.get(r.id), "fee"),
                          },
                        ]
                      : []),
                    ...(r.extras_paid_at && (r.extras_total_pence ?? 0) > 0
                      ? [
                          {
                            line: "extras" as const,
                            label: "Extras (golf · tokens)",
                            paidPence: r.extras_total_pence ?? 0,
                            refundedPence: refundedPence(
                              refunds.get(r.id),
                              "extras",
                            ),
                          },
                        ]
                      : []),
                  ]}
                  onRefunded={reload}
                />
                {r.stripe_payment_intent_id && (
                  <a
                    href={STRIPE_PAYMENT_URL(r.stripe_payment_intent_id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full border border-cream/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/55 transition hover:bg-cream/5"
                    title="Open this payment in the Stripe dashboard"
                  >
                    Stripe ↗
                  </a>
                )}
                {/* Explicit PAID / UNPAID chip (founder 4 Nov 2026). Paid =
                    status 'paid' or a paid_at timestamp; the amount shows when
                    known. A free table hold (no amount) shows nothing. */}
                <PayStatusChip
                  paid={r.status === "paid" || !!r.paid_at}
                  amountPence={r.amount_pence}
                />
                {/* Link back to the CRM enquiry this booking came from. */}
                {enquiryLinks[r.id] && (
                  <EnquiryLink enquiryId={enquiryLinks[r.id]} />
                )}
              </div>

              {/* Invitation maker — opens inline under this booking. */}
              {invId === r.id && (
                <InvitationMaker r={r} onReload={reload} />
              )}

              {/* Transient per-row note after adding / emailing. */}
              {poolMsg?.id === r.id && (
                <div className="mt-3 rounded-lg border border-plonkTeal/40 bg-plonkTeal/10 px-3 py-2 text-xs text-plonkTeal">
                  {poolMsg.text}
                </div>
              )}

              {/* LEGACY pool-only add (made before the single-link sweep):
                  the pool had its own pay link on the child row and there's no
                  combined parent link. Shown as its own panel. New adds all
                  roll into the one "Extras on this booking" section below. */}
              {legacyPoolOnly && addon && (
                <div className="mt-4 rounded-2xl border border-plonkTeal/25 bg-plonkTeal/5 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-plonkTeal">
                      🎱 Pool added to this booking
                    </p>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] ${
                        addon.status === "paid"
                          ? "bg-plonkTeal/15 text-plonkTeal"
                          : "bg-amber-400/15 text-amber-300"
                      }`}
                    >
                      {addon.status === "paid" ? "Paid" : "Unpaid"}
                    </span>
                  </div>
                  <p className="mt-2 text-sm text-cream/85">
                    {formatDate(addon.reservation_date)} ·{" "}
                    {formatTime(addon.start_time)} ·{" "}
                    {addon.duration_minutes} min
                    {addon.amount_pence != null
                      ? ` · £${(addon.amount_pence / 100).toFixed(2)}`
                      : ""}
                  </p>
                  {addon.status !== "paid" && addon.pool_pay_url && (
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <a
                        href={addon.pool_pay_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-full border border-plonkPink/40 bg-plonkPink/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkPink transition hover:bg-plonkPink/20"
                      >
                        Open pay link ↗
                      </a>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              addon.pool_pay_url!,
                            );
                            setPoolMsg({ id: r.id, text: "Pay link copied to clipboard." });
                          } catch {
                            setPoolMsg({ id: r.id, text: addon.pool_pay_url! });
                          }
                        }}
                        className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40"
                      >
                        Copy link
                      </button>
                      {looksLikeRealEmail(r.email) && (
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => emailPayLink(r)}
                          className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40 disabled:opacity-50"
                        >
                          Email pay link
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* ONE "Extras on this booking" section — pool + golf + tokens
                  all on a single combined pay link (extras_pay_url). Never two
                  sections, never two links. A booking still split across two
                  old links shows a "Combine into one link" button instead. */}
              {showExtras && (
                <div className="mt-4 rounded-2xl border border-plonkYellow/25 bg-plonkYellow/5 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-plonkYellow">
                      Extras on this booking
                    </p>
                    {!splitLinks && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] ${
                          r.extras_paid_at
                            ? "bg-plonkTeal/15 text-plonkTeal"
                            : "bg-amber-400/15 text-amber-300"
                        }`}
                      >
                        {r.extras_paid_at ? "Paid" : "Unpaid"}
                      </span>
                    )}
                  </div>
                  <ul className="mt-2 space-y-1 text-sm text-cream/85">
                    {addon && (
                      <li className="flex justify-between gap-3">
                        <span>
                          🎱 Pool · {formatDate(addon.reservation_date)}{" "}
                          {formatTime(addon.start_time)} ·{" "}
                          {addon.duration_minutes} min
                        </span>
                        <span className="font-semibold">
                          £{((addon.amount_pence ?? 0) / 100).toFixed(2)}
                        </span>
                      </li>
                    )}
                    {hasGolf && (
                      <li className="flex justify-between gap-3">
                        <span>
                          🏌️ Golf · {r.golf_qty} ticket
                          {r.golf_qty === 1 ? "" : "s"}
                        </span>
                        <span className="font-semibold">
                          £
                          {(
                            ((r.golf_qty ?? 0) * (r.golf_unit_pence ?? 0)) /
                            100
                          ).toFixed(2)}
                        </span>
                      </li>
                    )}
                    {hasTokens && (
                      <li className="flex justify-between gap-3">
                        <span>
                          🪙 Tokens · {r.token_packs} pack
                          {r.token_packs === 1 ? "" : "s"} of 5
                        </span>
                        <span className="font-semibold">
                          £
                          {(
                            ((r.token_packs ?? 0) * (r.token_unit_pence ?? 0)) /
                            100
                          ).toFixed(2)}
                        </span>
                      </li>
                    )}
                  </ul>
                  {splitLinks ? (
                    // Two live links (pool on its own, golf/tokens on another).
                    // Don't show a combined total/pay button — it'd be wrong.
                    // One click rolls everything into a single link.
                    <div className="mt-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3">
                      <p className="text-xs text-amber-200">
                        These extras are on two separate pay links right now.
                        Combine them into one link before you send it.
                      </p>
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => recombineExtras(r)}
                        className="mt-2 rounded-full bg-plonkTeal px-4 py-2 text-xs font-bold uppercase tracking-wider text-ink hover:bg-plonkTeal/90 disabled:opacity-50"
                      >
                        {busyId === r.id ? "Combining…" : "Combine into one pay link"}
                      </button>
                    </div>
                  ) : (
                    <>
                      {r.extras_total_pence != null && (
                        <p className="mt-2 border-t border-cream/10 pt-2 text-sm text-cream/85">
                          Total:{" "}
                          <span className="font-bold">
                            £{(r.extras_total_pence / 100).toFixed(2)}
                          </span>
                          <span className="text-cream/55">
                            {" "}
                            — one link covers it all
                          </span>
                        </p>
                      )}
                      {!r.extras_paid_at && r.extras_pay_url && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <a
                            href={r.extras_pay_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-full border border-plonkPink/40 bg-plonkPink/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkPink transition hover:bg-plonkPink/20"
                          >
                            Open pay link ↗
                          </a>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  r.extras_pay_url!,
                                );
                                setPoolMsg({
                                  id: r.id,
                                  text: "Pay link copied to clipboard.",
                                });
                              } catch {
                                setPoolMsg({ id: r.id, text: r.extras_pay_url! });
                              }
                            }}
                            className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40"
                          >
                            Copy link
                          </button>
                          {looksLikeRealEmail(r.email) && (
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => emailPayLink(r)}
                              className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40 disabled:opacity-50"
                            >
                              Email pay link
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* Add-pool-time form. */}
              {poolFormId === r.id && poolForm && (
                <div className="mt-4 rounded-2xl border border-plonkTeal/25 bg-ink/30 p-4">
                  <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.22em] text-plonkTeal">
                    Add pool time — a pay link goes on this booking (no second
                    booking, no second email unless you tick it)
                  </p>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Date</label>
                      <DatePickerInput
                        value={poolForm.date}
                        onChange={(v) => updatePoolField({ date: v })}
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Start time</label>
                      <TimeField
                        value={poolForm.time}
                        onChange={(v) => updatePoolField({ time: v })}
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Length (min)</label>
                      <input
                        type="number"
                        min={15}
                        step={15}
                        value={poolForm.duration}
                        onChange={(e) => updatePoolField({ duration: e.target.value })}
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Pool fee (£)</label>
                      <input
                        type="number"
                        value={poolForm.amount}
                        readOnly
                        tabIndex={-1}
                        aria-readonly="true"
                        className={editInputCls + " mt-1 cursor-not-allowed opacity-80"}
                      />
                      <Hint>
                        <p className="mt-1 text-[10px] text-cream/45">
                          🔒 Locked to the standard pool rate (£6 / 30 min) by
                          date, time &amp; length. Can&apos;t be mistyped.
                        </p>
                      </Hint>
                    </div>
                  </div>
                  <label className="mt-3 flex items-start gap-3 text-sm text-cream/90">
                    <input
                      type="checkbox"
                      checked={poolForm.email}
                      onChange={(e) => updatePoolField({ email: e.target.checked })}
                      disabled={!looksLikeRealEmail(r.email)}
                      className="mt-0.5 h-4 w-4 accent-plonkPink disabled:opacity-40"
                    />
                    <span className={!looksLikeRealEmail(r.email) ? "opacity-50" : undefined}>
                      <span className="font-semibold">Email the customer the pay link now</span>
                      {looksLikeRealEmail(r.email) ? (
                        <Hint>
                          <span className="mt-0.5 block text-xs text-cream/60">
                            {`Re-sends ${r.name}'s table confirmation with the pool line + Pay button added (${r.email}).`}
                          </span>
                        </Hint>
                      ) : (
                        <span className="mt-0.5 block text-xs text-cream/60">
                          No real email on this booking — give them the link yourself.
                        </span>
                      )}
                    </span>
                  </label>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPoolFormId(null);
                        setPoolForm(null);
                      }}
                      disabled={busyId === r.id}
                      className="rounded-full border border-cream/15 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/75 hover:bg-cream/5 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => submitPoolAddon(r)}
                      disabled={busyId === r.id}
                      className="rounded-full bg-plonkTeal px-4 py-2 text-xs font-bold uppercase tracking-wider text-ink hover:bg-plonkTeal/90 disabled:opacity-50"
                    >
                      {busyId === r.id ? "Adding…" : "Add pool + make pay link"}
                    </button>
                  </div>
                </div>
              )}

              {/* Add golf / tokens form — paid extras, one pay link. */}
              {extrasFormId === r.id && extrasForm && (
                <div className="mt-4 rounded-2xl border border-plonkTeal/25 bg-ink/30 p-4">
                  <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.22em] text-plonkTeal">
                    Add golf tickets + tokens — a pay link goes on this booking
                    (no second booking, no second email unless you tick it)
                  </p>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">🏌️ Golf tickets</label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        placeholder="0"
                        value={extrasForm.golfQty}
                        onChange={(e) =>
                          setExtrasForm((f) => (f ? { ...f, golfQty: e.target.value } : f))
                        }
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">£ per ticket</label>
                      <input
                        type="number"
                        min={0}
                        step="0.50"
                        value={extrasForm.golfPrice}
                        onChange={(e) =>
                          setExtrasForm((f) => (f ? { ...f, golfPrice: e.target.value } : f))
                        }
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">🪙 Token packs (of 5)</label>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        placeholder="0"
                        value={extrasForm.tokenPacks}
                        onChange={(e) =>
                          setExtrasForm((f) => (f ? { ...f, tokenPacks: e.target.value } : f))
                        }
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">£ per pack</label>
                      <input
                        type="number"
                        min={0}
                        step="0.50"
                        value={extrasForm.tokenPrice}
                        onChange={(e) =>
                          setExtrasForm((f) => (f ? { ...f, tokenPrice: e.target.value } : f))
                        }
                        className={editInputCls + " mt-1"}
                      />
                    </div>
                  </div>
                  <Hint>
                    <p className="mt-2 text-[10px] text-cream/45">
                      Prices pre-fill from the till rates (golf £7, tokens £4 per
                      pack of 5) — edit to override. Leave a quantity at 0 to skip
                      it. No slot is booked; these are paid extras on this booking.
                    </p>
                  </Hint>
                  <label className="mt-3 flex items-start gap-3 text-sm text-cream/90">
                    <input
                      type="checkbox"
                      checked={extrasForm.email}
                      onChange={(e) =>
                        setExtrasForm((f) => (f ? { ...f, email: e.target.checked } : f))
                      }
                      disabled={!looksLikeRealEmail(r.email)}
                      className="mt-0.5 h-4 w-4 accent-plonkPink disabled:opacity-40"
                    />
                    <span className={!looksLikeRealEmail(r.email) ? "opacity-50" : undefined}>
                      <span className="font-semibold">Email the customer the pay link now</span>
                      {looksLikeRealEmail(r.email) ? (
                        <span className="mt-0.5 block text-xs text-cream/60">
                          {`Re-sends ${r.name}'s confirmation with the golf / token line + Pay button added (${r.email}).`}
                        </span>
                      ) : (
                        <span className="mt-0.5 block text-xs text-cream/60">
                          No real email on this booking — give them the link yourself.
                        </span>
                      )}
                    </span>
                  </label>
                  <div className="mt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setExtrasFormId(null);
                        setExtrasForm(null);
                      }}
                      disabled={busyId === r.id}
                      className="rounded-full border border-cream/15 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/75 hover:bg-cream/5 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => submitExtras(r)}
                      disabled={busyId === r.id}
                      className="rounded-full bg-plonkTeal px-4 py-2 text-xs font-bold uppercase tracking-wider text-ink hover:bg-plonkTeal/90 disabled:opacity-50"
                    >
                      {busyId === r.id ? "Adding…" : "Add extras + make pay link"}
                    </button>
                  </div>
                </div>
              )}

              {editingId === r.id && editForm && (
                <div
                  ref={editRef}
                  className="mt-4 scroll-mt-24 rounded-2xl border border-plonkPink/30 bg-ink/30 p-4"
                >
                  <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.22em] text-cream/55">
                    Edit booking
                  </p>
                  {r.source === "bar" && (
                    <div className="mb-3 grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Date</label>
                        <DatePickerInput value={editForm.reservation_date} onChange={(v) => setEditForm({ ...editForm, reservation_date: v })} className={editInputCls + " mt-1"} />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Start time</label>
                        <TimeField value={editForm.start_time} onChange={(v) => setEditForm({ ...editForm, start_time: v })} className={editInputCls + " mt-1"} />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Duration (min)</label>
                        <input type="number" min={30} max={300} step={30} value={editForm.duration_minutes} onChange={(e) => setEditForm({ ...editForm, duration_minutes: e.target.value })} className={editInputCls + " mt-1"} />
                      </div>
                      <div>
                        <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Party size</label>
                        <input type="number" min={1} max={80} value={editForm.party_size} onChange={(e) => setEditForm({ ...editForm, party_size: e.target.value })} className={editInputCls + " mt-1"} />
                      </div>
                    </div>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Customer name</label>
                      <input type="text" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className={editInputCls + " mt-1"} />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Email</label>
                      <input type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className={editInputCls + " mt-1"} />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Phone</label>
                      <input type="tel" value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className={editInputCls + " mt-1"} />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">Notes</label>
                      <textarea rows={2} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} className={editInputCls + " mt-1"} />
                    </div>
                  </div>
                  <div className="mt-3 flex justify-end gap-2">
                    <button type="button" onClick={cancelEdit} disabled={busyId === r.id} className="rounded-full border border-cream/15 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/75 hover:bg-cream/5 disabled:opacity-50">
                      Cancel
                    </button>
                    <button type="button" onClick={() => saveEdit(r)} disabled={busyId === r.id} className="rounded-full bg-plonkPink px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-plonkPink/90 disabled:opacity-50">
                      {busyId === r.id ? "Saving…" : "Save changes"}
                    </button>
                  </div>
                </div>
              )}
            </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── Invitation maker (opens inline under a booking card) ─────────────
// The same poster maker the events use, pointed at a booking: build a branded
// party invitation (photos/grid, colour, treatment, the lot), with the venue
// address along the foot. Kept ON the booking (poster_url + poster_recipe) so
// reopening shows the last one; download it below to send or print.
function invWhenLine(dateIso: string, timeHHMM: string): string {
  const parts = ["AT NO DICE"];
  if (dateIso) {
    const d = new Date(`${dateIso}T00:00:00`);
    if (!isNaN(d.getTime())) {
      parts.push(
        d
          .toLocaleDateString("en-GB", {
            weekday: "short",
            day: "numeric",
            month: "short",
          })
          .replace(",", "")
          .toUpperCase(),
      );
    }
  }
  const [hStr, mStr] = (timeHHMM || "").split(":");
  const h = Number(hStr);
  if (Number.isFinite(h)) {
    const m = Number(mStr) || 0;
    const ap = h < 12 ? "AM" : "PM";
    const hh = h % 12 === 0 ? 12 : h % 12;
    parts.push(m ? `${hh}:${String(m).padStart(2, "0")}${ap}` : `${hh}${ap}`);
  }
  return parts.join(" · ");
}

function InvitationMaker({
  r,
  onReload,
}: {
  r: UnifiedReservation;
  onReload: () => Promise<void>;
}) {
  const recipe = (r.poster_recipe || null) as Record<string, unknown> | null;
  const recStr = (k: string): string => {
    const v = recipe?.[k];
    return typeof v === "string" ? v : "";
  };
  const VENUE_ADDRESS = "407 MENTMORE TERRACE\nLONDON FIELDS · E8 3PH · NODICE.BAR";
  const savedFooter = recStr("footer");

  const [title, setTitle] = useState(() => recStr("_title") || r.name || "");
  const [date, setDate] = useState(() => recStr("_date") || r.reservation_date || "");
  const [time, setTime] = useState(
    () => recStr("_time") || (r.start_time ?? "").slice(0, 5),
  );
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  const whenLine = invWhenLine(date, time);

  const custEmail = (r.email || "").trim();
  const hasCustEmail = looksLikeRealEmail(custEmail);

  // Email the saved invitation to the booking's customer. Outward email →
  // confirm the exact recipient first (styled dialog), never auto-send.
  async function sendInvite() {
    if (!hasCustEmail) {
      await alertDialog(
        "This booking has no customer email, so there's nothing to send to. Add an email on the booking first.",
        { title: "No email on this booking" },
      );
      return;
    }
    if (
      !(await confirmDialog(
        `Email this invitation to the customer?\n\nIt will go to: ${custEmail}`,
        { title: "Send invitation?", confirmLabel: "Send", danger: false },
      ))
    )
      return;
    setBusy(true);
    setSaved("");
    try {
      const res = await sendBookingInvitation(r.id);
      setSaved(`Invitation emailed to ${res.sent_to}.`);
    } catch (e) {
      await alertDialog(
        e instanceof Error ? e.message : "Couldn't send the invitation.",
        { title: "Send failed" },
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeInvite() {
    if (
      !(await confirmDialog(
        "Take the invitation off this booking? The artwork stays in the media library — this just clears it from the booking.",
        { title: "Remove invitation?", confirmLabel: "Remove", danger: false },
      ))
    )
      return;
    setBusy(true);
    try {
      await clearBarReservationPoster(r.id);
      setSaved("");
      await onReload();
    } catch {
      /* no-op */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-plonkPink/25 bg-plonkPink/5 p-4">
      <p className="mb-3 text-[10px] font-bold uppercase tracking-[0.22em] text-plonkPink">
        🎟 Invitation maker
      </p>
      <Hint>
        <p className="mb-3 text-[11px] leading-relaxed text-cream/55">
          The same maker the events use. Give it a name, pick a picture (or several
          for a grid) and a colour — the venue address sits along the foot. The
          invitation is kept on this booking, so it&apos;s here when you come back;
          download it below to send or print.
        </p>
      </Hint>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
            Name on the invitation
          </span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={60}
            placeholder="e.g. NAI'S BIRTHDAY"
            className={editInputCls}
          />
          <Hint>
            <span className="mt-1 block text-[9px] leading-relaxed text-cream/35">
              The big headline — usually the birthday person&apos;s name (needn&apos;t
              match the booking name).
            </span>
          </Hint>
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
            Date
          </span>
          <DatePickerInput
            value={date}
            onChange={(iso: string) => setDate(iso)}
            className={editInputCls}
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
            Time (optional)
          </span>
          <input
            value={time}
            onChange={(e) => setTime(e.target.value)}
            maxLength={5}
            placeholder="e.g. 14:00"
            className={editInputCls}
          />
        </label>
      </div>

      {saved && (
        <div className="mt-3">
          <Notice variant="success">{saved}</Notice>
        </div>
      )}

      {date && title.trim() ? (
        <div className="mt-3">
          <EventPosterStudio
            key={r.id}
            name={title.trim()}
            date={date}
            start={time.trim() || null}
            defaultSubcopy={recStr("detail") || whenLine}
            currentPosterUrl={r.poster_url || null}
            defaultRecipe={recipe}
            allowFooter
            defaultFooter={savedFooter || VENUE_ADDRESS}
            saveLabel="Save this invitation"
            saveHint="Kept on this booking — reopen and it's still here. Download it below to send or print."
            onSave={async (res) => {
              setBusy(true);
              try {
                await setBarReservationPoster(r.id, {
                  poster_url: res.poster_url,
                  poster_recipe: {
                    ...((res.poster_recipe as Record<string, unknown>) || {}),
                    _title: title.trim(),
                    _date: date,
                    _time: time.trim(),
                  },
                });
                setSaved("Saved — this invitation is kept on the booking.");
                await onReload();
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
      ) : (
        <p className="mt-3 rounded-lg border border-dashed border-cream/20 px-3 py-4 text-center text-[11px] text-cream/50">
          Enter a name and a date above to start the invitation.
        </p>
      )}

      {r.poster_url && (
        <div className="mt-3 rounded-xl border border-cream/10 bg-ink/30 p-4">
          <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
            Download this invitation
          </p>
          <PosterDownloads
            name={title.trim() || r.name || "Invitation"}
            date={date || r.reservation_date || ""}
            start={time.trim() || null}
            posterUrl={r.poster_url}
            recipe={recipe}
          />
          {/* Email the invitation to the customer on this booking. Outward
              email → confirms the recipient first; disabled with no email. */}
          <button
            type="button"
            disabled={busy || !hasCustEmail}
            onClick={sendInvite}
            title={hasCustEmail ? `Email it to ${custEmail}` : "No customer email on this booking"}
            className="mt-3 w-full rounded-full bg-plonkTeal px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
          >
            {busy ? "Sending…" : hasCustEmail ? "📧 Send to customer" : "📧 No customer email"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={removeInvite}
            className="mt-2 w-full rounded-full border border-cream/15 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-cream/60 transition hover:bg-cream/5 disabled:opacity-40"
          >
            Remove invitation
          </button>
        </div>
      )}
    </div>
  );
}
