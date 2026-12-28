"use client";

// ─────────────────────────────────────────────────────────────────────────────
// No Dice chess clock — a phone that sits BY THE SIDE OF THE BOARD, portrait.
// The screen splits in two: the top half belongs to the player across the board
// (so it's rotated 180° to read the right way up for them), the bottom half to
// the player nearest the phone. Each player taps THEIR half when they finish a
// move — that stops their clock and starts the opponent's, exactly like a real
// chess clock (chess.com / chessclock.org behaviour, Fischer increment and all).
//
// Everything runs in the browser, so any number of tables can each scan the QR
// and run their own clock at the same time — there's no shared server state.
// A game can be paused, and a player can photograph the board to pick it up
// again later (the photo + the remaining times are kept on THIS phone).
// ─────────────────────────────────────────────────────────────────────────────

import Link from "next/link";
import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";

const DISPLAY = "'Bebas Neue', Impact, sans-serif";
const BODY = "Inter, system-ui, -apple-system, sans-serif";
const RED = "#DA1B33";
const TEAL = "#1ec8b8";
const CREAM = "#F2EBD9";

const STORE_KEY = "nd_chess_clock_v1";

// ── Time controls (referenced off the common online clocks) ──────────────────
type Preset = { label: string; min: number; inc: number; cat: string };
const PRESETS: Preset[] = [
  { label: "1 | 0", min: 1, inc: 0, cat: "Bullet" },
  { label: "2 | 1", min: 2, inc: 1, cat: "Bullet" },
  { label: "3 | 0", min: 3, inc: 0, cat: "Blitz" },
  { label: "3 | 2", min: 3, inc: 2, cat: "Blitz" },
  { label: "5 | 0", min: 5, inc: 0, cat: "Blitz" },
  { label: "5 | 3", min: 5, inc: 3, cat: "Blitz" },
  { label: "10 | 0", min: 10, inc: 0, cat: "Rapid" },
  { label: "10 | 5", min: 10, inc: 5, cat: "Rapid" },
  { label: "15 | 10", min: 15, inc: 10, cat: "Rapid" },
  { label: "30 | 0", min: 30, inc: 0, cat: "Classic" },
  { label: "30 | 20", min: 30, inc: 20, cat: "Classic" },
  { label: "60 | 0", min: 60, inc: 0, cat: "Classic" },
];

type Snapshot = {
  baseMs: number;
  incMs: number;
  rem: [number, number];
  active: 0 | 1 | null;
  started: boolean;
  flagged: 0 | 1 | null;
  moves: [number, number];
  label: string;
  savedAt: number;
  photo?: string | null;
};

