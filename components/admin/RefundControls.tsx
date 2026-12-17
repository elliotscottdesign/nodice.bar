"use client";

// RefundControls — a "Refund" button + modal used across the admin bookings
// surfaces (pool/table bookings, special-event & tournament entries). Shows each
// refundable payment line (booking fee, extras, entry) with the amount still
// refundable pre-filled and editable, so staff can refund in full or a part.
// The money movement is done by the refund-booking edge function; this is just
// the office control. Founder, 9 Dec 2026.

import { useState } from "react";
import { alertDialog } from "@/lib/dialog";
import {
  issueRefund,
  type RefundLine,
  type RefundSource,
} from "@/lib/db/refunds";

export type RefundableLine = {
  line: RefundLine;
  label: string; // "Booking fee", "Extras (golf · tokens)", "Entry"
  paidPence: number;
  refundedPence: number;
};

const gbp = (p: number) => `£${(p / 100).toFixed(2)}`;

export default function RefundControls({
  sourceTable,
  sourceId,
  who,
  lines,
  onRefunded,
  buttonClassName,
  buttonLabel = "Refund",
}: {
  sourceTable: RefundSource;
  sourceId: string;
  who: string;
  lines: RefundableLine[];
  onRefunded?: () => void;
  buttonClassName?: string;
  buttonLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const refundable = lines.filter((l) => l.paidPence > 0);
  if (refundable.length === 0) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          buttonClassName ??
          "rounded-full border border-plonkPink/50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkPink transition hover:bg-plonkPink/10"
        }
      >
        {buttonLabel}
      </button>
      {open && (
        <RefundModal
          sourceTable={sourceTable}
          sourceId={sourceId}
          who={who}
          lines={refundable}
          onClose={() => setOpen(false)}
          onRefunded={onRefunded}
        />
      )}
    </>
  );
}

function RefundModal({
  sourceTable,
  sourceId,
  who,
  lines,
  onClose,
  onRefunded,
}: {
  sourceTable: RefundSource;
  sourceId: string;
  who: string;
  lines: RefundableLine[];
  onClose: () => void;
  onRefunded?: () => void;
}) {
  // Editable £ amount per line, pre-filled with what's still refundable.
  const [amounts, setAmounts] = useState<Record<string, string>>(() => {
    const m: Record<string, string> = {};
    for (const l of lines) {
      const left = Math.max(0, l.paidPence - l.refundedPence);
      m[l.line] = (left / 100).toFixed(2);
    }
    return m;
  });
  const [busyLine, setBusyLine] = useState<RefundLine | null>(null);
  const [done, setDone] = useState<Record<string, number>>({});

  async function refund(l: RefundableLine) {
    const left = Math.max(0, l.paidPence - l.refundedPence - (done[l.line] ?? 0));
    const pounds = parseFloat(amounts[l.line] ?? "");
    if (!Number.isFinite(pounds) || pounds <= 0) {
      await alertDialog("Enter a refund amount greater than zero.");
      return;
    }
    const pence = Math.round(pounds * 100);
    if (pence > left) {
      await alertDialog(`That's more than is left on this line (${gbp(left)}).`);
      return;
    }
    setBusyLine(l.line);
    try {
      const res = await issueRefund({
        source_table: sourceTable,
        source_id: sourceId,
        line: l.line,
        amount_pence: pence,
      });
      setDone((d) => ({ ...d, [l.line]: (d[l.line] ?? 0) + res.refunded_pence }));
      onRefunded?.();
    } catch (e) {
      await alertDialog(e instanceof Error ? e.message : "Refund failed.");
    } finally {
      setBusyLine(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-cream/15 bg-ink p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-display text-xl text-cream">Refund</h3>
            <p className="mt-0.5 text-sm text-cream/60">{who}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-cream/50 hover:text-cream"
          >
            ✕
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {lines.map((l) => {
            const refundedSoFar = l.refundedPence + (done[l.line] ?? 0);
            const left = Math.max(0, l.paidPence - refundedSoFar);
            const settled = left <= 0;
            return (
              <div
                key={l.line}
                className="rounded-xl border border-cream/10 bg-ink/40 p-4"
              >
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold text-cream">{l.label}</span>
                  <span className="text-cream/60">
                    Paid {gbp(l.paidPence)}
                    {refundedSoFar > 0 && ` · refunded ${gbp(refundedSoFar)}`}
                  </span>
                </div>
                {settled ? (
                  <p className="mt-3 text-sm font-bold text-plonkYellow">
                    ✓ Fully refunded
                  </p>
                ) : (
                  <div className="mt-3 flex items-center gap-2">
                    <div className="relative flex-1">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-cream/50">
                        £
                      </span>
                      <input
                        inputMode="decimal"
                        value={amounts[l.line] ?? ""}
                        onChange={(e) =>
                          setAmounts((a) => ({ ...a, [l.line]: e.target.value }))
                        }
                        className="w-full rounded-lg border border-cream/15 bg-ink py-2 pl-7 pr-3 text-sm text-cream focus:border-plonkPink focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busyLine !== null}
                      onClick={() => refund(l)}
                      className="shrink-0 rounded-lg bg-plonkPink px-4 py-2 text-sm font-bold text-white transition hover:bg-plonkPink/90 disabled:opacity-50"
                    >
                      {busyLine === l.line ? "Refunding…" : `Refund ${gbp(left)}`}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <p className="mt-5 text-[11px] leading-relaxed text-cream/45">
          Refunds go back to the customer's card via Stripe and can take 5–10
          working days to land. This can't be undone here.
        </p>
      </div>
    </div>
  );
}
