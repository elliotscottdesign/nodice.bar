"use client";

import { useEffect, useRef, useState } from "react";
import {
  setArrivedCount,
  lockArrivedCount,
  reopenArrivedCount,
} from "@/lib/db/barReservations";

// =============================================================
// ArrivedHeadcount — "how many actually turned up" on the night
// =============================================================
// Founder (Dec 2026): for a big group (e.g. a table for 30) you can't tick off
// every name. So the manager keeps a simple running count of how many have
// actually arrived — open and editable THROUGHOUT the evening, then LOCKED at
// the end of the night (manager's discretion on whether the group came with as
// many heads as they booked). Separate from the "group is here" tick.
//
// Self-contained: reads its initial state from props, persists each change via
// the bar_reservations helpers (setArrivedCount / lockArrivedCount /
// reopenArrivedCount), and stays optimistic so the floor feels instant.
// =============================================================

export default function ArrivedHeadcount({
  reservationId,
  partySize,
  initialCount,
  initialLockedAt,
  onChange,
}: {
  reservationId: string;
  partySize: number;
  initialCount: number | null;
  initialLockedAt: string | null;
  // Lets the parent keep its own row in step (optional).
  onChange?: (count: number | null, lockedAt: string | null) => void;
}) {
  const [count, setCount] = useState<number | null>(initialCount);
  const [lockedAt, setLockedAt] = useState<string | null>(initialLockedAt);
  const [draft, setDraft] = useState(initialCount == null ? "" : String(initialCount));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setCount(initialCount);
    setLockedAt(initialLockedAt);
    setDraft(initialCount == null ? "" : String(initialCount));
  }, [reservationId, initialCount, initialLockedAt]);

  const locked = !!lockedAt;

  async function persist(next: number | null) {
    setErr("");
    try {
      await setArrivedCount(reservationId, next);
      onChange?.(next, lockedAt);
    } catch {
      setErr("Couldn't save — try again.");
    }
  }

  function commit(next: number | null) {
    setCount(next);
    setDraft(next == null ? "" : String(next));
    persist(next);
  }

  function step(delta: number) {
    if (locked) return;
    const base = count ?? 0;
    const next = Math.max(0, base + delta);
    commit(next);
  }

  function onDraft(v: string) {
    setDraft(v);
    if (locked) return;
    // Debounce the write while they type; empty = clear back to "not recorded".
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      const trimmed = v.trim();
      if (trimmed === "") {
        setCount(null);
        persist(null);
        return;
      }
      const n = parseInt(trimmed, 10);
      if (!Number.isFinite(n)) return;
      const clamped = Math.max(0, Math.min(1000, n));
      setCount(clamped);
      persist(clamped);
    }, 500);
  }

  async function lock() {
    setBusy(true);
    setErr("");
    try {
      const when = await lockArrivedCount(reservationId);
      setLockedAt(when);
      onChange?.(count, when);
    } catch {
      setErr("Couldn't lock — try again.");
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    setBusy(true);
    setErr("");
    try {
      await reopenArrivedCount(reservationId);
      setLockedAt(null);
      onChange?.(count, null);
    } catch {
      setErr("Couldn't re-open — try again.");
    } finally {
      setBusy(false);
    }
  }

  const shortfall =
    count != null && partySize > 0 ? partySize - count : null;

  return (
    <div>
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-cream/45">
          Arrived
        </p>
        {locked ? (
          <span className="rounded-full border border-plonkTeal/50 bg-plonkTeal/10 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-plonkTeal">
            🔒 Final
          </span>
        ) : (
          <span className="text-[9px] font-bold uppercase tracking-wider text-cream/35">
            Open · editable
          </span>
        )}
      </div>

      {locked ? (
        <div className="mt-1 flex items-center gap-2">
          <span className="font-display text-2xl text-cream">
            {count ?? "—"}
          </span>
          <span className="text-sm text-cream/55">of {partySize} booked</span>
          <button
            type="button"
            onClick={reopen}
            disabled={busy}
            className="ml-auto rounded-full border border-plonkYellow/50 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-plonkYellow transition hover:bg-plonkYellow/10 disabled:opacity-40"
            title="Manager override — re-open to edit the headcount"
          >
            🔓 Re-open
          </button>
        </div>
      ) : (
        <>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              onClick={() => step(-1)}
              className="h-9 w-9 shrink-0 rounded-full border border-cream/20 text-lg text-cream/70 transition hover:border-cream/50 active:bg-cream/10"
              aria-label="One fewer arrived"
            >
              –
            </button>
            <input
              value={draft}
              onChange={(e) => onDraft(e.target.value)}
              inputMode="numeric"
              placeholder="0"
              className="w-16 rounded-lg border border-cream/20 bg-ink px-2 py-1.5 text-center font-display text-2xl text-cream placeholder:text-cream/30 focus:border-plonkTeal focus:outline-none"
            />
            <button
              type="button"
              onClick={() => step(1)}
              className="h-9 w-9 shrink-0 rounded-full border border-cream/20 text-lg text-cream/70 transition hover:border-cream/50 active:bg-cream/10"
              aria-label="One more arrived"
            >
              +
            </button>
            <span className="text-sm text-cream/55">of {partySize} booked</span>
            <button
              type="button"
              onClick={lock}
              disabled={busy}
              className="ml-auto rounded-full border border-cream/25 px-3 py-1.5 text-[9px] font-bold uppercase tracking-wider text-cream/60 transition hover:border-plonkTeal/60 hover:text-plonkTeal disabled:opacity-40"
              title="Lock the final headcount at the end of the night"
            >
              Lock final
            </button>
          </div>
          {shortfall != null && shortfall > 0 && count != null && (
            <p className="mt-1 text-[10px] text-plonkYellow/80">
              {shortfall} short of the {partySize} booked.
            </p>
          )}
        </>
      )}
      {err && <p className="mt-1 text-[10px] text-red-400">{err}</p>}
    </div>
  );
}