function fmt(ms: number): string {
  const m = Math.max(0, ms);
  if (m < 20000) return (m / 1000).toFixed(1); // tenths in the last 20s
  const total = Math.ceil(m / 1000);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const mm = mins % 60;
    return `${h}:${String(mm).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

// Downscale a camera photo so it fits localStorage and still shows the board.
function shrinkPhoto(file: File, maxDim = 1200): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext("2d");
      if (!ctx) return reject(new Error("no canvas"));
      ctx.drawImage(img, 0, 0, w, h);
      resolve(cv.toDataURL("image/jpeg", 0.72));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("bad image"));
    };
    img.src = url;
  });
}

export default function ChessClockPage() {
  // setup → choosing time; playing → the two-half clock.
  const [phase, setPhase] = useState<"setup" | "playing">("setup");

  const [baseMs, setBaseMs] = useState(5 * 60000);
  const [incMs, setIncMs] = useState(0);
  const [label, setLabel] = useState("5 | 0");
  const [rem, setRem] = useState<[number, number]>([5 * 60000, 5 * 60000]);
  const [active, setActive] = useState<0 | 1 | null>(null); // whose clock runs
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [flagged, setFlagged] = useState<0 | 1 | null>(null);
  const [moves, setMoves] = useState<[number, number]>([0, 0]);
  const [photo, setPhoto] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState("");

  // Custom time control fields.
  const [customMin, setCustomMin] = useState("5");
  const [customInc, setCustomInc] = useState("0");

  // A resumable game saved earlier on this phone.
  const [resumable, setResumable] = useState<Snapshot | null>(null);

  const startTs = useRef<number>(0); // when the running clock last started
  const [, forceTick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  // Minimal structural type so we don't depend on lib.dom carrying WakeLock.
  const wakeRef = useRef<{ release: () => Promise<void> } | null>(null);
  const audioRef = useRef<AudioContext | null>(null);

  // Phones block audio until a user gesture, so we create/resume the audio on
  // every tap (a gesture) — then the flag alarm can sound later from a timer.
  const ensureAudio = useCallback(() => {
    try {
      if (!audioRef.current) {
        const w = window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        };
        const Ctx = w.AudioContext || w.webkitAudioContext;
        if (Ctx) audioRef.current = new Ctx();
      }
      if (audioRef.current?.state === "suspended") audioRef.current.resume();
    } catch {
      /* no audio — fine */
    }
  }, []);

  // A short triple-beep alarm when a clock hits zero.
  const playFlagSound = useCallback(() => {
    const ctx = audioRef.current;
    if (!ctx) return;
    try {
      const t0 = ctx.currentTime;
      [0, 0.26, 0.52].forEach((dt, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square";
        osc.frequency.value = i === 2 ? 1320 : 880; // last beep higher
        const start = t0 + dt;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.3, start + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
        osc.connect(gain).connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.24);
      });
    } catch {
      /* ignore */
    }
  }, []);

  // Live remaining time for a side, counting the running clock down from its
  // last start so it stays accurate even if the tab was throttled/backgrounded.
  const liveRem = useCallback(
    (i: 0 | 1): number => {
      if (active === i && started && !paused && flagged === null) {
        return Math.max(0, rem[i] - (Date.now() - startTs.current));
      }
      return rem[i];
    },
    [active, started, paused, flagged, rem],
  );

  // ── Load any saved game once, on mount ──
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) setResumable(JSON.parse(raw) as Snapshot);
    } catch {
      /* ignore */
    }
  }, []);

  // ── Tick while a clock is running ──
  useEffect(() => {
    if (phase !== "playing" || active === null || paused || flagged !== null)
      return;
    const t = setInterval(() => forceTick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, [phase, active, paused, flagged]);

  // ── Flag fall (time out) — commit 0 and stop ──
  useEffect(() => {
    if (phase !== "playing" || active === null || paused || flagged !== null)
      return;
    if (Date.now() - startTs.current >= rem[active]) {
      const who = active;
      setRem((r) => {
        const n: [number, number] = [...r];
        n[who] = 0;
        return n;
      });
      setFlagged(who);
      setActive(null);
      playFlagSound();
      try {
        navigator.vibrate?.([120, 60, 120]);
      } catch {
        /* ignore */
      }
    }
  });

  // ── Keep the screen awake while a game is live ──
  useEffect(() => {
    const live = phase === "playing" && !paused && flagged === null;
    async function acquire() {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> };
        };
        if (live && nav.wakeLock && !wakeRef.current) {
          wakeRef.current = await nav.wakeLock.request("screen");
        }
      } catch {
        /* unsupported / denied — fine */
      }
    }
    async function release() {
      try {
        await wakeRef.current?.release();
      } catch {
        /* ignore */
      }
      wakeRef.current = null;
    }
    if (live) acquire();
    else release();
    const onVis = () => {
      if (document.visibilityState === "visible" && live) acquire();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      release();
    };
  }, [phase, paused, flagged]);

  const persist = useCallback(
    (over: Partial<Snapshot> = {}) => {
      const snap: Snapshot = {
        baseMs,
        incMs,
        rem: [liveRem(0), liveRem(1)],
        active,
        started,
        flagged,
        moves,
        label,
        savedAt: Date.now(),
        photo,
        ...over,
      };
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(snap));
      } catch {
        // Quota — most likely the photo. Save the clock without it.
        try {
          localStorage.setItem(
            STORE_KEY,
            JSON.stringify({ ...snap, photo: null }),
          );
        } catch {
          /* give up silently */
        }
      }
    },
    [baseMs, incMs, liveRem, active, started, flagged, moves, label, photo],
  );

  // ── Start a fresh game ──
  function begin(min: number, inc: number, lbl: string) {
    ensureAudio();
    const b = Math.round(min * 60000);
    setBaseMs(b);
    setIncMs(Math.round(inc * 1000));
    setLabel(lbl);
    setRem([b, b]);
    setActive(null);
    setStarted(false);
    setPaused(false);
    setFlagged(null);
    setMoves([0, 0]);
    setPhoto(null);
    setSavedNote("");
    setPhase("playing");
  }

  function resume(s: Snapshot) {
    ensureAudio();
    setBaseMs(s.baseMs);
    setIncMs(s.incMs);
    setLabel(s.label);
    setRem(s.rem);
    setStarted(s.started);
    setMoves(s.moves);
    setFlagged(s.flagged);
    setPhoto(s.photo ?? null);
    setActive(s.active); // kept, but paused so the clock doesn't jump
    setPaused(true);
    setSavedNote("");
    setPhase("playing");
  }

  // ── A player taps their half to end their turn ──
  function tap(side: 0 | 1) {
    if (phase !== "playing" || flagged !== null || paused) return;
    ensureAudio();

    // First tap of the game: this player has just moved → start the OTHER
    // clock running. (Compute the next state explicitly so the save is exact.)
    if (!started) {
      const other = (1 - side) as 0 | 1;
      const nextRem: [number, number] = [...rem];
      nextRem[side] = rem[side] + incMs;
      const nextMoves: [number, number] = [...moves];
      nextMoves[side] += 1;
      startTs.current = Date.now();
      setStarted(true);
      setRem(nextRem);
      setMoves(nextMoves);
      setActive(other);
      try {
        navigator.vibrate?.(15);
      } catch {
        /* ignore */
      }
      persist({ rem: nextRem, moves: nextMoves, active: other, started: true });
      return;
    }

    // Only the player whose clock is running can pass.
    if (active !== side) return;

    const other = (1 - side) as 0 | 1;
    const used = Date.now() - startTs.current;
    const nextRem: [number, number] = [...rem];
    nextRem[side] = Math.max(0, rem[side] - used) + incMs;
    const nextMoves: [number, number] = [...moves];
    nextMoves[side] += 1;
    startTs.current = Date.now();
    setRem(nextRem);
    setMoves(nextMoves);
    setActive(other);
    try {
      navigator.vibrate?.(15);
    } catch {
      /* ignore */
    }
    persist({ rem: nextRem, moves: nextMoves, active: other, started: true });
  }

  function togglePause() {
    if (phase !== "playing" || !started || flagged !== null) return;
    if (!paused) {
      // Freeze the running clock to its live value, then stop.
      const frozen: [number, number] = [liveRem(0), liveRem(1)];
      setRem(frozen);
      setPaused(true);
      persist({ rem: frozen });
    } else {
      startTs.current = Date.now();
      setPaused(false);
    }
  }

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    // Freeze the clock NOW (before the photo processes) so no time is lost.
    const frozen: [number, number] = [liveRem(0), liveRem(1)];
    if (started && !paused && flagged === null) {
      setRem(frozen);
      setPaused(true);
    }
    try {
      const data = await shrinkPhoto(file);
      setPhoto(data);
      persist({ photo: data, rem: frozen });
      setSavedNote("Saved — you can close this and come back to the same game.");
    } catch {
      setSavedNote("Couldn't save that photo — try again.");
    }
  }

  function newGame() {
    setPhase("setup");
    setResumable(() => {
      try {
        const raw = localStorage.getItem(STORE_KEY);
        return raw ? (JSON.parse(raw) as Snapshot) : null;
      } catch {
        return null;
      }
    });
  }

  // ─────────────────────────────── SETUP ────────────────────────────────────
  if (phase === "setup") {
    return (
      <main
        style={{ fontFamily: BODY, background: "#000", color: CREAM }}
        className="min-h-[100dvh] px-5 py-8"
      >
        <div className="mx-auto w-full max-w-md">
          <p
            className="text-center text-[13px] font-semibold uppercase tracking-[0.25em]"
            style={{ color: RED }}
          >
            No Dice · board games
          </p>
          <h1
            style={{ fontFamily: DISPLAY, letterSpacing: "0.02em" }}
            className="mt-1 text-center text-6xl leading-none"
          >
            CHESS CLOCK
          </h1>
          <p className="mx-auto mt-3 max-w-sm text-center text-sm text-[color:#C7BFA9]">
            Sit the phone by the side of the board. Pick how long the game is,
            then each player taps their own half when they finish a move.
          </p>

          {resumable && (
            <button
              type="button"
              onClick={() => resume(resumable)}
              className="mt-6 flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition active:scale-[0.99]"
              style={{ borderColor: `${TEAL}66`, background: `${TEAL}14` }}
            >
              {resumable.photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resumable.photo}
                  alt="Saved game"
                  className="h-16 w-16 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <span
                  className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg text-2xl"
                  style={{ background: "#0e0e0e" }}
                >
                  ♟
                </span>
              )}
              <span className="min-w-0">
                <span
                  className="block text-sm font-bold uppercase tracking-wider"
                  style={{ color: TEAL }}
                >
                  ▶ Pick up your saved game
                </span>
                <span className="block text-xs text-[color:#C7BFA9]">
                  {resumable.label} · {fmt(resumable.rem[0])} vs{" "}
                  {fmt(resumable.rem[1])}
                </span>
                <span className="block text-[11px] text-[color:#C7BFA9]/70">
                  saved {new Date(resumable.savedAt).toLocaleString("en-GB")}
                </span>
              </span>
            </button>
          )}
          {resumable && (
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.removeItem(STORE_KEY);
                } catch {
                  /* ignore */
                }
                setResumable(null);
              }}
              className="mt-1 w-full text-center text-[11px] uppercase tracking-wider text-[color:#C7BFA9]/60"
            >
              Discard saved game
            </button>
          )}

          <p className="mt-7 text-[11px] font-bold uppercase tracking-[0.2em] text-[color:#C7BFA9]/70">
            Choose a time
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => begin(p.min, p.inc, p.label)}
                className="rounded-xl border px-2 py-3 text-center transition active:scale-[0.97]"
                style={{ borderColor: "#2a2a2a", background: "#0c0c0c" }}
              >
                <span className="block text-[9px] uppercase tracking-widest text-[color:#C7BFA9]/55">
                  {p.cat}
                </span>
                <span
                  className="block text-xl"
                  style={{ fontFamily: DISPLAY, letterSpacing: "0.02em" }}
                >
                  {p.label}
                </span>
              </button>
            ))}
          </div>
          <p className="mt-2 text-center text-[10px] text-[color:#C7BFA9]/45">
            minutes per player | seconds added each move
          </p>

          <div
            className="mt-5 rounded-2xl border p-4"
            style={{ borderColor: "#2a2a2a", background: "#0c0c0c" }}
          >
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[color:#C7BFA9]/70">
              Or set your own
            </p>
            <div className="mt-3 flex items-end gap-3">
              <label className="flex-1">
                <span className="mb-1 block text-[10px] uppercase tracking-wider text-[color:#C7BFA9]/55">
                  Minutes
                </span>
                <input
                  value={customMin}
                  onChange={(e) =>
                    setCustomMin(e.target.value.replace(/[^0-9]/g, ""))
                  }
                  inputMode="numeric"
                  className="w-full rounded-lg border bg-black px-3 py-2 text-center text-lg"
                  style={{ borderColor: "#333", color: CREAM, fontFamily: BODY }}
                />
              </label>
              <span className="pb-2 text-lg text-[color:#C7BFA9]/50">|</span>
              <label className="flex-1">
                <span className="mb-1 block text-[10px] uppercase tracking-wider text-[color:#C7BFA9]/55">
                  Increment (s)
                </span>
                <input
                  value={customInc}
                  onChange={(e) =>
                    setCustomInc(e.target.value.replace(/[^0-9]/g, ""))
                  }
                  inputMode="numeric"
                  className="w-full rounded-lg border bg-black px-3 py-2 text-center text-lg"
                  style={{ borderColor: "#333", color: CREAM, fontFamily: BODY }}
                />
              </label>
            </div>
            <button
              type="button"
              onClick={() => {
                const m = Math.max(1, Math.min(180, Number(customMin) || 0));
                const inc = Math.max(0, Math.min(180, Number(customInc) || 0));
                begin(m, inc, `${m} | ${inc}`);
              }}
              className="mt-3 w-full rounded-full py-3 text-sm font-bold uppercase tracking-wider text-white transition active:scale-[0.98]"
              style={{ background: RED }}
            >
              Start this time
            </button>
          </div>

          <Link
            href="/boardgames"
            className="mt-6 block text-center text-[11px] uppercase tracking-wider text-[color:#C7BFA9]/55"
          >
            ← Back to board games
          </Link>
        </div>
      </main>
    );
  }

  // ─────────────────────────────── PLAYING ──────────────────────────────────
  const r0 = liveRem(0);
  const r1 = liveRem(1);

  const half = (side: 0 | 1) => {
    const ms = side === 0 ? r0 : r1;
    const colour = side === 0 ? RED : TEAL;
    const isActive = active === side && started && !paused && flagged === null;
    const isFlagged = flagged === side;
    const urgent = ms <= 30000 && started;
    const bg = isFlagged
      ? "#3a0d14"
      : isActive
        ? colour
        : "#0a0a0a";
    const timeColour = isFlagged
      ? "#ff6b6b"
      : isActive
        ? "#000"
        : urgent
          ? "#ff6b6b"
          : colour;
    const status = isFlagged
      ? "FLAG — OUT OF TIME"
      : !started
        ? "TAP YOUR SIDE AFTER YOUR MOVE"
        : isActive
          ? "YOUR CLOCK IS RUNNING — TAP WHEN YOU'VE MOVED"
          : paused
            ? "PAUSED"
            : "WAITING FOR YOUR OPPONENT";
    return (
      <button
        type="button"
        onClick={() => tap(side)}
        className="relative flex flex-1 select-none flex-col items-center justify-center overflow-hidden px-4"
        style={{
          background: bg,
          transform: side === 0 ? "rotate(180deg)" : undefined,
          WebkitTapHighlightColor: "transparent",
          touchAction: "manipulation",
          border: isActive ? "none" : `2px solid ${colour}33`,
          transition: "background 120ms",
        }}
        aria-label={`Player ${side === 0 ? "top" : "bottom"} clock`}
      >
        <span
          className="text-[11px] font-bold uppercase tracking-[0.18em]"
          style={{
            color: isActive ? "#000000aa" : `${colour}cc`,
            opacity: 0.9,
          }}
        >
          {status}
        </span>
        <span
          style={{
            fontFamily: BODY,
            fontVariantNumeric: "tabular-nums",
            fontWeight: 800,
            color: timeColour,
            fontSize: "clamp(4rem, 26vw, 11rem)",
            lineHeight: 1,
            letterSpacing: "-0.02em",
          }}
        >
          {fmt(ms)}
        </span>
        <span
          className="mt-1 text-[11px] font-semibold uppercase tracking-[0.2em]"
          style={{ color: isActive ? "#000000aa" : `${colour}99` }}
        >
          {moves[side]} move{moves[side] === 1 ? "" : "s"}
        </span>
      </button>
    );
  };

  const winner = flagged !== null ? ((1 - flagged) as 0 | 1) : null;

  return (
    <main
      style={{
        fontFamily: BODY,
        background: "#000",
        position: "fixed",
        inset: 0,
        overscrollBehavior: "none",
      }}
      className="flex h-[100dvh] w-full flex-col"
    >
      {half(0)}

      {/* Control strip — reads the normal way up for whoever is setting up. */}
      <div
        className="flex shrink-0 items-center justify-between gap-2 px-3"
        style={{ height: 60, background: "#000", borderBlock: "1px solid #1c1c1c" }}
      >
        <button
          type="button"
          onClick={newGame}
          className="flex flex-col items-center justify-center rounded-lg px-3 py-1.5 text-[color:#C7BFA9]"
          style={{ minWidth: 56 }}
        >
          <span className="text-lg leading-none">⟳</span>
          <span className="text-[9px] uppercase tracking-wider">New</span>
        </button>

        <div className="flex flex-col items-center">
          <span
            style={{ fontFamily: DISPLAY, letterSpacing: "0.04em", color: CREAM }}
            className="text-lg leading-none"
          >
            {label}
          </span>
          {winner !== null ? (
            <span
              className="text-[10px] font-bold uppercase tracking-wider"
              style={{ color: winner === 0 ? RED : TEAL }}
            >
              {winner === 0 ? "Top" : "Bottom"} wins on time
            </span>
          ) : (
            <span className="text-[9px] uppercase tracking-wider text-[color:#C7BFA9]/50">
              {!started ? "tap a side to start" : paused ? "paused" : "running"}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={togglePause}
          disabled={!started || flagged !== null}
          className="flex flex-col items-center justify-center rounded-lg px-3 py-1.5 disabled:opacity-30"
          style={{ minWidth: 56, color: paused ? TEAL : CREAM }}
        >
          <span className="text-lg leading-none">{paused ? "▶" : "⏸"}</span>
          <span className="text-[9px] uppercase tracking-wider">
            {paused ? "Resume" : "Pause"}
          </span>
        </button>

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex flex-col items-center justify-center rounded-lg px-3 py-1.5 text-[color:#C7BFA9]"
          style={{ minWidth: 56 }}
        >
          <span className="text-lg leading-none">📷</span>
          <span className="text-[9px] uppercase tracking-wider">Photo</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={onPhoto}
          className="hidden"
        />
      </div>

      {half(1)}

      {/* A saved-photo confirmation floats over the middle, upright. */}
      {savedNote && (
        <div
          className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 rounded-full px-4 py-2 text-center text-xs font-semibold"
          style={{ background: "#000000e6", color: CREAM, border: `1px solid ${TEAL}66` }}
        >
          {savedNote}
        </div>
      )}
    </main>
  );
}
