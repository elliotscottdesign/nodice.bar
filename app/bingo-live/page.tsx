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
//   • a synced DICE ROLL — when the caller starts a draw (columns
//     `draw_target` int + `draw_started_at` timestamptz), a full-screen
//     overlay rolls two glowing pink 3D line-art dice for 5s, then reveals the
//     ball. A 1:1 replica of the caller's digital dice machine so the projector
//     and the caller screen look identical.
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

// Draw timing — must match the caller exactly: a roll lasts 5000ms; reveal
// (letter + number) flips at DRAW_MS - 700 (4300ms in); overlay clears at 5000ms.
const DRAW_MS = 5000;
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
// late-joining projector in phase with the caller's draw.
function Die({ anim, delay }: { anim: string; delay: number }) {
  return (
    <div
      style={
        {
          "--s": "clamp(120px, 15vw, 240px)",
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
  const [last, setLast] = useState<number | null>(null);
  const [won, setWon] = useState<string[]>([]);
  const [nextRound, setNextRound] = useState<Date | null>(null);
  const [connected, setConnected] = useState(false);
  const [flash, setFlash] = useState(false);
  const prevLast = useRef<number | null>(null);

  // Synced dice-roll overlay state.
  const [rolling, setRolling] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [drawN, setDrawN] = useState<number | null>(null);
  const [rollDelay, setRollDelay] = useState(0); // negative = already mid-draw
  const seenDraw = useRef<number | null>(null); // epoch of the draw we handled
  const drawTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const [screenMode, setScreenMode] = useState(false);
  const [pot, setPot] = useState<BingoPot | null>(null);

  const clearDrawTimers = () => {
    drawTimers.current.forEach(clearTimeout);
    drawTimers.current = [];
  };

  // Play (or catch up on) a draw that started at epoch `started` for ball `n`.
  const startDraw = (started: number, n: number | null) => {
    const age = Date.now() - started;
    if (age >= DRAW_MS) return; // the whole roll is already over — just the board
    clearDrawTimers();
    setDrawN(n);
    setRollDelay(-age); // keep the dice in phase with the caller
    setRolling(true);
    if (age < REVEAL_AT) {
      setReveal(false);
      drawTimers.current.push(setTimeout(() => setReveal(true), REVEAL_AT - age));
    } else {
      setReveal(true); // joined late — jump straight to the reveal
    }
    drawTimers.current.push(
      setTimeout(() => {
        setRolling(false);
        setReveal(false);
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
        setLast(ln);
        if (ln != null && ln !== prevLast.current) {
          prevLast.current = ln;
          setFlash(true);
          setTimeout(() => setFlash(false), 650);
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

  // Full-screen dice-roll overlay — 1:1 with the caller's digital dice machine.
  const DiceOverlay = () => {
    if (!rolling) return null;
    const anim = (name: string) =>
      `${name} ${DRAW_MS}ms cubic-bezier(.16,.6,.22,1) both`;
    return (
      <div
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 2147482000,
          background:
            "radial-gradient(circle at 50% 42%, rgba(40,10,44,0.96), rgba(8,6,10,0.98))",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "clamp(24px, 6vh, 64px)",
          perspective: "900px",
        }}
      >
        <div
          style={{
            display: "flex",
            gap: "clamp(28px, 9vw, 90px)",
            transformStyle: "preserve-3d",
          }}
        >
          <Die anim={anim("ndDieA")} delay={rollDelay} />
          <Die anim={anim("ndDieB")} delay={rollDelay} />
        </div>
        <div
          style={{
            minHeight: "clamp(90px, 20vh, 200px)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
          }}
        >
          {!reveal ? (
            <div
              className="font-display"
              style={{
                fontSize: "clamp(20px, 4vw, 34px)",
                letterSpacing: "0.35em",
                color: PINK,
                textShadow: `0 0 12px ${PINK}`,
                animation: "ndDrawPulse 1s ease-in-out infinite",
              }}
            >
              DRAWING…
            </div>
          ) : (
            <div style={{ animation: "ndBallPop .55s cubic-bezier(.2,1.5,.35,1) both" }}>
              {drawN != null && (
                <div
                  className="font-display"
                  style={{
                    fontSize: "clamp(28px, 6vw, 56px)",
                    letterSpacing: "0.1em",
                    color: PINK,
                    textShadow: `0 0 14px ${PINK}`,
                  }}
                >
                  {letterFor(drawN)}
                </div>
              )}
              <div
                className="font-display leading-none"
                style={{
                  fontSize: "clamp(96px, 26vw, 240px)",
                  fontWeight: 900,
                  color: "#fff",
                  textShadow: `0 0 10px #fff, 0 0 30px ${PINK}, 0 0 60px ${PINK}`,
                }}
              >
                {drawN ?? "–"}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // ---- between-rounds takeover ------------------------------------------

  if (betweenRounds) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-black px-6 py-10 text-cream">
        <DiceKeyframes />
        <DiceOverlay />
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
      <DiceOverlay />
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

              {last != null && (
                <div
                  className="mt-3 font-display uppercase tracking-[0.3em]"
                  style={{ color: PINK, fontSize: "clamp(1rem, 2vw, 1.8rem)", textShadow: GLOW_TEXT }}
                >
                  {letterFor(last)}
                </div>
              )}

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
