"use client";

// =============================================================
// /deposit?t=<token> — hosted card-save + manage/cancel page
// =============================================================
// One page, three jobs, picked by the booking's hold_status:
//   • link_sent → save-a-card form (Stripe Payment Element, SetupIntent).
//   • held      → "card saved" + booking summary + Cancel (24h rule).
//   • charged / cancelled → a plain status card.
//
// Nothing is charged here — we only SAVE the card. The £X no-show fee is
// only taken later, by the team, if the party doesn't turn up. Copy reads
// the live per-booking rate — never a hard-coded "£10".
// =============================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import type { StripeElementsOptions } from "@stripe/stripe-js";
import { getStripe } from "@/lib/stripe";
import {
  prepareDeposit,
  confirmDeposit,
  cancelDeposit,
  type DepositSummary,
} from "@/lib/db/deposits";
import {
  fmtPounds,
  depositPolicyCopy,
  DEPOSIT_CANCEL_WINDOW_HOURS,
} from "@/lib/deposits";

function fmtDate(iso: string): string {
  try {
    return new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });
  } catch {
    return iso;
  }
}
function fmtTime(t: string | null): string {
  if (!t) return "";
  return t.slice(0, 5);
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="px-6 py-16 sm:py-24">
      <div className="mx-auto max-w-lg">{children}</div>
    </main>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-center text-[11px] font-bold uppercase tracking-[0.3em] text-plonkPink">
      {children}
    </div>
  );
}

export default function DepositClient() {
  const params = useSearchParams();
  const token = params.get("t") || "";

  const [summary, setSummary] = useState<DepositSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!token) {
      setNotFound(true);
      return;
    }
    try {
      const s = await prepareDeposit(token);
      setSummary(s);
    } catch (e) {
      if (e instanceof Error && e.message === "not_found") setNotFound(true);
      else setLoadError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  if (notFound) {
    return (
      <Shell>
        <div className="rounded-2xl border border-cream/15 bg-ink/40 p-8 text-center">
          <Eyebrow>Booking link</Eyebrow>
          <h1 className="mt-3 font-display text-4xl uppercase tracking-wider">
            Link not found
          </h1>
          <p className="mt-4 text-base text-cream/70">
            This card-save link doesn't match a booking. It may have been used
            already, or the link is incomplete. Email{" "}
            <a className="underline" href="mailto:info@nodice.bar">
              info@nodice.bar
            </a>{" "}
            and we'll sort it.
          </p>
        </div>
      </Shell>
    );
  }

  if (loadError) {
    return (
      <Shell>
        <div className="rounded-2xl border border-plonkPink/40 bg-plonkPink/10 p-8 text-center">
          <h1 className="font-display text-3xl uppercase tracking-wider">
            Hmm, that didn't load
          </h1>
          <p className="mt-4 text-base text-cream/75">{loadError}</p>
          <button
            onClick={() => {
              setLoadError(null);
              load();
            }}
            className="mt-6 rounded-full bg-plonkPink px-6 py-2.5 text-xs font-bold uppercase tracking-widest text-white hover:bg-plonkPink/90"
          >
            Try again
          </button>
        </div>
      </Shell>
    );
  }

  if (!summary) {
    return <Shell><p className="text-center text-cream/60">Loading your booking…</p></Shell>;
  }

  // Terminal / saved states.
  if (summary.charged) {
    return (
      <Shell>
        <StatusCard
          eyebrow="No-show fee"
          title="Fee charged"
          body={`A ${fmtPounds(summary.deposit_pence)} no-show fee was charged for this booking, as your card was saved against it and the table wasn't taken up. Questions? Email info@nodice.bar.`}
          tone="pink"
          summary={summary}
        />
      </Shell>
    );
  }
  if (summary.cancelled || summary.hold_status === "cancelled") {
    return (
      <Shell>
        <StatusCard
          eyebrow="Booking"
          title="Cancelled"
          body="This booking is cancelled and nothing will be charged. Fancy coming another time? Book again any time at nodice.bar."
          tone="teal"
          summary={summary}
        />
      </Shell>
    );
  }
  if (summary.hold_status === "held" || summary.card_saved) {
    return (
      <Shell>
        <SavedState summary={summary} onChanged={load} token={token} />
      </Shell>
    );
  }

  // link_sent → save-a-card form.
  if (!summary.client_secret) {
    return (
      <Shell>
        <div className="rounded-2xl border border-plonkPink/40 bg-plonkPink/10 p-8 text-center">
          <h1 className="font-display text-3xl uppercase tracking-wider">
            Not quite ready
          </h1>
          <p className="mt-4 text-base text-cream/75">
            We couldn't start the card-save. Give it a moment and refresh, or
            email info@nodice.bar.
          </p>
        </div>
      </Shell>
    );
  }

  const options: StripeElementsOptions = {
    clientSecret: summary.client_secret,
    appearance: {
      theme: "night",
      variables: {
        colorPrimary: "#ff2e88",
        fontFamily: "Inter, system-ui, sans-serif",
        borderRadius: "10px",
      },
    },
  };

  return (
    <Shell>
      <Eyebrow>Hold your table</Eyebrow>
      <h1 className="mt-3 text-center font-display text-4xl uppercase tracking-wider sm:text-5xl">
        Save your card
      </h1>
      <BookingSummary summary={summary} className="mt-6" />
      <div className="mt-5 rounded-xl border border-plonkTeal/30 bg-plonkTeal/5 px-5 py-4 text-sm leading-relaxed text-cream/85">
        {depositPolicyCopy(summary.deposit_rate_pence)}
      </div>
      <Elements stripe={getStripe()} options={options}>
        <SaveCardForm token={token} summary={summary} onSaved={load} />
      </Elements>
    </Shell>
  );
}

