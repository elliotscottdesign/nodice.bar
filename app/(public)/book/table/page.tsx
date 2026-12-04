"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { DJ_PUBLIC } from "@/lib/publicLabels";
import {
  loadBookableProductConfig,
  availableSlotsForDate,
  effectiveOpenWindows,
  isDateBookable,
  bookingCutoffPassed,
  tableSameDayCutoffPassed,
  slotTooSoon,
  TABLE_MIN_LEAD_MIN,
  recurringClosedDaysOfWeek,
  DAY_NAMES,
  type BookableProductConfig,
} from "@/lib/db/bookableProducts";
import {
  loadBlockedDates,
  findBlockedDate,
  slotCutoffMinForBlocker,
  formatMinuteOfDay,
  formatTimeLabel,
  type BlockedDate,
} from "@/lib/db/tableBlocking";
import DatePickerInput from "@/components/admin/DatePickerInput";
import BrandSelect from "@/components/BrandSelect";
import Link from "next/link";
import { createDepositLink } from "@/lib/db/deposits";
import { depositLink, depositPolicyCopy } from "@/lib/deposits";

// =============================================================
// /book/table — bar table reservation (FREE)
// =============================================================
// Mirrors the /book/pool polish:
//   • Live config from /admin/products/table (hours, closed days,
//     min/max party, slot length, header copy)
//   • On-brand calendar picker, slot grid, and "heard from" select
//   • Heard-from + marketing opt-in captured (matches the pool /
//     tournament flows for marketing reporting parity)
//   • No Stripe — table bookings stay free; founder confirms by
//     hand from /admin/bar-reservations
//
// When a match-night referral hits this page with ?date=<iso>, the
// hero booker / world-cup schedule prefills the date.
// =============================================================

const HEARD_FROM_OPTIONS = [
  { value: "Instagram", label: "Instagram" },
  { value: "Friend / word of mouth", label: "Friend / word of mouth" },
  { value: "Walked past", label: "Walked past the venue" },
  { value: "Google search", label: "Google search" },
  { value: "A DJ / event night", label: `A ${DJ_PUBLIC.singular} / event night` },
  { value: "Press / blog", label: "Press / blog" },
  { value: "Other", label: "Other" },
];

// The free /book/table insert goes through an Edge Function so the
// browser doesn't need direct INSERT permission on bar_reservations
// (RLS keeps anon out of the table — only the service_role inside
// the function can write).
const SUPABASE_URL =
  process.env.NEXT_PUBLIC_SUPABASE_URL ??
  "https://rntcujcpsozvuxvmlejv.supabase.co";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const RESERVATION_FN_URL = `${SUPABASE_URL}/functions/v1/create-table-reservation`;

// Party-size dropdown range on THIS page (founder 2026-11-20): customers
// pick 1–12 people in one booking. Over 12 CANNOT book online — they get a
// "larger group, email the office" path instead (founder 2026-11-20). 12
// sits inside the server/DB hard cap (the `table` product's max_party_size
// and the create-table-reservation edge function both still enforce 20).
// Each bench table seats 2, so the office sees the table count as
// ceil(size / 2).
const PARTY_SIZE_MAX = 12;
const SEATS_PER_TABLE = 2;

// Office contact email — SINGLE SOURCE OF TRUTH for this flow. Shown on the
// "larger group" path when a party over 12 can't book online. Founder
// confirmed info@nodice.bar (our domain is nodice.bar, NOT .com). Change it
// here only if the office address ever moves.
const OFFICE_EMAIL = "info@nodice.bar";

// Sentinel dropdown value for "more than 12 people" — selecting it switches
// the form to the email-the-office path instead of booking online.
const LARGE_GROUP_VALUE = "over12";

function todayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayOfWeek(iso: string): number {
  return new Date(`${iso}T00:00:00`).getDay();
}

export default function TableBookingPage() {
  return (
    <Suspense fallback={null}>
      <TableBookingPageInner />
    </Suspense>
  );
}

