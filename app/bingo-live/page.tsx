"use client";

import { useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import { COLUMNS, PRIZES, isPrizeWon } from "@/lib/bingo/live";
import { loadBingoPot, fmtPounds, type BingoPot } from "@/lib/bingo/pot";

// =============================================================
// /bingo-live — public BIG SCREEN for Comedy & Bingo
// =============================================================
// The in-venue TV the room watches. Reads the single shared `bingo_live`
// row (id='live') over the same anon PostgREST transport as before and polls
// every 2s (a call is seconds apart — no realtime subscription needed). The
// caller drives it from the team hub (team.nodice.bar → Ops → Events → Bingo).
//
// What it shows, all from that one row:
//   • the last ball (huge) + the full B-I-N-G-O 1-75 board, called numbers
//     glowing pink on black, uncalled dimmed  (columns `called`, `last_number`)
//   • a "remaining prizes" panel — Across · Down · Diagonal · 4 Corners ·
//     Full House — marking which are already won  (optional column `won` text[])
//   • a between-rounds "NEXT ROUND IN mm:ss" takeover  (optional column
//     `next_round` timestamptz)
//
// Columns that the team-hub caller hasn't added yet simply read as undefined
// (we `select("*")`), so the board degrades gracefully: all prizes show as
// still-to-win and the countdown never appears.
//
// HYPE NUMBERS (pot + cards in play) are PRIVATE — how busy a night is stays
// private (founder's standing rule) — so they are fetched and shown ONLY in
// in-venue screen mode (?screen=1 on the URL), never for a random web visitor.
//
// Static export friendly: 100% client-side fetches, no server routes.
// =============================================================

const PINK = "#e878f0";
const GLOW_TEXT = `0 0 10px rgba(232,120,240,.95), 0 0 30px rgba(232,120,240,.55)`;
const GLOW_RING = `0 0 14px rgba(232,120,240,.65), inset 0 0 10px rgba(232,120,240,.35)`;

// Rules line. £1 paid tickets are being discontinued, so the default shows
// only the earned-ticket half. (Founder to confirm whether to keep the paid
// half: "£1 = 1 ticket · 1 free ticket every £7 you spend".)
const RULES_LINE = "Earn a free ticket for every £7 you spend at the bar";

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function BingoLivePage() {
  const [called, setCalled] = useState<number[]>([]);
  const [last, setLast] = useState<number | null>(null);
  const [won, setWon] = useState<string[]>([]);
  const [nextRound, setNextRound] = useState<Date | null>(null);
  const [connected, setConnected] = useState(false);
  const [flash, setFlash] = useState(false);
  const prevLast = useRef<number | null>(null);

  const [screenMode, setScreenMode] = useState(false);
  const [pot, setPot] = useState<BingoPot | null>(null);

  // 1s heartbeat so the countdown ticks down smoothly.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // In-venue screen mode gate (?screen=1) — read once on mount.
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      setScreenMode(sp.get("screen") === "1");
    } catch {
      /* no window (shouldn't happen in a client component) */
    }
  }, []);

  // Poll the shared bingo_live row every 2s. select("*") so absent optional
  // columns (won / next_round) just read as undefined instead of erroring.
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const { data, error } = await supabase()
          .from("bingo_live")
          .select("*")
          .eq("id", "live")
          .maybeSingle();
        if (cancelled || error || !data) return;
        setConnected(true);
        setCalled((data.called as number[]) ?? []);

        const ln = (data.last_number as number | null) ?? null;
        setLast(ln);
        if (ln != null && ln !== prevLast.current) {
          prevLast.current = ln;
          setFlash(true);
          setTimeout(() => setFlash(false), 650);
        }

        setWon(Array.isArray(data.won) ? (data.won as string[]) : []);

        const nr = data.next_round ? new Date(data.next_round as string) : null;
        setNextRound(nr && !isNaN(nr.getTime()) ? nr : null);
      } catch {
        /* keep last state on a blip */
      }
    };
    poll();
    const id = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  // Poll the till pot/ticket feed — ONLY in screen mode (privacy). Slow (12s):
  // the pot creeps up with each sale, there's nothing to animate frame-by-frame.
  useEffect(() => {
    if (!screenMode) return;
    let cancelled = false;
    const poll = async () => {
      const p = await loadBingoPot();
      // Always apply: null (not a bingo night / feed down) hides the live block.
      if (!cancelled) setPot(p);
    };
    poll();
    const id = setInterval(poll, 25000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [screenMode]);

  const calledSet = new Set(called);
  const countdownMs = nextRound ? nextRound.getTime() - now : 0;
  const betweenRounds = countdownMs > 0;

  // ---- shared bits -------------------------------------------------------

  // Live hype numbers. Shown ONLY in in-venue screen mode AND only when the
  // till feed says it's a bingo night (pot != null) — "how busy a night is
  // stays private" (founder), so a random web visitor never sees these.
  const Hype = () => {
    if (!screenMode || !pot) return null;
    const charity = pot.charity;
    return (
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-center">
          <div className="text-[0.6rem] font-bold uppercase tracking-[0.3em] text-cream/55 sm:text-xs">
            {charity ? "Raised for the cause" : "Tonight's pot"}
          </div>
          <div
            className="font-display leading-none"
            style={{ color: PINK, fontSize: "clamp(2rem, 4.5vw, 4.5rem)", textShadow: GLOW_TEXT }}
          >
            {fmtPounds(charity ? pot.raisedPence : pot.potPence)}
          </div>
          <div className="mt-1 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-cream/45">
            {charity ? "thank you" : pot.capped ? "pot maxed out" : "and growing"}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-4 text-center">
          <div className="text-[0.6rem] font-bold uppercase tracking-[0.3em] text-cream/55 sm:text-xs">
            Cards in play
          </div>
          <div
            className="font-display leading-none"
            style={{ color: PINK, fontSize: "clamp(2rem, 4.5vw, 4.5rem)", textShadow: GLOW_TEXT }}
          >
            {pot.cardsInPlay.toLocaleString("en-GB")}
          </div>
          <div className="mt-1 text-[0.65rem] font-semibold uppercase tracking-[0.2em] text-cream/45">
            in the room
          </div>
        </div>
        <div className="col-span-2 text-center text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-cream/55 sm:text-sm">
          {RULES_LINE}
        </div>
      </div>
    );
  };

  const PrizePanel = () => (
    <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 sm:p-5">
      <div className="text-xs font-bold uppercase tracking-[0.3em] text-cream/55">
        Prizes left to win
      </div>
      <div className="mt-3 space-y-2">
        {PRIZES.map((p) => {
          const isWon = isPrizeWon(won, p.key);
          return (
            <div
              key={p.key}
              className="flex items-center justify-between rounded-xl px-3 py-2"
              style={{
                background: isWon ? "rgba(255,255,255,0.02)" : "rgba(232,120,240,0.08)",
                border: isWon
                  ? "1px solid rgba(255,255,255,0.06)"
                  : `1px solid ${PINK}`,
                boxShadow: isWon ? "none" : GLOW_RING,
              }}
            >
              <span
                className="font-display uppercase tracking-wide"
                style={{
                  fontSize: "clamp(1.1rem, 2vw, 1.9rem)",
                  color: isWon ? "rgba(242,235,217,0.35)" : PINK,
                  textShadow: isWon ? "none" : GLOW_TEXT,
                  textDecoration: isWon ? "line-through" : "none",
                }}
              >
                {p.label}
              </span>
              <span
                className="rounded-full px-3 py-1 text-[0.6rem] font-bold uppercase tracking-[0.2em] sm:text-xs"
                style={{
                  background: isWon ? "transparent" : PINK,
                  color: isWon ? "rgba(242,235,217,0.4)" : "#000",
                  border: isWon ? "1px solid rgba(255,255,255,0.12)" : "none",
                }}
              >
                {isWon ? "Won ✓" : "To win"}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );

  // ---- between-rounds takeover ------------------------------------------

  if (betweenRounds) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-black px-6 py-10 text-cream">
        <div className="mx-auto w-full max-w-5xl text-center">
          <div
            className="font-display uppercase leading-none tracking-wider"
            style={{ color: PINK, fontSize: "clamp(1.8rem, 5vw, 4rem)", textShadow: GLOW_TEXT }}
          >
            No Dice Bingo
          </div>
          <div className="mt-2 text-xs font-bold uppercase tracking-[0.4em] text-cream/55 sm:text-sm">
            Round complete
          </div>

          <div className="mt-8 text-sm font-bold uppercase tracking-[0.4em] text-cream/55 sm:text-lg">
            Next round in
          </div>
          <div
            className="font-display leading-none tabular-nums"
            style={{ color: PINK, fontSize: "clamp(5rem, 22vw, 16rem)", textShadow: GLOW_TEXT }}
          >
            {fmtCountdown(countdownMs)}
          </div>

          <div className="mx-auto mt-10 max-w-md">
            <PrizePanel />
          </div>
          {screenMode && (
            <div className="mx-auto mt-6 max-w-md">
              <Hype />
            </div>
          )}
          <div className="mt-8 text-xs font-semibold uppercase tracking-[0.3em] text-cream/40">
            Grab a drink · new cards print on your receipt · back soon
          </div>
        </div>
      </main>
    );
  }

  // ---- live board --------------------------------------------------------

  return (
    <main className="min-h-screen bg-black px-4 py-6 text-cream sm:px-8 sm:py-8">
      <div className="mx-auto max-w-[1600px]">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <div
              className="font-display uppercase leading-none tracking-wider"
              style={{ color: PINK, fontSize: "clamp(1.6rem, 3.5vw, 3.75rem)", textShadow: GLOW_TEXT }}
            >
              No Dice Bingo
            </div>
            <div className="mt-1 text-[0.65rem] font-bold uppercase tracking-[0.35em] text-cream/55 sm:text-sm">
              Comedy &amp; Bingo · Live
            </div>
          </div>
          <div className="text-right">
            <div className="text-[0.65rem] font-bold uppercase tracking-[0.3em] text-cream/55 sm:text-xs">
              Balls called
            </div>
            <div
              className="font-display leading-none"
              style={{ color: PINK, fontSize: "clamp(2rem, 4vw, 4rem)", textShadow: GLOW_TEXT }}
            >
              {called.length}
              <span className="text-cream/35">/75</span>
            </div>
          </div>
        </div>

        {/* Main grid: ball + board on the left, prizes + hype on the right */}
        <div className="mt-6 grid gap-6 lg:grid-cols-[1.9fr_1fr]">
          {/* Left: last ball + board */}
          <div>
            <div className="flex flex-col items-center justify-center">
              <div className="text-[0.65rem] font-bold uppercase tracking-[0.35em] text-cream/55 sm:text-xs">
                Last called
              </div>
              <div
                className="mt-3 flex items-center justify-center rounded-full font-display leading-none transition-all duration-300"
                style={{
                  width: "min(40vw, 260px)",
                  height: "min(40vw, 260px)",
                  border: `5px solid ${PINK}`,
                  background: flash ? PINK : "#050505",
                  color: flash ? "#000" : PINK,
                  fontSize: "min(18vw, 130px)",
                  textShadow: flash ? "none" : GLOW_TEXT,
                  boxShadow: flash
                    ? `0 0 60px rgba(232,120,240,.9)`
                    : `0 0 26px rgba(232,120,240,.55), inset 0 0 20px rgba(232,120,240,.3)`,
                  transform: flash ? "scale(1.05)" : "scale(1)",
                }}
              >
                {last != null ? last : "–"}
              </div>
              {!connected && (
                <div className="mt-4 text-sm text-cream/40">Waiting for the caller…</div>
              )}
            </div>

            {/* Full board 1-75, grouped by B-I-N-G-O column */}
            <div className="mt-6 space-y-1.5 sm:space-y-2">
              {COLUMNS.map((col) => {
                const nums: number[] = [];
                for (let n = col.lo; n <= col.hi; n++) nums.push(n);
                return (
                  <div key={col.letter} className="flex items-center gap-2 sm:gap-3">
                    <div
                      className="flex w-8 shrink-0 justify-center font-display sm:w-14"
                      style={{ color: PINK, fontSize: "clamp(1.4rem, 2.6vw, 2.75rem)", textShadow: GLOW_TEXT }}
                    >
                      {col.letter}
                    </div>
                    <div
                      className="flex-1 gap-1 sm:gap-1.5"
                      style={{ display: "grid", gridTemplateColumns: "repeat(15, minmax(0, 1fr))" }}
                    >
                      {nums.map((n) => {
                        const on = calledSet.has(n);
                        return (
                          <div
                            key={n}
                            className="flex aspect-square items-center justify-center overflow-hidden rounded-md font-display leading-none tabular-nums transition-all duration-300"
                            style={{
                              fontSize: "clamp(1.1rem, 2.5vw, 3.2rem)",
                              background: "#050505",
                              color: on ? PINK : "rgba(242,235,217,0.18)",
                              border: on
                                ? `1.5px solid ${PINK}`
                                : "1px solid rgba(255,255,255,0.06)",
                              textShadow: on ? GLOW_TEXT : "none",
                              boxShadow: on ? GLOW_RING : "none",
                            }}
                          >
                            {n}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right rail: prizes + (screen-only) hype */}
          <div className="space-y-5">
            <PrizePanel />
            <Hype />
          </div>
        </div>
      </div>
    </main>
  );
}
