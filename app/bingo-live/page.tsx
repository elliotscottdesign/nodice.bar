"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { supabase } from "@/lib/supabase";
import { COLUMNS, PRIZES, isPrizeWon, letterFor } from "@/lib/bingo/live";
import { loadBingoPot, fmtPounds, type BingoPot } from "@/lib/bingo/pot";

// =============================================================
// /bingo-live — public BIG SCREEN for Comedy & Bingo
// =============================================================
// The in-venue TV the room watches. Reads the single shared `bingo_live`
// row (id='live') over the same anon PostgREST transport as before and polls
// every 900ms (matched to the team-hub caller so the projector's dice land in
// step with the caller's digital dice machine).
//
// What it shows, all from that one row:
//   • a synced DICE SPIN — when the caller starts a draw (columns
//     `draw_target` int + `draw_started_at` timestamptz), ONLY the current-
//     number spot spins a glowing pink 3D line-art die for 3s, then reveals the
//     ball. The board, prizes and counts stay on screen the whole time — the
//     draw never covers them (founder, 17 Dec 2026).
//   • the last ball (huge) + the full B-I-N-G-O 1-75 board, called numbers
//     glowing pink on black, uncalled dimmed  (columns `called`, `last_number`)
//   • a "remaining prizes" panel  (column `won` text[])
//   • a between-rounds "NEXT ROUND IN mm:ss" takeover  (column `next_round`)
//
// Columns the caller hasn't added yet simply read as undefined (we
// `select("*")`), so the board degrades gracefully.
//
// HYPE NUMBERS (pot + cards in play) are PRIVATE — shown ONLY in in-venue
// screen mode (?screen=1), never for a random web visitor.
//
// Static export friendly: 100% client-side fetches, no server routes.
// =============================================================

const PINK = "#e878f0";
const GLOW_TEXT = `0 0 10px rgba(232,120,240,.95), 0 0 30px rgba(232,120,240,.55)`;
const GLOW_RING = `0 0 14px rgba(232,120,240,.65), inset 0 0 10px rgba(232,120,240,.35)`;

// Draw timing — mirrors the caller's commit length. A roll lasts 3000ms (was
// 5000 — founder "too long", 17 Dec 2026); the number reveals at DRAW_MS - 700
// (2300ms in) and the spin lands when the committed ball arrives at 3000ms.
const DRAW_MS = 3000;
const REVEAL_AT = DRAW_MS - 700;

const RULES_LINE = "Earn a free ticket for every £7 you spend at the bar";

function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

// The six cube faces of a line-art die (no pips — glowing translucent edges).
const FACES = [
  "translateZ(var(--h))",
  "rotateY(180deg) translateZ(var(--h))",
  "rotateY(90deg) translateZ(var(--h))",
  "rotateY(-90deg) translateZ(var(--h))",
  "rotateX(90deg) translateZ(var(--h))",
  "rotateX(-90deg) translateZ(var(--h))",
];