function TableBookingPageInner() {
  const params = useSearchParams();

  // ----- Form state -----
  const [date, setDate] = useState(params.get("date") || todayIso());
  const [time, setTime] = useState("");
  const seededSize = parseInt(params.get("size") || "2", 10) || 2;
  const [partySize, setPartySize] = useState<number>(
    Math.max(1, Math.min(PARTY_SIZE_MAX, seededSize)),
  );
  // Over-12 groups can't book online (founder 2026-11-20) — they get the
  // email-the-office path. Seeded true if the hero widget handed us a size
  // bigger than we take online.
  const [largeGroup, setLargeGroup] = useState<boolean>(
    seededSize > PARTY_SIZE_MAX,
  );
  const [duration, setDuration] = useState<number>(90); // sensible default until cfg lands
  // "All night" (founder request 2026-09-08): keep the table from the
  // chosen start time until close (or until an event cutoff). The real
  // duration is computed per start time; `duration` still drives the
  // standard pills.
  const [allNight, setAllNight] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [heardFrom, setHeardFrom] = useState("");
  const [marketingOptIn, setMarketingOptIn] = useState(false);

  // ----- Flow state -----
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  // Which end-state the server returned: auto-confirmed, or held pending
  // because the venue was already at capacity for this slot.
  const [bookingStatus, setBookingStatus] = useState<"confirmed" | "pending">(
    "confirmed",
  );

  // ----- Blocked dates (World Cup match nights, food residencies) -----
  // Loaded once on mount for the next ~120 days. Drives both the
  // greyed-out cells in the date picker AND the message panel that
  // appears when the customer lands on a blocked date via ?date=… .
  const [blockedDates, setBlockedDates] = useState<BlockedDate[]>([]);
  useEffect(() => {
    let cancelled = false;
    const today = new Date();
    const fromIso = today.toISOString().slice(0, 10);
    const to = new Date(today);
    to.setDate(to.getDate() + 120);
    const toIso = to.toISOString().slice(0, 10);
    loadBlockedDates(fromIso, toIso)
      .then((rows) => {
        if (!cancelled) setBlockedDates(rows);
      })
      .catch(() => {
        // Fail-open: if the lookup errors, the calendar shows all
        // dates as bookable. Worst case the customer's table booking
        // collides with a match — same as the current behaviour, so
        // we don't make things worse.
        if (!cancelled) setBlockedDates([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // HARD-blocked dates only — these are days where a blocking event
  // is on but the event has no start_time set (e.g. "Fixture TBC"
  // World Cup matches). We can't compute a 2-hour cutoff for those,
  // so the whole day is greyed out in the picker. Dates with a
  // blocking event that DOES have a start_time stay selectable —
  // their slot grid is filtered instead so customers can still book
  // an earlier table.
  const hardBlockedIsoList = useMemo(
    () =>
      blockedDates
        .filter((b) => !b.event_start_time)
        .map((b) => b.iso),
    [blockedDates],
  );

  // The earliest-starting blocking event on the picked date, or null.
  // Drives the slot cutoff + the friendly note above the slot grid.
  const blockingEvent = useMemo(
    () => findBlockedDate(blockedDates, date),
    [blockedDates, date],
  );

  // Minute-of-day after which a dining slot may NOT end. Two hours
  // before the blocking event's start_time. Null = no blocker, or
  // blocker has no start_time (hard-block path).
  const slotCutoffMin = useMemo(
    () => slotCutoffMinForBlocker(blockingEvent),
    [blockingEvent],
  );

  // ----- Live config from /admin/products/table -----
  const [cfg, setCfg] = useState<BookableProductConfig | null>(null);
  const [cfgLoaded, setCfgLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadBookableProductConfig("table")
      .then((c) => {
        if (!cancelled) {
          setCfg(c);
          setCfgLoaded(true);
          // Pick a sensible default duration from the cfg's min.
          if (c) setDuration(c.product.min_duration_minutes);
        }
      })
      .catch(() => {
        if (!cancelled) setCfgLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Allowed durations from cfg (e.g. 60, 90, 120, 150, 180).
  const allowedDurations = useMemo<number[]>(() => {
    if (!cfg) return [90];
    const out: number[] = [];
    for (
      let d = cfg.product.min_duration_minutes;
      d <= cfg.product.max_duration_minutes;
      d += cfg.product.duration_step_minutes
    ) {
      out.push(d);
    }
    return out.length > 0 ? out : [cfg.product.min_duration_minutes];
  }, [cfg]);

  const closedDaysOfWeek = useMemo(
    () => (cfg ? recurringClosedDaysOfWeek(cfg) : []),
    [cfg],
  );

  // All-night helpers. Duration for a given start = the containing
  // open window's close (capped at any event cutoff and the server's
  // 600-minute limit) minus the start.
  const minDuration = cfg?.product.min_duration_minutes ?? 30;
  function allNightDurationFor(startTime: string): number {
    if (!cfg) return duration;
    const [hStr, mStr] = startTime.split(":");
    const startMin = parseInt(hStr, 10) * 60 + parseInt(mStr || "0", 10);
    const w = effectiveOpenWindows(cfg, date).find(
      (win) => startMin >= win.open && startMin < win.close,
    );
    if (!w) return duration;
    const end = slotCutoffMin === null ? w.close : Math.min(w.close, slotCutoffMin);
    return Math.min(600, Math.max(minDuration, end - startMin));
  }
  // The duration actually booked: fixed pill, or start→close for all-night.
  const effDuration = allNight && time ? allNightDurationFor(time) : duration;
  // For slot generation, all-night just needs the shortest booking to fit.
  const slotGenDuration = allNight ? minDuration : duration;

  // Raw slots from the bookable-product config. Filtered below
  // when a blocking event is on this date — only slots that END by
  // (event_start_time − 2h) survive.
  const slots = useMemo(() => {
    if (!cfg) return [];
    const all = availableSlotsForDate(cfg, date, slotGenDuration);
    if (slotCutoffMin === null) return all;
    return all.filter((s) => {
      const [hStr, mStr] = s.split(":");
      const startMin = parseInt(hStr, 10) * 60 + parseInt(mStr || "0", 10);
      return startMin + slotGenDuration <= slotCutoffMin;
    });
  }, [cfg, date, slotGenDuration, slotCutoffMin]);

  // Hides the form (time, duration, party, contact, submit) when
  // there's a blocker AND we can't offer any slots. Either:
  //   • blocker has no start_time (hard block) → can't compute cutoff
  //   • cutoff exists but no slots fit before it (event is too early)
  // The form is allowed to render when there's no blocker, or when
  // there's a soft block with a working cutoff AND slots still fit.
  const blockedFromBooking =
    !!blockingEvent && (slotCutoffMin === null || slots.length === 0);

  // Same-day cutoffs (customer-facing hard stops for TODAY only; future
  // days unaffected). Two rules, whichever hits first closes the day:
  //   • 3pm hard cutoff (founder 14 Nov 2026): once London time ≥ 15:00,
  //     today is no longer bookable online.
  //   • 1-hour-before-open lead (founder 9 Oct 2026).
  // Both are mirrored server-side in create-table-reservation so they
  // can't be bypassed; staff/office add-a-booking never runs through here.
  const cutoffPassed = cfg ? bookingCutoffPassed(cfg, date) : false;
  const hardCutoffPassed = tableSameDayCutoffPassed(date);
  const dayOpen = cfg ? isDateBookable(cfg, date) : false;
  const closed = cfg ? !dayOpen || cutoffPassed || hardCutoffPassed : false;
  const closedOverride = cfg?.overrides.find((o) => o.date === date && o.closed);
  const closedNote = closed
    ? hardCutoffPassed && dayOpen
      ? "Online table bookings for today are closed, pop in and we'll seat you if we can."
      : cutoffPassed && dayOpen
        ? "Online booking for today has closed, we stop one hour before we open. Just walk in and ask at the bar."
        : closedOverride?.note
          ? `Closed: ${closedOverride.note}`
          : `${DAY_NAMES[dayOfWeek(date)]}, closed.`
    : "";

  // Clear a chosen time if it slips inside the 3-hour lead window (e.g.
  // the clock ticks past it, or the date changes to today). Keeps the
  // submit honest without the customer re-checking.
  useEffect(() => {
    if (time && slotTooSoon(date, time)) setTime("");
  }, [time, date]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (largeGroup || partySize > PARTY_SIZE_MAX) {
      setError(
        `Groups over ${PARTY_SIZE_MAX} can't be booked online — email the office at ${OFFICE_EMAIL} and we'll sort it.`,
      );
      return;
    }
    if (!time) {
      setError("Pick a time first.");
      return;
    }
    if (slotTooSoon(date, time)) {
      setError(
        "That time's too soon, online table bookings need at least 3 hours' notice. Pick a later slot, or pop in and ask at the bar.",
      );
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      // POST to create-table-reservation Edge Function. The function
      // validates server-side, runs the kill-switch check, and inserts
      // the row via service_role so RLS on bar_reservations stays
      // locked down to anon.
      const res = await fetch(RESERVATION_FN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({
          reservation_date: date,
          start_time: time,
          duration_minutes: effDuration,
          party_size: partySize,
          // Bench tables needed for the chosen party — 2 seats per table,
          // so the office sees e.g. 6 tables for a 12-person booking. The
          // server still runs the 60-cover/day gate on party_size, holding
          // over-capacity days for office review (pending) as before.
          resource_count: Math.max(1, Math.ceil(partySize / SEATS_PER_TABLE)),
          name: name.trim(),
          email: email.trim(),
          phone: phone.trim() || null,
          notes: notes.trim() || null,
          heard_from: heardFrom || null,
          marketing_opt_in: marketingOptIn,
        }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(
          `Couldn't save the reservation (${res.status}): ${txt || "no detail"}`,
        );
      }
      // status: 'confirmed' (auto-confirmed, email sent now) or 'pending'
      // (venue already at capacity for this slot — staff will review).
      const body = await res.json().catch(() => ({}));
      const status = body?.status === "pending" ? "pending" : "confirmed";
      const reservationId = body?.reservation_id as string | undefined;

      // No-show card hold (founder rule, LOCKED 3 Dec 2026): every CONFIRMED
      // online table booking saves a card at £10/head via Stripe — nothing is
      // charged now. Send the customer to the hosted card-save page, which
      // also doubles as their manage/cancel page. If the hold can't be set up
      // we don't block the booking (it's already saved) — fall back to the
      // normal confirmation screen. Pending (office-review) bookings aren't
      // confirmed yet, so we don't ask for a card here — the office sends a
      // deposit link if/when they confirm.
      if (status === "confirmed" && reservationId) {
        try {
          const hold = await createDepositLink(reservationId);
          window.location.href = depositLink(hold.deposit_token);
          return;
        } catch {
          /* fall through to the normal confirmation screen */
        }
      }

      setBookingStatus(status);
      setSuccess(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Couldn't send the reservation. Try again or email info@nodice.bar",
      );
    } finally {
      setSubmitting(false);
    }
  }

  // ----- Success state -----
  if (success) {
    return (
      <main className="px-6 py-24">
        <div className="mx-auto max-w-xl rounded-2xl border border-plonkTeal/40 bg-plonkTeal/10 p-10 text-center">
          <div className="text-xs font-bold uppercase tracking-[0.3em] text-plonkTeal">
            {bookingStatus === "pending" ? "Request received" : "You're booked"}
          </div>
          <h1 className="mt-3 font-display text-4xl uppercase tracking-wider">
            {bookingStatus === "pending" ? "With our team" : "See you soon"}
          </h1>
          {bookingStatus === "pending" ? (
            <p className="mt-4 text-base text-cream/75">
              Thanks, your request for {time} on {date} has gone through to our
              office. It's a busy day, so to make sure we can look after you
              properly a member of the team will be in touch at{" "}
              <strong>{email}</strong> shortly to confirm. Nothing's held just
              yet, we'll sort the details with you first.
            </p>
          ) : (
            <p className="mt-4 text-base text-cream/75">
              You're confirmed for {time} on {date}. A confirmation email is on
              its way to <strong>{email}</strong>. See you then.
            </p>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="px-6 py-16">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 text-center text-xs font-bold uppercase tracking-[0.3em] text-plonkPink">
          {cfg?.product.customer_eyebrow || "Tables · Hackney"}
        </div>
        <h1 className="text-center font-display text-5xl uppercase tracking-wider sm:text-6xl">
          {cfg?.product.customer_title || "Reserve a Table"}
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-center text-base text-cream/75">
          {cfg?.product.customer_intro ||
            "Pick a time, tell us about your group. We'll save a table."}
        </p>

        {/* Booking rule (founder 14 Nov 2026) — same-day online table booking
            closes at 3pm. After that it's walk-in. */}
        <div className="mx-auto mt-6 max-w-xl rounded-xl border border-plonkPink/25 bg-plonkPink/5 px-5 py-4 text-center text-sm leading-relaxed text-cream/80">
          <span className="font-bold text-plonkPink">Booking rule:</span>{" "}
          Same-day online table bookings close at <strong>3pm</strong>, after
          that, just pop in and we'll seat you if we can.
        </div>

        {cfgLoaded && cfg && !cfg.product.enabled && (
          <div className="mx-auto mt-12 max-w-xl rounded-2xl border border-plonkPink/40 bg-plonkPink/10 p-8 text-center">
            <div className="text-[10px] font-bold uppercase tracking-[0.3em] text-plonkPink">
              Bookings paused
            </div>
            <p className="mt-4 text-base text-cream/85">
              {cfg.product.closed_message ||
                "Table bookings are temporarily paused, DM us on Instagram."}
            </p>
            <a
              href="https://instagram.com/nodice.bar"
              target="_blank"
              rel="noreferrer"
              className="mt-6 inline-block rounded-full bg-plonkPink px-6 py-2.5 text-xs font-bold uppercase tracking-widest text-white hover:bg-plonkPink/90"
            >
              DM us on Instagram
            </a>
          </div>
        )}

        {cfgLoaded && cfg?.product.enabled !== false && (
          <form onSubmit={submit} className="mt-12 space-y-8">
            <FormSection label="Date">
              <DatePickerInput
                value={date}
                onChange={(iso) => {
                  setDate(iso);
                  if (
                    cfg &&
                    time &&
                    !availableSlotsForDate(cfg, iso, slotGenDuration).includes(time)
                  ) {
                    setTime("");
                  }
                }}
                minIso={todayIso()}
                disabledDaysOfWeek={closedDaysOfWeek}
                disabledDates={hardBlockedIsoList}
              />
              {closedNote && !largeGroup && (
                <p className="mt-2 text-xs text-plonkPink">{closedNote}</p>
              )}
            </FormSection>

            {/* Party size (founder 2026-11-20): pick group size up front,
                1–12, in one booking. Rendered ABOVE the date-dependent UI and
                OUTSIDE the closed/blocked gates, so an over-12 group always
                gets the email-the-office path — even when today is closed or
                the date is blocked. Re-adds a picker the founder removed on
                2026-06-25; now wanted back. */}
            <FormSection label="How many people?">
              <BrandSelect
                value={largeGroup ? LARGE_GROUP_VALUE : String(partySize)}
                onChange={(v) => {
                  if (v === LARGE_GROUP_VALUE) {
                    setLargeGroup(true);
                    return;
                  }
                  setLargeGroup(false);
                  setPartySize(parseInt(v, 10) || 1);
                }}
                options={[
                  ...Array.from({ length: PARTY_SIZE_MAX }, (_, i) => {
                    const n = i + 1;
                    return {
                      value: String(n),
                      label: n === 1 ? "1 person" : `${n} people`,
                    };
                  }),
                  {
                    value: LARGE_GROUP_VALUE,
                    label: `More than ${PARTY_SIZE_MAX} people`,
                  },
                ]}
                placeholder="Pick your group size"
              />
              {!largeGroup && (
                <p className="mt-2 text-xs text-cream/55">
                  Up to {PARTY_SIZE_MAX} people online. For a bigger group,
                  pick &ldquo;More than {PARTY_SIZE_MAX} people&rdquo; and
                  we&rsquo;ll arrange it with you.
                </p>
              )}
            </FormSection>

            {/* Over 12 can't book online (founder 2026-11-20): stop the
                booking and hand them straight to the office, contact details
                in view so they don't have to go hunting. Shown regardless of
                date/cutoff — a 15-person group should always be told to email,
                never "today's closed, pop in". */}
            {largeGroup && (
              <div className="rounded-2xl border border-plonkYellow/40 bg-plonkYellow/5 px-6 py-7 text-cream">
                <div className="text-[11px] font-bold uppercase tracking-[0.28em] text-plonkYellow">
                  Larger group
                </div>
                <h3 className="mt-2 font-display text-2xl uppercase tracking-wide sm:text-3xl">
                  Let&rsquo;s sort it together
                </h3>
                <p className="mt-3 max-w-prose text-sm leading-relaxed text-cream/85">
                  Groups of more than {PARTY_SIZE_MAX} are a bit too big to
                  book online, but we&rsquo;d love to have you. Email the office
                  with your date, rough time and numbers and we&rsquo;ll get
                  you sorted, big tables or a private-hire area if you need it.
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <a
                    href={`mailto:${OFFICE_EMAIL}?subject=${encodeURIComponent(
                      "Large group table enquiry",
                    )}`}
                    className="inline-block rounded-full bg-plonkPink px-6 py-3 text-xs font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
                  >
                    Email {OFFICE_EMAIL}
                  </a>
                  <a
                    href="https://instagram.com/nodice.bar"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-block rounded-full border border-cream/25 px-6 py-3 text-xs font-bold uppercase tracking-widest text-cream/85 transition hover:border-cream/50"
                  >
                    DM us on Instagram
                  </a>
                </div>
                <p className="mt-4 text-xs text-cream/55">
                  Booking for {PARTY_SIZE_MAX} or fewer? Just change the number
                  above.
                </p>
              </div>
            )}

            {/* Everything date-dependent (blocks, slots, time, duration,
                contact, submit) is for an actual online booking only — hidden
                entirely for the over-12 email path. */}
            {!largeGroup && (
            <>
            {/* HARD-BLOCK panel — only when a blocking event has NO
                start_time set (e.g. "Fixture TBC" matches). With no
                kickoff time we can't compute a 2-hour cutoff, so the
                whole day is closed and we send the customer to the
                right booking flow with a clear CTA. */}
            {blockingEvent && slotCutoffMin === null && (
              <div className="rounded-2xl border border-plonkPink/40 bg-plonkPink/10 px-6 py-7 text-cream">
                <div className="text-[11px] font-bold uppercase tracking-[0.28em] text-plonkPink">
                  We're booked out for that night
                </div>
                <h3 className="mt-2 font-display text-2xl sm:text-3xl">
                  {blockingEvent.event_name}
                </h3>
                <p className="mt-3 max-w-prose text-sm text-cream/75">
                  {blockingEvent.category === "food_event"
                    ? "We've got a food residency on that night, the kitchen team uses the dining tables for guests. See what's on, or pick a different night."
                    : "We've got something on that night that needs the dining tables. See what's on, or pick a different night."}
                </p>
                <div className="mt-5 flex flex-wrap gap-3">
                  <Link
                    href={blockingEvent.redirect_href}
                    className="inline-block rounded-full bg-plonkPink px-6 py-3 text-xs font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
                  >
                    {blockingEvent.redirect_label} →
                  </Link>
                  <button
                    type="button"
                    onClick={() => setDate(todayIso())}
                    className="inline-block rounded-full border border-cream/25 px-6 py-3 text-xs font-bold uppercase tracking-widest text-cream/85 transition hover:border-cream/50"
                  >
                    Pick a different night
                  </button>
                </div>
              </div>
            )}

            {/* SOFT-BLOCK note — date is still bookable but the slot
                grid is filtered to slots that END by 2h before the
                event. Tell the customer why their later slots are
                missing so the page doesn't feel broken. */}
            {!closed &&
              blockingEvent &&
              slotCutoffMin !== null &&
              slots.length > 0 && (
                <div className="rounded-2xl border border-plonkYellow/40 bg-plonkYellow/5 px-5 py-4 text-cream">
                  <div className="text-[10px] font-bold uppercase tracking-[0.26em] text-plonkYellow">
                    Early dining only on this date
                  </div>
                  <p className="mt-2 text-sm text-cream/85">
                    <span className="font-semibold text-cream">
                      {blockingEvent.event_name}
                    </span>{" "}
                    starts at{" "}
                    {blockingEvent.event_start_time
                      ? formatTimeLabel(blockingEvent.event_start_time)
                      : "the venue"}
                    , dining tables must be cleared by{" "}
                    <span className="font-semibold text-cream">
                      {formatMinuteOfDay(slotCutoffMin)}
                    </span>
                    . Slots below all end by that time.
                  </p>
                  <Link
                    href={blockingEvent.redirect_href}
                    className="mt-3 inline-block text-xs font-bold uppercase tracking-widest text-plonkYellow underline-offset-4 hover:underline"
                  >
                    {blockingEvent.redirect_label} →
                  </Link>
                </div>
              )}

            {/* No slots fit before the cutoff — e.g. the event is
                early enough that even the shortest booking would run
                into it. Encourage a shorter duration or a different
                day. */}
            {!closed &&
              blockingEvent &&
              slotCutoffMin !== null &&
              slots.length === 0 && (
                <div className="rounded-2xl border border-plonkPink/40 bg-plonkPink/10 px-6 py-6 text-cream">
                  <div className="text-[11px] font-bold uppercase tracking-[0.28em] text-plonkPink">
                    No early slots fit
                  </div>
                  <p className="mt-2 text-sm text-cream/85">
                    <span className="font-semibold text-cream">
                      {blockingEvent.event_name}
                    </span>{" "}
                    starts at{" "}
                    {blockingEvent.event_start_time
                      ? formatTimeLabel(blockingEvent.event_start_time)
                      : "the venue"}{" "}
, we need tables back by{" "}
                    <span className="font-semibold text-cream">
                      {formatMinuteOfDay(slotCutoffMin)}
                    </span>
                    . Try a shorter duration, or pick a different night.
                  </p>
                  <div className="mt-4 flex flex-wrap gap-3">
                    <Link
                      href={blockingEvent.redirect_href}
                      className="inline-block rounded-full bg-plonkPink px-5 py-2.5 text-[11px] font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
                    >
                      {blockingEvent.redirect_label} →
                    </Link>
                  </div>
                </div>
              )}

            {!closed && (!blockingEvent || (slotCutoffMin !== null && slots.length > 0)) && (
              <FormSection label="Time">
                {slots.length === 0 ? (
                  <p className="text-sm text-cream/55">
                    No slots fit a {slotGenDuration}-minute booking on{" "}
                    {DAY_NAMES[dayOfWeek(date)]}. Try a shorter duration.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                      {slots.map((s) => {
                        const active = time === s;
                        // 3-hour lead time (founder 14 Nov 2026): a slot
                        // less than 3h from now can't be booked online.
                        // Grey + disable it so the customer sees why the
                        // early times aren't available.
                        const tooSoon = slotTooSoon(date, s);
                        return (
                          <button
                            key={s}
                            type="button"
                            disabled={tooSoon}
                            onClick={() => setTime(s)}
                            title={
                              tooSoon
                                ? "Too soon. We need at least 3 hours' notice"
                                : undefined
                            }
                            className={`rounded-lg border px-2 py-3 text-sm transition ${
                              tooSoon
                                ? "cursor-not-allowed border-cream/10 bg-ink/20 text-cream/30 line-through"
                                : active
                                  ? "border-plonkPink bg-plonkPink text-white"
                                  : "border-cream/15 bg-ink/40 text-cream hover:border-cream/40"
                            }`}
                          >
                            {s}
                          </button>
                        );
                      })}
                    </div>
                    {slots.some((s) => slotTooSoon(date, s)) && (
                      <p className="mt-3 text-xs text-cream/55">
                        Greyed-out times are within {TABLE_MIN_LEAD_MIN / 60} hours
                        from now, we need a little notice to get your table ready.
                        Pick a later time, or pop in and ask at the bar.
                      </p>
                    )}
                  </>
                )}
              </FormSection>
            )}

            {/* Duration picker stays visible on a soft-block date even
                when no slots currently fit, so the customer can try a
                shorter duration and see slots reappear. Only hidden on
                a hard block (no start_time on the event). */}
            {!closed &&
              !(blockingEvent && slotCutoffMin === null) &&
              cfg &&
              allowedDurations.length > 1 && (
              <FormSection label="How long?">
                <div className="grid gap-3 sm:grid-cols-3">
                  {allowedDurations.map((d) => {
                    const active = !allNight && duration === d;
                    // Whether this duration has any slot that fits AND
                    // (when there's a soft block) ends by the cutoff.
                    // Grey-out + disable durations that don't fit so
                    // the customer can see at a glance which shorter
                    // option to switch to.
                    const fits = (() => {
                      const all = availableSlotsForDate(cfg, date, d);
                      if (all.length === 0) return false;
                      if (slotCutoffMin === null) return true;
                      return all.some((s) => {
                        const [hStr, mStr] = s.split(":");
                        const startMin =
                          parseInt(hStr, 10) * 60 + parseInt(mStr || "0", 10);
                        return startMin + d <= slotCutoffMin;
                      });
                    })();
                    const label =
                      d >= 60
                        ? d % 60 === 0
                          ? `${d / 60} hr${d === 60 ? "" : "s"}`
                          : `${(d / 60).toFixed(1)} hrs`
                        : `${d} min`;
                    return (
                      <button
                        key={d}
                        type="button"
                        disabled={!fits}
                        onClick={() => {
                          setAllNight(false);
                          setDuration(d);
                          if (
                            time &&
                            !availableSlotsForDate(cfg, date, d).includes(time)
                          ) {
                            setTime("");
                          }
                        }}
                        className={`rounded-xl border px-4 py-3 text-left transition ${
                          !fits
                            ? "cursor-not-allowed border-cream/10 bg-ink/20 opacity-50"
                            : active
                              ? "border-plonkPink bg-plonkPink/10"
                              : "border-cream/15 bg-ink/40 hover:border-cream/40"
                        }`}
                      >
                        <div className="text-base font-bold text-cream">
                          {label}
                        </div>
                      </button>
                    );
                  })}
                  {/* All night — keep the table from your start time
                      until close (or until an event cutoff). */}
                  {(() => {
                    const fits = slots.length > 0 || allNight;
                    return (
                      <button
                        type="button"
                        disabled={!fits}
                        onClick={() => setAllNight(true)}
                        className={`rounded-xl border px-4 py-3 text-left transition ${
                          !fits
                            ? "cursor-not-allowed border-cream/10 bg-ink/20 opacity-50"
                            : allNight
                              ? "border-plonkPink bg-plonkPink/10"
                              : "border-cream/15 bg-ink/40 hover:border-cream/40"
                        }`}
                      >
                        <div className="text-base font-bold text-cream">
                          🌙 All night
                        </div>
                        <div className="mt-0.5 text-xs uppercase tracking-widest text-cream/55">
                          {allNight && time
                            ? `${time} till close`
                            : "yours till close"}
                        </div>
                      </button>
                    );
                  })()}
                </div>
              </FormSection>
            )}

            {/* Everything below — party, contact, submit — is only
                relevant when the date is actually bookable. Hidden
                entirely on a hard-blocked date (event has no start
                time, so we can't compute a cutoff). Soft-blocked
                dates with a working cutoff keep the form open;
                the slot grid is already filtered above. */}
            {!blockedFromBooking && !closed && (
            <>
            <div className="grid gap-6 sm:grid-cols-2">
              <FormSection label="Name">
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={inputCls}
                />
              </FormSection>
              <FormSection label="Email">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={inputCls}
                />
              </FormSection>
            </div>

            <FormSection label="Phone">
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="We'll text you about any updates"
                className={inputCls}
              />
            </FormSection>

            <FormSection label="Where did you hear about us?">
              <BrandSelect
                value={heardFrom}
                onChange={setHeardFrom}
                options={HEARD_FROM_OPTIONS}
                placeholder="Pick one (optional)"
              />
            </FormSection>

            <FormSection label="Dietary needs / occasion (optional)">
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={3}
                className={inputCls}
              />
            </FormSection>

            <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-cream/10 bg-ink/20 px-4 py-3 text-sm text-cream/85 transition hover:border-cream/25">
              <input
                type="checkbox"
                checked={marketingOptIn}
                onChange={(e) => setMarketingOptIn(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-plonkPink"
              />
              <span>
                Keep me in the loop, send me No Dice news, upcoming events
                and the odd offer. Unsubscribe anytime.
              </span>
            </label>

            {/* No-show card hold — set before they commit. Copy reads the
                live rate, never a hard-coded figure (founder rule). */}
            <div className="rounded-xl border border-plonkTeal/30 bg-plonkTeal/5 px-5 py-4 text-sm leading-relaxed text-cream/85">
              <span className="font-bold text-plonkTeal">Holding your table:</span>{" "}
              {depositPolicyCopy()} You'll save your card on the next step —
              Stripe-secured, we never see the number.
            </div>

            {error && (
              <div className="rounded-lg border border-plonkPink/40 bg-plonkPink/10 px-4 py-3 text-sm text-plonkPink">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !time}
              className="w-full rounded-full bg-plonkPink py-4 text-sm font-bold uppercase tracking-widest text-white shadow-lg shadow-plonkPink/20 transition hover:bg-plonkPink/90 disabled:opacity-50"
            >
              {submitting ? "Sending…" : "Reserve the table"}
            </button>

            <p className="text-center text-xs text-cream/55">
              Nothing charged now — your card is saved to hold the table. Free
              cancellation up to 24 hours before.
            </p>
            </>
            )}
            </>
            )}
          </form>
        )}
      </div>
    </main>
  );
}

const inputCls =
  "w-full rounded-lg border border-cream/15 bg-ink/40 px-4 py-3 text-base text-cream focus:border-plonkPink focus:outline-none";

function FormSection({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="mb-2 block text-[10px] font-bold uppercase tracking-[0.28em] text-plonkPink">
        {label}
      </label>
      {children}
    </div>
  );
}
