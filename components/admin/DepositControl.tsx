"use client";

// =============================================================
// DepositControl — per-booking "Send deposit link for N heads"
// =============================================================
// The CRM/office control for the no-show card hold. The team types a
// head count (defaults to the booking's party size), hits Create, and
// gets a single-use card-save link to send the customer. When the
// customer saves their card the hold flips to 'held' (shown here on the
// next reload). Big-group manual deposits live here (30 people = £300).
//
// Self-contained: own open/close + busy state, so BarReservationsClient
// only has to drop <DepositControl r={r} onReload={reload} /> in.
// Nothing is charged here — only a card is saved for later.
// =============================================================

import { useEffect, useState } from "react";
import { createDepositLink } from "@/lib/db/deposits";
import { fmtPounds, depositLink, DEPOSIT_RATE_PENCE } from "@/lib/deposits";
import type { DbBarReservation } from "@/lib/db/barReservations";

type Props = {
  r: Pick<
    DbBarReservation,
    | "id"
    | "party_size"
    | "deposit_heads"
    | "deposit_rate_pence"
    | "deposit_pence"
    | "hold_status"
    | "deposit_token"
    | "card_saved_at"
  >;
  onReload: () => void;
};

const STATUS_LABEL: Record<string, { text: string; cls: string }> = {
  link_sent: { text: "Link sent — card not saved yet", cls: "bg-amber-400/15 text-amber-300" },
  held: { text: "Card saved ✓", cls: "bg-plonkTeal/15 text-plonkTeal" },
  released: { text: "Released — cleared", cls: "bg-cream/10 text-cream/55" },
  charged: { text: "No-show fee charged", cls: "bg-plonkPink/15 text-plonkPink" },
  charge_failed: { text: "Charge failed — chase", cls: "bg-red-500/15 text-red-300" },
  cancelled: { text: "Cancelled — released", cls: "bg-cream/10 text-cream/55" },
};

export default function DepositControl({ r, onReload }: Props) {
  const [open, setOpen] = useState(false);
  // Headcount pre-fills from the booking (existing deposit_heads, else the
  // party size) and stays synced to it UNTIL the office hand-edits — then the
  // manual value sticks even if the party size later changes. Mirrors the
  // golf/token extras boxes (founder 7 Dec 2026) so every box behaves the same.
  const autoHeads = r.deposit_heads ?? r.party_size ?? 2;
  const [headsTouched, setHeadsTouched] = useState(false);
  const [heads, setHeads] = useState<string>(String(autoHeads));
  useEffect(() => {
    if (!headsTouched) setHeads(String(autoHeads));
  }, [autoHeads, headsTouched]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(
    r.deposit_token ? depositLink(r.deposit_token) : null,
  );
  const [copied, setCopied] = useState(false);

  const rate = r.deposit_rate_pence && r.deposit_rate_pence > 0
    ? r.deposit_rate_pence
    : DEPOSIT_RATE_PENCE;
  const headsNum = Math.max(1, Math.min(200, parseInt(heads || "0", 10) || 0));
  const previewPence = headsNum * rate;

  const status = r.hold_status || null;
  const saved = status === "held" || !!r.card_saved_at;

  async function create() {
    setBusy(true);
    setErr(null);
    setCopied(false);
    try {
      const out = await createDepositLink(r.id, headsNum);
      setLink(out.link);
      try {
        await navigator.clipboard.writeText(out.link);
        setCopied(true);
      } catch {
        /* clipboard blocked — the link is shown below to copy by hand */
      }
      onReload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't create the link.");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider transition ${
          saved
            ? "border-plonkTeal/40 bg-plonkTeal/10 text-plonkTeal hover:bg-plonkTeal/20"
            : "border-plonkYellow/40 bg-plonkYellow/10 text-plonkYellow hover:bg-plonkYellow/20"
        }`}
      >
        {open ? "Close" : saved ? "💳 Card saved" : "💳 Deposit link"}
      </button>

      {open && (
        <div className="mt-4 w-full rounded-2xl border border-plonkYellow/25 bg-ink/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-plonkYellow">
              No-show deposit
            </p>
            {status && STATUS_LABEL[status] && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.18em] ${STATUS_LABEL[status].cls}`}
              >
                {STATUS_LABEL[status].text}
              </span>
            )}
          </div>

          <p className="mt-2 text-xs leading-relaxed text-cream/60">
            Type the head count → create a card-save link to send the customer.
            Nothing is charged — their card is only saved. {fmtPounds(rate)} per
            head.
          </p>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div>
              <label className="text-[10px] font-bold uppercase tracking-widest text-cream/55">
                Heads
              </label>
              <input
                type="number"
                min={1}
                max={200}
                inputMode="numeric"
                value={heads}
                onChange={(e) => {
                  setHeadsTouched(true);
                  setHeads(e.target.value);
                }}
                className="mt-1 w-24 rounded-lg border border-cream/15 bg-ink/40 px-3 py-2 text-base text-cream outline-none focus:border-plonkYellow"
              />
            </div>
            <div className="pb-1">
              <span className="text-[10px] font-bold uppercase tracking-widest text-cream/55">
                Deposit
              </span>
              <p className="font-display text-2xl leading-none text-plonkYellow">
                {fmtPounds(previewPence)}
              </p>
            </div>
            <button
              type="button"
              onClick={create}
              disabled={busy || headsNum < 1}
              className="rounded-full bg-plonkYellow px-4 py-2 text-xs font-bold uppercase tracking-wider text-ink transition hover:bg-plonkYellow/90 disabled:opacity-40"
            >
              {busy
                ? "Creating…"
                : link
                ? "Re-create link"
                : "Create & copy link"}
            </button>
          </div>

          {err && (
            <p className="mt-3 rounded-lg border border-plonkPink/40 bg-plonkPink/10 px-3 py-2 text-xs text-plonkPink">
              {err}
            </p>
          )}

          {link && (
            <div className="mt-3 rounded-lg border border-cream/10 bg-ink/40 p-3">
              <p className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
                Card-save link {copied ? "· copied ✓" : ""}
              </p>
              <p className="mt-1 break-all text-xs text-cream/80">{link}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copy}
                  className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40"
                >
                  Copy link
                </button>
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full border border-cream/15 bg-ink/30 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/85 transition hover:border-cream/40"
                >
                  Open ↗
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
