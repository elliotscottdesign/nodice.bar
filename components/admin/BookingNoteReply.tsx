"use client";

import { useState } from "react";
import { sendBookingReply, type BookingReplySource } from "@/lib/db/bookingReply";

// A compact "↩ Reply" affordance shown under a customer's booking note, on the
// golf bookings table and the pool (bar_reservations) list. Opens an inline
// composer and emails the customer the typed message via the booking-reply
// edge function. Only renders when the booking has a real email to reply to.
export default function BookingNoteReply({
  source,
  id,
  email,
  name,
}: {
  source: BookingReplySource;
  id: string;
  email: string | null | undefined;
  name?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [err, setErr] = useState("");

  const canReply = !!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  if (!canReply) return null;

  async function send() {
    if (!msg.trim()) {
      setErr("Write a message first.");
      return;
    }
    setBusy(true);
    setErr("");
    setDone("");
    try {
      const { emailed_to } = await sendBookingReply(source, id, msg.trim());
      setDone(`Reply sent to ${emailed_to}.`);
      setMsg("");
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't send the reply.");
    } finally {
      setBusy(false);
    }
  }

  if (done && !open) {
    return <p className="mt-1 text-[11px] text-plonkTeal">✓ {done}</p>;
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setErr("");
        }}
        className="mt-1 rounded-full border border-plonkPink/50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-plonkPink transition hover:bg-plonkPink/10"
      >
        ↩ Reply to customer
      </button>
    );
  }

  return (
    <div className="mt-1.5 max-w-[340px] space-y-1.5">
      <textarea
        value={msg}
        onChange={(e) => setMsg(e.target.value)}
        rows={3}
        autoFocus
        placeholder={`Reply to ${(name || "the customer").split(" ")[0]}…`}
        className="w-full rounded-md border border-cream/20 bg-ink px-2 py-1.5 text-xs text-cream placeholder:text-cream/35"
      />
      {err && <p className="text-[11px] text-plonkPink">{err}</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={send}
          disabled={busy}
          className="rounded-full bg-plonkPink px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-white transition hover:bg-plonkPink/90 disabled:opacity-50"
        >
          {busy ? "Sending…" : "Send email"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setErr("");
          }}
          disabled={busy}
          className="rounded-full border border-cream/15 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-cream/70 transition hover:bg-cream/5 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
      <p className="text-[10px] text-cream/40">
        Emails {email} from info@nodice.bar · their note is quoted underneath.
      </p>
    </div>
  );
}