// One 3D line-art die. `anim` names the keyframes; negative `delay` keeps a
// late-joining projector in phase with the caller's draw. `size` is any CSS
// length so the die can fit the current-number spot it spins inside.
function Die({ anim, delay, size = "clamp(120px, 15vw, 240px)" }: { anim: string; delay: number; size?: string }) {
  return (
    <div
      style={
        {
          "--s": size,
          width: "var(--s)",
          height: "var(--s)",
          position: "relative",
          transformStyle: "preserve-3d",
          animation: anim,
          animationDelay: `${delay}ms`,
        } as CSSProperties
      }
    >
      {FACES.map((t, i) => (
        <div
          key={i}
          style={
            {
              position: "absolute",
              inset: 0,
              "--h": "calc(var(--s) / 2)",
              transform: t,
              borderRadius: 14,
              border: `2px solid ${PINK}`,
              background: "rgba(232,120,240,0.05)",
              boxShadow:
                "0 0 18px rgba(232,120,240,0.55), inset 0 0 14px rgba(232,120,240,0.3)",
              backfaceVisibility: "visible",
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

// Keyframes for the dice roll + reveal (match the caller exactly). Both die
// spins land on multiples of 360deg so the dice rest flat, never mid-tumble.
function DiceKeyframes() {
  return (
    <style>{`
@keyframes ndDieA { 0%{transform:rotateX(0) rotateY(0) rotateZ(0)} 100%{transform:rotateX(1440deg) rotateY(1080deg) rotateZ(360deg)} }
@keyframes ndDieB { 0%{transform:rotateX(0) rotateY(0) rotateZ(0)} 100%{transform:rotateX(-1080deg) rotateY(1440deg) rotateZ(-360deg)} }
@keyframes ndBallPop { 0%{transform:scale(0.2);opacity:0} 100%{transform:scale(1);opacity:1} }
@keyframes ndDrawPulse { 0%,100%{opacity:0.45} 50%{opacity:1} }
`}</style>
  );
}

export default function BingoLivePage() {
  const [called, setCalled] = useState<number[]>([]);
  // `shownN` is the number the big spot shows at rest. It only ever moves
  // FORWARD to a newly-drawn ball: a draw sets it at the reveal, and the poll
  // advances it only when a genuinely new ball lands AND we're not mid-spin.
  // That single rule kills the reveal glitch — the spot never snaps back to the
  // previous number while the committed ball is still a poll-tick behind the
  // animation. `shownRef` mirrors it for the poll's (run-once) closure.
  const [shownN, setShownN] = useState<number | null>(null);
  const shownRef = useRef<number | null>(null);
  const [won, setWon] = useState<string[]>([]);
  const [nextRound, setNextRound] = useState<Date | null>(null);
  const [connected, setConnected] = useState(false);
  const [flash, setFlash] = useState(false);

  // Synced dice-spin state.
  const [rolling, setRolling] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [drawN, setDrawN] = useState<number | null>(null);
  const [rollDelay, setRollDelay] = useState(0); // negative = already mid-draw
  const rollingRef = useRef(false); // mirror of `rolling` for the poll closure
  const seenDraw = useRef<number | null>(null); // epoch of the draw we handled
  const drawTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [screenMode, setScreenMode] = useState(false);
  const [pot, setPot] = useState<BingoPot | null>(null);

  const clearDrawTimers = () => {
    drawTimers.current.forEach(clearTimeout);
    drawTimers.current = [];
  };

  const fireFlash = () => {
    setFlash(true);
    window.setTimeout(() => setFlash(false), 650);
  };

  // Move the big spot to ball `n` (optionally with the pink flash). Keeps the
  // ref in step so the poll can tell "already shown" from "genuinely new".
  const showNumber = (n: number | null, flash: boolean) => {
    setShownN(n);
    shownRef.current = n;
    if (flash) fireFlash();
  };

  // Play (or catch up on) a draw that started at epoch `started` for ball `n`.
  // Only the big spot animates. The reveal lands a beat (~2.3s) after the draw
  // started — a hair behind the caller's own dice — and the spin is over by
  // DRAW_MS (≤3s). `n` is the committed ball (draw_target, written server-side
  // before the spin), so revealing it always lands on real data, never a guess.
  const startDraw = (started: number, n: number | null) => {
    const age = Date.now() - started;
    if (age >= DRAW_MS) {
      // Missed the whole spin — just make sure the committed ball is shown.
      if (n != null && n !== shownRef.current) showNumber(n, false);
      return;
    }
    clearDrawTimers();
    setDrawN(n);
    setRollDelay(-age); // keep the die in phase with the caller
    setRolling(true);
    rollingRef.current = true;
    const doReveal = () => {
      setReveal(true);
      if (n != null) showNumber(n, true); // hand the spot straight to the ball
    };
    if (age < REVEAL_AT) {
      setReveal(false);
      drawTimers.current.push(setTimeout(doReveal, REVEAL_AT - age));
    } else {
      doReveal(); // joined late — jump straight to the reveal
    }
    drawTimers.current.push(
      setTimeout(() => {
        setRolling(false);
        setReveal(false);
        rollingRef.current = false;
      }, DRAW_MS - age),
    );
  };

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
      /* no window */
    }
  }, []);

  // Poll the shared bingo_live row. select("*") so absent optional columns
  // (won / next_round / draw_*) just read as undefined instead of erroring.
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
        // Advance the big spot only OUTSIDE a spin and only to a genuinely new
        // ball. During a spin the draw reveals its own ball; once it ends the
        // committed ball matches what we already revealed, so this no-ops rather
        // than re-snapping the number (the old reveal glitch).
        if (ln != null && !rollingRef.current && ln !== shownRef.current) {
          showNumber(ln, true);
        }

        setWon(Array.isArray(data.won) ? (data.won as string[]) : []);

        const nr = data.next_round ? new Date(data.next_round as string) : null;
        setNextRound(nr && !isNaN(nr.getTime()) ? nr : null);

        // Synced dice roll. Compare draw_started_at by EPOCH (never by string —
        // we're sent "…Z" but Postgres returns "…+00:00").
        const started = data.draw_started_at
          ? new Date(data.draw_started_at as string).getTime()
          : null;
        if (started != null && !isNaN(started) && started !== seenDraw.current) {
          seenDraw.current = started;
          startDraw(started, (data.draw_target as number | null) ?? null);
        }
      } catch {
        /* keep last state on a blip */
      }
    };
    poll();
    const id = setInterval(poll, 900);
    return () => {
      cancelled = true;
      clearInterval(id);
      clearDrawTimers();
    };
  }, []);

  // Poll the till pot/ticket feed — ONLY in screen mode (privacy). Slow (25s).
  useEffect(() => {
    if (!screenMode) return;
    let cancelled = false;
    const poll = async () => {
      const p = await loadBingoPot();
      if (!cancelled) setPot(p); // null hides the live block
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
        <DiceKeyframes />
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
      <DiceKeyframes />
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
                {rolling && !reveal ? "Drawing…" : "Last called"}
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
                  perspective: "900px",
                }}
              >
                {rolling && !reveal ? (
                  // Only this spot spins — a single glowing die tumbling in place.
                  <Die
                    size="min(22vw, 140px)"
                    anim={`ndDieA ${DRAW_MS}ms cubic-bezier(.16,.6,.22,1) both`}
                    delay={rollDelay}
                  />
                ) : (
                  <span
                    key={shownN ?? "none"}
                    style={{
                      animation:
                        rolling && reveal
                          ? "ndBallPop .45s cubic-bezier(.2,1.5,.35,1) both"
                          : undefined,
                    }}
                  >
                    {shownN != null ? shownN : "–"}
                  </span>
                )}
              </div>

              {/* Letter row — always rendered (fixed height) so revealing a ball
                  never reflows the board below it. */}
              <div
                className="mt-3 flex items-center justify-center font-display uppercase tracking-[0.3em]"
                style={{
                  color: PINK,
                  minHeight: "1.2em",
                  fontSize: "clamp(1rem, 2vw, 1.8rem)",
                  textShadow: GLOW_TEXT,
                }}
              >
                {shownN != null ? letterFor(shownN) : ""}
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
