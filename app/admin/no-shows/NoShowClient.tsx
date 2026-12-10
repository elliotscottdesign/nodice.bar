"use client";

// =============================================================
// No-show review queue (/admin/no-shows)
// =============================================================
// Lists every table booking that has a saved card, bucketed:
//   • TO REVIEW — the night has passed, the card is held, and nobody was
//     ticked as arrived → charge the £X no-show fee, or clear it.
//   • CHARGE FAILED — an off-session charge that bounced → retry / chase.
//   • UPCOMING — card saved, night still to come (nothing to do yet).
//   • AWAITING CARD — link sent, customer hasn't saved a card yet.
//   • SETTLED — arrived/cleared, charged, or cancelled.
//
// Arrival is stamped by the team's till (bar_reservations.arrived_at) —
// this screen only READS it. Charging is one tap per booking, confirmed
// first, and whole-booking (founder rule).
// =============================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { confirmDialog, alertDialog } from "@/lib/dialog";
import {
  loadDepositReservations,
  chargeNoShow,
  releaseHold,
  type DepositReservation,
} from "@/lib/db/deposits";
import { fmtPounds, depositLink, DEPOSIT_RATE_PENCE } from "@/lib/deposits";

function londonTodayIso(): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function fmtDate(iso: string): string {
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  } catch {
    return iso;
  }
}
function fmtTime(t: string | null): string {
  return t ? t.slice(0, 5) : "";
}

function dueText(r: DepositReservation): string {
  const rate = r.deposit_rate_pence && r.deposit_rate_pence > 0 ? r.deposit_rate_pence : DEPOSIT_RATE_PENCE;
  const heads = r.deposit_heads ?? r.party_size;
  const pence = r.deposit_pence ?? heads * rate;
  return `${fmtPounds(pence)} · ${heads} head${heads === 1 ? "" : "s"} × ${fmtPounds(rate)}`;
}

type Bucket =
  | "review"
  | "failed"
  | "upcoming"
  | "awaiting"
  | "settled";

function bucketOf(r: DepositReservation, today: string): Bucket {
  const status = r.hold_status;
  if (status === "charge_failed") return "failed";
  if (status === "charged") return "settled";
  if (status === "cancelled" || r.cancelled_at) return "settled";
  if (status === "released" || r.arrived_at) return "settled";
  if (status === "held") {
    // Card saved. Past night + no arrival + not cleared → review.
    if (r.reservation_date < today) return "review";
    return "upcoming";
  }
  // link_sent (or null-ish) → waiting on the customer's card.
  return "awaiting";
}

export default function NoShowClient() {
  const [rows, setRows] = useState<DepositReservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const today = londonTodayIso();

  const reload = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      setRows(await loadDepositReservations());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't load the deposits.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const buckets = useMemo(() => {
    const b: Record<Bucket, DepositReservation[]> = {
      review: [],
      failed: [],
      upcoming: [],
      awaiting: [],
      settled: [],
    };
    for (const r of rows) {
      if (r.kind !== "table") continue;
      b[bucketOf(r, today)].push(r);
    }
    return b;
  }, [rows, today]);

  async function doCharge(r: DepositReservation, retry = false) {
    const rate = r.deposit_rate_pence && r.deposit_rate_pence > 0 ? r.deposit_rate_pence : DEPOSIT_RATE_PENCE;
    const heads = r.deposit_heads ?? r.party_size;
    const pence = r.deposit_pence ?? heads * rate;
    const ok = await confirmDialog(
      `Charge the ${fmtPounds(pence)} no-show fee to ${r.name}'s saved card for ${fmtDate(r.reservation_date)}? This takes the money now.`,
      {
        title: retry ? "Retry no-show charge" : "Charge no-show fee",
        confirmLabel: `Charge ${fmtPounds(pence)}`,
        danger: true,
      },
    );
    if (!ok) return;
    setBusyId(r.id);
    try {
      const out = await chargeNoShow(r.id);
      if (out.ok) {
        await alertDialog(`${fmtPounds(out.charged_pence ?? pence)} charged to ${r.name}.`, {
          title: "Charged",
        });
      } else {
        await alertDialog(
          `The charge didn't go through (${out.status ?? "failed"}). It's flagged as charge-failed so you can chase it.`,
          { title: "Charge failed" },
        );
      }
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Charge failed.", {
        title: "Charge failed",
      });
    } finally {
      setBusyId(null);
      reload();
    }
  }

  async function doClear(r: DepositReservation) {
    const ok = await confirmDialog(
      `Clear ${r.name}'s deposit for ${fmtDate(r.reservation_date)} with no charge? Use this when they turned up (or you're waiving it).`,
      { title: "Clear deposit — no charge", confirmLabel: "Clear it" },
    );
    if (!ok) return;
    setBusyId(r.id);
    try {
      await releaseHold(r.id);
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Couldn't clear it.", {
        title: "Error",
      });
    } finally {
      setBusyId(null);
      reload();
    }
  }

  if (loading) {
    return <p className="text-cream/60">Loading deposits…</p>;
  }
  if (err) {
    return (
      <div className="rounded-xl border border-plonkPink/40 bg-plonkPink/10 p-5 text-sm text-plonkPink">
        {err}
        <button onClick={reload} className="ml-3 underline">
          Retry
        </button>
      </div>
    );
  }

  const nothing =
    buckets.review.length === 0 &&
    buckets.failed.length === 0 &&
    buckets.upcoming.length === 0 &&
    buckets.awaiting.length === 0 &&
    buckets.settled.length === 0;

  if (nothing) {
    return (
      <div className="rounded-2xl border border-cream/10 bg-ink/40 p-8 text-center text-cream/60">
        No table bookings with saved cards yet. As soon as the online booking
        card-save is live (or you send a deposit link from Table reservations),
        they'll show here.
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <Section
        title="To review — charge or clear"
        tone="pink"
        count={buckets.review.length}
        empty="Nothing waiting. After a night passes, any no-shows land here."
      >
        {buckets.review.map((r) => (
          <Row key={r.id} r={r}>
            <button
              disabled={busyId === r.id}
              onClick={() => doCharge(r)}
              className="rounded-full bg-plonkPink px-4 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-plonkPink/90 disabled:opacity-40"
            >
              {busyId === r.id ? "Charging…" : `Charge ${fmtPounds(r.deposit_pence ?? 0)}`}
            </button>
            <button
              disabled={busyId === r.id}
              onClick={() => doClear(r)}
              className="rounded-full border border-cream/20 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/80 transition hover:bg-cream/5 disabled:opacity-40"
            >
              Clear (arrived)
            </button>
          </Row>
        ))}
      </Section>

      {buckets.failed.length > 0 && (
        <Section title="Charge failed — chase" tone="red" count={buckets.failed.length}>
          {buckets.failed.map((r) => (
            <Row key={r.id} r={r}>
              <button
                disabled={busyId === r.id}
                onClick={() => doCharge(r, true)}
                className="rounded-full bg-plonkPink px-4 py-2 text-xs font-bold uppercase tracking-wider text-white transition hover:bg-plonkPink/90 disabled:opacity-40"
              >
                {busyId === r.id ? "Retrying…" : "Retry charge"}
              </button>
              <button
                disabled={busyId === r.id}
                onClick={() => doClear(r)}
                className="rounded-full border border-cream/20 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/80 transition hover:bg-cream/5 disabled:opacity-40"
              >
                Give up / clear
              </button>
            </Row>
          ))}
        </Section>
      )}

      {buckets.upcoming.length > 0 && (
        <Section title="Card saved — night still to come" tone="teal" count={buckets.upcoming.length}>
          {buckets.upcoming.map((r) => (
            <Row key={r.id} r={r} />
          ))}
        </Section>
      )}

      {buckets.awaiting.length > 0 && (
        <Section title="Awaiting card — link sent" tone="amber" count={buckets.awaiting.length}>
          {buckets.awaiting.map((r) => (
            <Row key={r.id} r={r} showLink />
          ))}
        </Section>
      )}

      {buckets.settled.length > 0 && (
        <Section title="Settled" tone="muted" count={buckets.settled.length} collapsible>
          {buckets.settled.map((r) => (
            <Row key={r.id} r={r} />
          ))}
        </Section>
      )}
    </div>
  );
}