function BookingSummary({
  summary,
  className = "",
}: {
  summary: DepositSummary;
  className?: string;
}) {
  const rate = summary.deposit_rate_pence;
  return (
    <div className={`rounded-2xl border border-cream/15 bg-ink/40 p-5 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-xs font-bold uppercase tracking-widest text-cream/55">
          Table for {summary.heads}
        </span>
        <span className="font-display text-2xl tracking-wide text-plonkYellow">
          {fmtPounds(summary.deposit_pence)}
        </span>
      </div>
      <div className="mt-2 text-base text-cream">
        {fmtDate(summary.reservation_date)}
        {summary.start_time ? ` · ${fmtTime(summary.start_time)}` : ""}
      </div>
      <div className="mt-1 text-sm text-cream/55">
        {summary.name ? `${summary.name} · ` : ""}
        {fmtPounds(rate)} per head · nothing charged now
      </div>
    </div>
  );
}

function SaveCardForm({
  token,
  summary,
  onSaved,
}: {
  token: string;
  summary: DepositSummary;
  onSaved: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const confirmedRef = useRef(false);

  // If Stripe redirected back here after 3DS, the SetupIntent may already
  // be succeeded — confirm it server-side on mount.
  useEffect(() => {
    if (confirmedRef.current) return;
    const redirectStatus = new URLSearchParams(window.location.search).get(
      "redirect_status",
    );
    if (redirectStatus === "succeeded") {
      confirmedRef.current = true;
      confirmDeposit(token).then((r) => {
        if (r.ok) onSaved();
      }).catch(() => {});
    }
  }, [token, onSaved]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!stripe || !elements) return;
    setSubmitting(true);
    setErr(null);

    const returnUrl = `${window.location.origin}/deposit?t=${encodeURIComponent(token)}`;
    const { error, setupIntent } = await stripe.confirmSetup({
      elements,
      confirmParams: { return_url: returnUrl },
      redirect: "if_required",
    });

    if (error) {
      setErr(error.message ?? "We couldn't save that card. Try another.");
      setSubmitting(false);
      return;
    }

    // No redirect needed (most cards): stamp held server-side, then refresh.
    if (setupIntent && setupIntent.status === "succeeded") {
      try {
        await confirmDeposit(token);
      } catch {
        /* the prepare on reload will reconcile */
      }
      onSaved();
      return;
    }
    // Otherwise Stripe is redirecting to return_url; leave the spinner on.
  }

  return (
    <form onSubmit={handleSubmit} className="mt-6 space-y-5">
      <PaymentElement options={{ layout: "tabs", wallets: { applePay: "auto", googlePay: "auto" } }} />
      {err && (
        <p className="rounded-lg border border-plonkPink/40 bg-plonkPink/10 px-4 py-3 text-sm text-plonkPink">
          {err}
        </p>
      )}
      <button
        type="submit"
        disabled={!stripe || submitting}
        className="w-full rounded-full bg-plonkPink py-4 text-sm font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {submitting ? "Saving your card…" : `Save my card — ${fmtPounds(summary.deposit_pence)} hold`}
      </button>
      <p className="text-center text-xs leading-relaxed text-cream/50">
        Secured by Stripe. We never see your card number. Nothing is charged
        today — only if you don't show up.
      </p>
    </form>
  );
}

function SavedState({
  summary,
  onChanged,
  token,
}: {
  summary: DepositSummary;
  onChanged: () => void;
  token: string;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function doCancel() {
    setCancelling(true);
    setErr(null);
    try {
      await cancelDeposit(token);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't cancel — try again.");
      setCancelling(false);
    }
  }

  return (
    <div>
      <Eyebrow>You're all set</Eyebrow>
      <h1 className="mt-3 text-center font-display text-4xl uppercase tracking-wider sm:text-5xl">
        Card saved
      </h1>
      <p className="mx-auto mt-4 max-w-md text-center text-base text-cream/75">
        Your table's held. Nothing has been charged — the{" "}
        {fmtPounds(summary.deposit_pence)} no-show fee is only taken if the
        table isn't used.
      </p>
      <BookingSummary summary={summary} className="mt-6" />

      <div className="mt-6 rounded-xl border border-cream/10 bg-ink/40 p-5">
        <h2 className="text-xs font-bold uppercase tracking-widest text-cream/55">
          Need to cancel?
        </h2>
        {summary.cancellable ? (
          <>
            <p className="mt-2 text-sm leading-relaxed text-cream/70">
              Free cancellation up to {DEPOSIT_CANCEL_WINDOW_HOURS} hours before
              your booking. Cancel now and nothing will ever be charged.
            </p>
            {err && (
              <p className="mt-3 rounded-lg border border-plonkPink/40 bg-plonkPink/10 px-4 py-3 text-sm text-plonkPink">
                {err}
              </p>
            )}
            {!confirmOpen ? (
              <button
                onClick={() => setConfirmOpen(true)}
                className="mt-4 rounded-full border border-cream/25 px-5 py-2.5 text-xs font-bold uppercase tracking-widest text-cream/85 hover:bg-cream/5"
              >
                Cancel my booking
              </button>
            ) : (
              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  onClick={doCancel}
                  disabled={cancelling}
                  className="rounded-full bg-plonkPink px-5 py-2.5 text-xs font-bold uppercase tracking-widest text-white hover:bg-plonkPink/90 disabled:opacity-40"
                >
                  {cancelling ? "Cancelling…" : "Yes, cancel it"}
                </button>
                <button
                  onClick={() => setConfirmOpen(false)}
                  disabled={cancelling}
                  className="rounded-full border border-cream/25 px-5 py-2.5 text-xs font-bold uppercase tracking-widest text-cream/85 hover:bg-cream/5"
                >
                  Keep it
                </button>
              </div>
            )}
          </>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-cream/70">
            Free online cancellation has closed (it's within{" "}
            {DEPOSIT_CANCEL_WINDOW_HOURS} hours of your booking). If your plans
            changed, give us a call or pop in and we'll help — email{" "}
            <a className="underline" href="mailto:info@nodice.bar">
              info@nodice.bar
            </a>
            .
          </p>
        )}
      </div>
    </div>
  );
}

function StatusCard({
  eyebrow,
  title,
  body,
  tone,
  summary,
}: {
  eyebrow: string;
  title: string;
  body: string;
  tone: "pink" | "teal";
  summary: DepositSummary;
}) {
  const border = tone === "pink" ? "border-plonkPink/40 bg-plonkPink/10" : "border-plonkTeal/40 bg-plonkTeal/10";
  return (
    <div className={`rounded-2xl border ${border} p-8 text-center`}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h1 className="mt-3 font-display text-4xl uppercase tracking-wider">{title}</h1>
      <p className="mt-4 text-base text-cream/75">{body}</p>
      <div className="mt-6 text-sm text-cream/55">
        {fmtDate(summary.reservation_date)}
        {summary.start_time ? ` · ${fmtTime(summary.start_time)}` : ""} · table for{" "}
        {summary.heads}
      </div>
    </div>
  );
}