const TONE: Record<string, string> = {
  pink: "text-plonkPink",
  red: "text-red-300",
  teal: "text-plonkTeal",
  amber: "text-amber-300",
  muted: "text-cream/55",
};

function Section({
  title,
  tone,
  count,
  empty,
  collapsible,
  children,
}: {
  title: string;
  tone: string;
  count: number;
  empty?: string;
  collapsible?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(!collapsible);
  return (
    <section>
      <button
        type="button"
        onClick={() => collapsible && setOpen((o) => !o)}
        className={`flex items-center gap-2 ${collapsible ? "cursor-pointer" : "cursor-default"}`}
      >
        <h2 className={`font-display text-xl ${TONE[tone] ?? ""}`}>{title}</h2>
        <span className="rounded-full bg-cream/10 px-2 py-0.5 text-xs font-bold text-cream/70">
          {count}
        </span>
        {collapsible && <span className="text-cream/40">{open ? "▾" : "▸"}</span>}
      </button>
      {open && (
        <div className="mt-4 space-y-3">
          {count === 0 && empty ? (
            <p className="rounded-xl border border-cream/10 bg-ink/40 p-5 text-sm text-cream/55">
              {empty}
            </p>
          ) : (
            children
          )}
        </div>
      )}
    </section>
  );
}

function Row({
  r,
  children,
  showLink,
}: {
  r: DepositReservation;
  children?: React.ReactNode;
  showLink?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-cream/10 bg-ink/40 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl">
            {fmtDate(r.reservation_date)}
            {r.start_time ? ` · ${fmtTime(r.start_time)}` : ""}
          </h3>
          <p className="mt-1 text-sm text-cream/80">{r.name}</p>
          {r.email && (
            <a href={`mailto:${r.email}`} className="text-sm text-plonkPink hover:underline">
              {r.email}
            </a>
          )}
          {r.phone && <p className="text-sm text-cream/60">{r.phone}</p>}
        </div>
        <div className="text-right">
          <p className="font-display text-2xl text-plonkYellow">
            {fmtPounds(r.deposit_pence ?? 0)}
          </p>
          <p className="text-[11px] text-cream/55">{dueText(r)}</p>
          {r.arrived_at && (
            <p className="mt-1 text-[11px] font-bold uppercase tracking-wider text-plonkTeal">
              Arrived ✓
            </p>
          )}
          {r.charged_at && (
            <p className="mt-1 text-[11px] font-bold uppercase tracking-wider text-plonkPink">
              Charged ✓
            </p>
          )}
        </div>
      </div>
      {(children || showLink) && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-cream/10 pt-4">
          {children}
          {showLink && r.deposit_token && (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(depositLink(r.deposit_token!)).catch(() => {});
              }}
              className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40"
            >
              Copy card-save link
            </button>
          )}
        </div>
      )}
    </div>
  );
}
