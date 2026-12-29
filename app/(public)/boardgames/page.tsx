"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import PageHero from "@/components/PageHero";
import { qrMatrix } from "@/lib/poster/qr";
import { useContent } from "@/lib/content";
import {
  BOARD_GAMES,
  DIFFICULTY_ORDER,
  DIFFICULTY_LABEL,
  DIFFICULTY_COLOR,
  GENRE_ORDER,
  GENRE_LABEL,
  GENRE_EMOJI,
  gamesByDifficulty,
  timeMidMin,
  bggUrl,
  idForName,
  GAME_DESCRIPTIONS,
  type BoardGame,
  type Difficulty,
  type Genre,
} from "@/lib/boardGames";
import { DICE_GAMES, keepRuns } from "@/lib/diceGames";
import { Die3D } from "@/components/DiceGamesArt";
import { supabase } from "@/lib/supabase";

// /boardgames — the games on our shelves as an interactive scatter map (founder
// 14 Dec 2026, inspired by everynoise.com): every game is a label placed by how
// big a group it suits (×-axis) and how long it runs (y-axis), coloured by
// difficulty. Tabs filter by difficulty; chips toggle genres on/off. Tap a game
// for its details + a jump into the "Don't know the rules?" helper (voice or
// typed, answered by the boardgame-rules edge function).

const SUPA = "https://rntcujcpsozvuxvmlejv.supabase.co";
const YELLOW = "#E8C547";

// Curated display faces for the spinner reel — each game gets one consistently
// (hashed off its id), so the reel reads varied and characterful without loading
// 48 fonts. These four + Bebas are loaded in app/layout.tsx. `scale` balances the
// wide faces (Bungee, Archivo Black) against the condensed ones so a name sits on
// one line at a similar visual size.
// cw = approx uppercase glyph width in em, used to shrink long names so they
// always fit the row (no cut-off) — especially on a phone.
const SPINNER_FONTS: { family: string; scale: number; cw: number }[] = [
  { family: "'Bebas Neue', Impact, sans-serif", scale: 1, cw: 0.4 },
  { family: "'Anton', Impact, sans-serif", scale: 0.92, cw: 0.48 },
  { family: "'Staatliches', Impact, sans-serif", scale: 1, cw: 0.44 },
  { family: "'Archivo Black', system-ui, sans-serif", scale: 0.66, cw: 0.72 },
  { family: "'Bungee', system-ui, sans-serif", scale: 0.6, cw: 1.0 },
];
function fontForGame(id: string): { family: string; scale: number; cw: number } {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return SPINNER_FONTS[h % SPINNER_FONTS.length];
}

// Opaque deep tints for the difficulty segmented control's active segment.
const DIFF_TINT: Record<Difficulty, string> = {
  easy: "#0f302c", // deep teal
  medium: "#322c12", // deep gold
  hard: "#341c13", // deep rust-red
};

// --- tiny colour helpers for the spinner's blended gradient fills ---
type RGB = [number, number, number];
function hexToRgb(h: string): RGB {
  const n = parseInt(h.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}
function rgbCss(c: RGB): string {
  return `rgb(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])})`;
}
const NEAR_BLACK: RGB = [11, 11, 12];
const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];

// Given games sorted by difficulty→length, return a function index→colour that
// BLENDS between difficulty-colour anchors (each block's centre index), so a
// list reads as one teal→gold→rust gradient. Shared by the spinner + the grid.
function makeHueAt(games: BoardGame[]): (i: number) => RGB {
  const byDiff: Partial<Record<Difficulty, number[]>> = {};
  games.forEach((g, i) => {
    (byDiff[g.difficulty] ||= []).push(i);
  });
  const anchors = DIFFICULTY_ORDER.filter((d) => byDiff[d]?.length).map((d) => {
    const arr = byDiff[d]!;
    return {
      idx: arr.reduce((a, b) => a + b, 0) / arr.length,
      col: hexToRgb(DIFFICULTY_COLOR[d]),
    };
  });
  return (i: number): RGB => {
    if (anchors.length === 0) return hexToRgb(DIFFICULTY_COLOR.easy);
    if (i <= anchors[0].idx) return anchors[0].col;
    const last = anchors[anchors.length - 1];
    if (i >= last.idx) return last.col;
    for (let k = 0; k < anchors.length - 1; k++) {
      const a = anchors[k];
      const b = anchors[k + 1];
      if (i >= a.idx && i <= b.idx) return mixRgb(a.col, b.col, (i - a.idx) / (b.idx - a.idx));
    }
    return last.col;
  };
}

export default function BoardGamesPage() {
  const eyebrow = useContent("boardgames.eyebrow", "Pull up a chair");
  const title = useContent("boardgames.title", "Board Games");
  const intro = useContent(
    "boardgames.intro",
    "Dozens of games on the shelves — grab one at the bar. Browse them by difficulty below, or open the map to see them by group size and play time. Don't know the rules? Tap a game, then ask our helper by typing or by voice.",
  );

  const [game, setGame] = useState("");
  const questionRef = useRef<HTMLTextAreaElement>(null);

  // Tap "Ask the rules helper" → preselect that game, reveal and scroll the
  // helper into view (block:center + rAF per the house UX rule).
  function askAbout(name: string) {
    setGame(name);
    requestAnimationFrame(() => {
      document
        .getElementById("rules-helper")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      questionRef.current?.focus({ preventScroll: true });
    });
  }

  return (
    <main>
      <PageHero
        eyebrow={eyebrow}
        title={title}
        intro={intro}
        // Same red rasterised board-games photo the homepage "Board games" card
        // uses (home.feature3.image). Admins can swap/position it via the hero's
        // "Manage hero images" (hero.boardgames gallery). Founder 14 Dec 2026.
        image={[
          "https://rntcujcpsozvuxvmlejv.supabase.co/storage/v1/object/public/media/page/1780745269306-board-games-rasterized-red.png",
        ]}
        eyebrowKey="boardgames.eyebrow"
        titleKey="boardgames.title"
        introKey="boardgames.intro"
        sliderKey="hero.boardgames"
      />

      <RulesHelper game={game} setGame={setGame} questionRef={questionRef} />

      <GamesMap onAsk={askAbout} />

      <MoreToPlay />
    </main>
  );
}

// A scannable QR for the chess clock, drawn from the site's own encoder (no
// npm dependency, works in the static export).
function QrSvg({ text, size = 128 }: { text: string; size?: number }) {
  const matrix = useMemo(() => qrMatrix(text), [text]);
  const n = matrix.length;
  const quiet = 2;
  const dim = n + quiet * 2;
  return (
    <svg
      viewBox={`0 0 ${dim} ${dim}`}
      width={size}
      height={size}
      style={{ background: "#fff", borderRadius: 10, display: "block" }}
      role="img"
      aria-label="QR code to the chess clock"
    >
      {matrix.map((row, y) =>
        row.map((on, x) =>
          on ? (
            <rect
              key={`${x}-${y}`}
              x={x + quiet}
              y={y + quiet}
              width={1.02}
              height={1.02}
              fill="#000"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}

// ---------- More ways to play — folded under the games list (founder, 29 Dec 2026) ----------
// Two expandables beneath "All our games": ♟ Chess (the chess clock + a sign-up to
// hear about chess nights) and 🎲 Dice games (the six zine games + Poker Dice). The
// dice content reads lib/diceGames.ts — the same source as /dicegames + the zine, so
// the three never disagree.
function MoreToPlay() {
  return (
    <section className="px-5 pb-24 pt-2 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <h2 className="mb-1 font-display text-2xl uppercase tracking-wider text-cream sm:text-3xl">
          More ways to play
        </h2>
        <p className="mb-4 text-sm text-cream/60">No board needed — tap to open.</p>
        <div className="divide-y divide-cream/10 overflow-hidden rounded-2xl border border-cream/15 bg-white/5">
          <ChessPanel />
          <DiceGamesPanel />
        </div>
      </div>
    </section>
  );
}

// ♟ Chess — the chess clock (link + scannable QR, as the standalone card used to
// be) plus a sign-up so people can hear when we run a chess night.
function ChessPanel() {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-4 transition hover:bg-white/5 [&::-webkit-details-marker]:hidden sm:px-5">
        <span className="font-display text-2xl leading-none text-plonkTeal">♟</span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-xl uppercase leading-none tracking-[0.02em] text-cream">
            Chess
          </span>
          <span className="mt-0.5 block text-[11px] font-bold uppercase tracking-[0.18em] text-plonkTeal">
            Clock + chess nights
          </span>
        </span>
        <span className="shrink-0 text-cream/40 transition-transform group-open:rotate-90">▸</span>
      </summary>
      <div className="px-4 pb-5 sm:px-5">
        {/* the chess clock */}
        <div className="flex flex-col items-center gap-4 rounded-xl border border-cream/12 bg-black/30 p-4 sm:flex-row sm:p-5">
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <h3 className="font-display text-2xl text-cream">♟ Chess clock</h3>
            <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-cream/70">
              Stand a phone beside the board. Pick how long the game is — each player
              taps their own half when they finish a move. Pause any time, and snap a
              photo of the board to pick it up again later.
            </p>
            <Link
              href="/chess-clock"
              className="mt-3 inline-flex items-center gap-2 rounded-full bg-plonkTeal px-6 py-3 text-sm font-bold uppercase tracking-wider text-ink transition hover:brightness-110"
            >
              Open the chess clock →
            </Link>
          </div>
          <div className="flex shrink-0 flex-col items-center gap-1">
            <QrSvg text="https://nodice.bar/chess-clock" size={110} />
            <span className="text-[10px] uppercase tracking-wider text-cream/45">Scan to open</span>
          </div>
        </div>
        {/* hear about chess nights */}
        <ChessSignup />
      </div>
    </details>
  );
}

// Writes to the same public.newsletter_signups table every other sign-up on the
// site uses (minigolf, etc.), tagged source='chess' so the founder can pull the
// chess-night list. No new backend — the table takes anon inserts.
function ChessSignup() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) return;
    setBusy(true);
    setErr("");
    try {
      const { error } = await supabase()
        .from("newsletter_signups")
        .insert({ email: trimmed, source: "chess", consent: true });
      if (error && !/duplicate|unique/i.test(error.message)) throw error;
      setDone(true);
    } catch (e2) {
      setErr(
        e2 instanceof Error ? e2.message : "Couldn't add you — try again or email info@nodice.bar",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-xl border border-plonkTeal/30 bg-plonkTeal/[0.06] p-4 sm:p-5">
      {done ? (
        <div className="text-center">
          <div className="text-[11px] font-bold uppercase tracking-[0.28em] text-plonkTeal">
            You're on the list
          </div>
          <p className="mt-2 text-sm text-cream/85">
            We'll email you when we set a date for chess at No Dice.
          </p>
        </div>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="block min-w-0 flex-1">
            <span className="mb-1.5 block font-display text-lg uppercase tracking-[0.02em] text-cream">
              ♟ Play chess with us
            </span>
            <span className="mb-2 block text-sm text-cream/70">
              Fancy a regular chess night? Drop your email and we'll let you know when the
              first one's on.
            </span>
            <input
              type="email"
              required
              value={email}
              onChange={(ev) => setEmail(ev.target.value)}
              placeholder="you@email.com"
              autoComplete="email"
              className="w-full rounded-full border border-cream/15 bg-ink/40 px-5 py-3 text-base text-cream placeholder-cream/40 focus:border-plonkTeal focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={busy || !email.trim()}
            className="shrink-0 rounded-full bg-plonkTeal px-6 py-3 text-xs font-bold uppercase tracking-widest text-ink transition hover:brightness-110 disabled:opacity-50"
          >
            {busy ? "Adding you…" : "Notify me"}
          </button>
        </form>
      )}
      {err && <p className="mt-2 text-xs text-plonkPink">{err}</p>}
    </div>
  );
}

// 🎲 Dice games — the six games from the mini zine, each expandable to its rules,
// plus the Poker Dice score card. Reads lib/diceGames.ts.
function DiceGamesPanel() {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-4 transition hover:bg-white/5 [&::-webkit-details-marker]:hidden sm:px-5">
        <span className="font-display text-2xl leading-none">🎲</span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-xl uppercase leading-none tracking-[0.02em] text-cream">
            Dice games
          </span>
          <span className="mt-0.5 block text-[11px] font-bold uppercase tracking-[0.18em] text-plonkPink">
            Six games + Poker Dice
          </span>
        </span>
        <span className="shrink-0 text-cream/40 transition-transform group-open:rotate-90">▸</span>
      </summary>
      <div className="px-3 pb-4 sm:px-4">
        <div className="divide-y divide-cream/10 overflow-hidden rounded-xl border border-cream/10 bg-black/20">
          {DICE_GAMES.map((g) => (
            <details key={g.slug} className="group/dg">
              <summary className="flex cursor-pointer list-none items-center gap-3 px-3 py-3 transition hover:bg-white/5 [&::-webkit-details-marker]:hidden">
                <Die3D
                  n={g.faces[0]}
                  top={((g.faces[0] + 1) % 6) + 1}
                  side={((g.faces[0] + 3) % 6) + 1}
                  size={30}
                  tilt={-8}
                  color="#F2EDE4"
                  paper="#000"
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-display text-lg uppercase leading-none tracking-[0.02em] text-cream">
                    {g.title}
                  </span>
                  <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-[0.16em] text-plonkPink">
                    {g.need}
                  </span>
                </span>
                <span className="shrink-0 text-cream/40 transition-transform group-open/dg:rotate-90">▸</span>
              </summary>
              <div className="space-y-2 px-3 pb-3.5 pl-[52px] text-[14px] leading-relaxed text-cream/80">
                {g.blocks.map((b, j) => (
                  <p key={j}>
                    {b.lead && (
                      <span className="mr-1 font-display text-base uppercase tracking-[0.05em] text-cream">
                        {b.lead}:
                      </span>
                    )}
                    {keepRuns(b.text)}
                  </p>
                ))}
              </div>
            </details>
          ))}
          {/* Poker Dice — scored on your phone */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-plonkPink/[0.06] px-3 py-3.5">
            <div className="flex items-center gap-3">
              <Die3D n={6} top={5} side={4} size={30} tilt={-6} color="#DA1B33" paper="#000" />
              <span className="min-w-0">
                <span className="block font-display text-lg uppercase leading-none tracking-[0.02em] text-cream">
                  Poker Dice
                </span>
                <span className="mt-0.5 block text-[13px] leading-snug text-cream/70">
                  Five-dice scoring game — keep score on your phone.
                </span>
              </span>
            </div>
            <Link
              href="/pokerdice"
              className="shrink-0 rounded-full bg-plonkPink px-5 py-2.5 text-xs font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
            >
              Score card →
            </Link>
          </div>
        </div>
        <p className="mt-3 text-center text-xs text-cream/45">
          Want the rules to take away?{" "}
          <Link href="/dicegames" className="font-semibold text-cream/70 underline hover:text-cream">
            Print the mini zine ↗
          </Link>
        </p>
      </div>
    </details>
  );
}

function GamesMap({ onAsk }: { onAsk: (name: string) => void }) {
  const [diff, setDiff] = useState<Difficulty | "all">("all");
  const [genresOff, setGenresOff] = useState<Set<Genre>>(new Set());
  const [showGenres, setShowGenres] = useState(false);
  const [popup, setPopup] = useState<BoardGame | null>(null);
  // Spinner reel is the main/default view; the grid is a clickable alternative.
  const [view, setView] = useState<"list" | "spinner">("list");

  // The spinner's order: grouped by difficulty (easy→hard), then shortest game
  // first within each — so the reel's colour sweeps as it spins through.
  const spinnerGames = useMemo(
    () =>
      BOARD_GAMES.filter(
        (gm) => (diff === "all" || gm.difficulty === diff) && !genresOff.has(gm.genre),
      )
        .slice()
        .sort((a, b) => {
          const d =
            DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty);
          return d !== 0 ? d : timeMidMin(a.time) - timeMidMin(b.time);
        }),
    [diff, genresOff],
  );

  // Same blend the spinner uses, so the grid reads as one teal→gold→rust array.
  const gridHueAt = useMemo(() => makeHueAt(spinnerGames), [spinnerGames]);

  // Difficulty segmented-control options; the active segment fills with the same
  // opaque difficulty tint as the spinner's resting row (no coloured dots).
  const diffSegs: {
    key: Difficulty | "all";
    label: string;
    count: number;
    color?: string;
    tint?: string;
  }[] = [
    { key: "all", label: "All", count: BOARD_GAMES.length },
    ...DIFFICULTY_ORDER.map((d) => ({
      key: d,
      label: d.charAt(0).toUpperCase() + d.slice(1),
      count: gamesByDifficulty(d).length,
      color: DIFFICULTY_COLOR[d],
      tint: DIFF_TINT[d],
    })),
  ];

  const isActive = (gm: BoardGame) =>
    (diff === "all" || gm.difficulty === diff) && !genresOff.has(gm.genre);

  const activeCount = BOARD_GAMES.filter(isActive).length;

  function toggleGenre(gn: Genre) {
    setGenresOff((prev) => {
      const next = new Set(prev);
      next.has(gn) ? next.delete(gn) : next.add(gn);
      return next;
    });
  }

  // Keep the selection valid when filters change.
  useEffect(() => {
    if (popup && !isActive(popup)) setPopup(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diff, genresOff]);

  // Close the popup on Escape.
  useEffect(() => {
    if (!popup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopup(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [popup]);

  return (
    <section className="px-5 pb-20 pt-2 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-4">
          <h2 className="font-display text-2xl uppercase tracking-wider text-cream sm:text-3xl">
            All our games
          </h2>
        </div>

        {/* Controls: difficulty segmented control + view toggle on one line (desktop) */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          {/* Difficulty — segmented control; active segment = opaque difficulty tint */}
          <div className="flex w-full overflow-hidden rounded-xl border border-cream/15 sm:w-auto">
            {diffSegs.map((o, idx) => {
              const active = diff === o.key;
              return (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => setDiff(o.key)}
                  aria-pressed={active}
                  className={`flex-1 whitespace-nowrap px-3 py-2.5 text-sm font-semibold transition sm:flex-none sm:px-5 ${
                    idx > 0 ? "border-l border-cream/15" : ""
                  }`}
                  style={{
                    background: active ? o.tint ?? "#2b2b30" : "transparent",
                    color: active ? o.color ?? "#F4EFE6" : "rgba(238,230,216,0.5)",
                  }}
                >
                  {o.label}
                  <span className="opacity-55"> · {o.count}</span>
                </button>
              );
            })}
          </div>
          {/* Spin (default) / Grid view toggle */}
          <div className="flex shrink-0 self-start rounded-full border border-cream/15 p-1 sm:self-auto">
            <button
              type="button"
              onClick={() => setView("spinner")}
              aria-pressed={view === "spinner"}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                view === "spinner" ? "bg-white/15 text-cream" : "text-cream/50 hover:text-cream"
              }`}
            >
              🎰 Spin
            </button>
            <button
              type="button"
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                view === "list" ? "bg-white/15 text-cream" : "text-cream/50 hover:text-cream"
              }`}
            >
              ☰ Grid
            </button>
          </div>
        </div>

        {/* Genre filter — collapsed by default so the controls stay tidy */}
        <div className="mt-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowGenres((v) => !v)}
              aria-expanded={showGenres}
              className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-cream/55 hover:text-cream"
            >
              Filter by type
              <span className={`transition-transform ${showGenres ? "rotate-180" : ""}`}>▾</span>
            </button>
            {genresOff.size > 0 && (
              <button
                type="button"
                onClick={() => setGenresOff(new Set())}
                className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold text-cream/70 hover:text-cream"
              >
                {genresOff.size} type{genresOff.size > 1 ? "s" : ""} hidden · reset
              </button>
            )}
          </div>
          {showGenres && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {GENRE_ORDER.map((gn) => {
                const on = !genresOff.has(gn);
                return (
                  <button
                    key={gn}
                    type="button"
                    onClick={() => toggleGenre(gn)}
                    aria-pressed={on}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                      on
                        ? "border-cream/30 bg-white/10 text-cream"
                        : "border-cream/10 bg-transparent text-cream/35 line-through"
                    }`}
                  >
                    <span aria-hidden className="mr-1">
                      {GENRE_EMOJI[gn]}
                    </span>
                    {GENRE_LABEL[gn]}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <p className="mt-3 text-xs font-semibold uppercase tracking-wider text-cream/45">
          Showing {activeCount} of {BOARD_GAMES.length} · tap a game for the rules
        </p>

        {view === "spinner" ? (
          <GamesSpinner games={spinnerGames} onOpen={setPopup} />
        ) : (
          /* One continuous colour-fading array — same blend as the spinner,
             no difficulty section breaks. Tapping a card opens the popup too. */
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {spinnerGames.map((gm, i) => {
              const hue = gridHueAt(i);
              const hueCss = rgbCss(hue);
              const isSel = popup?.id === gm.id;
              return (
                <button
                  key={gm.id}
                  type="button"
                  onClick={() => setPopup(gm)}
                  className="rounded-xl border p-3 text-left transition hover:brightness-125"
                  style={{
                    background: rgbCss(mixRgb(hue, BLACK, 0.82)),
                    borderColor: isSel ? hueCss : "rgba(245,240,230,0.06)",
                  }}
                >
                  <div
                    className="text-base uppercase leading-[0.95] tracking-tight"
                    style={{ color: hueCss, fontFamily: fontForGame(gm.id).family }}
                  >
                    {gm.name}
                  </div>
                  <div className="mt-1.5 text-[11px] font-semibold uppercase tracking-wide text-cream/55">
                    {gm.players} players · {gm.time}
                  </div>
                </button>
              );
            })}
            {spinnerGames.length === 0 && (
              <p className="col-span-full py-8 text-center text-sm text-cream/40">
                No games match those filters.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Shared popup — the tapped game's info, in front of the page (both views).
          Title uses that game's spinner font + difficulty colour; ✕ / click-away
          / Escape to close. */}
      {popup && (
        <div
          className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto p-4 py-12 sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setPopup(null)}
          />
          <div className="relative z-10 w-full max-w-lg">
            <GameDetail
              game={popup}
              onClose={() => setPopup(null)}
              onAsk={() => {
                const n = popup.name;
                setPopup(null);
                onAsk(n);
              }}
              autoScroll={false}
              titleFont={fontForGame(popup.id).family}
              titleColor={DIFFICULTY_COLOR[popup.difficulty]}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function GameDetail({
  game,
  onClose,
  onAsk,
  autoScroll = true,
  hideClose = false,
  titleFont,
  titleColor,
}: {
  game: BoardGame;
  onClose: () => void;
  onAsk: () => void;
  autoScroll?: boolean;
  hideClose?: boolean;
  titleFont?: string;
  titleColor?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!autoScroll) return;
    requestAnimationFrame(() =>
      ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
    );
  }, [game.id, autoScroll]);

  return (
    <div
      ref={ref}
      className="scroll-mt-24 mt-5 rounded-2xl border p-5 sm:p-6"
      style={{ borderColor: `${DIFFICULTY_COLOR[game.difficulty]}66`, background: "rgba(255,255,255,0.04)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3
            className="font-display text-2xl uppercase leading-tight text-cream"
            style={{
              fontFamily: titleFont,
              color: titleColor,
              letterSpacing: titleFont ? "0.01em" : undefined,
            }}
          >
            {game.name}
          </h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span
              className="rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-forest"
              style={{ background: DIFFICULTY_COLOR[game.difficulty] }}
            >
              {DIFFICULTY_LABEL[game.difficulty]}
            </span>
            <span className="rounded-full border border-cream/20 px-2.5 py-1 text-[11px] font-semibold text-cream/75">
              {GENRE_EMOJI[game.genre]} {GENRE_LABEL[game.genre]}
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-cream/50">
              {game.players} players · {game.time}
            </span>
          </div>
        </div>
        {!hideClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-full border border-cream/20 px-2.5 py-1 text-sm text-cream/60 hover:text-cream"
          >
            ✕
          </button>
        )}
      </div>

      <p className="mt-3 text-[15px] leading-relaxed text-cream/80">
        {GAME_DESCRIPTIONS[game.id] ?? game.blurb}
      </p>

      {game.components.length > 0 && (
        <details className="group mt-4 border-t border-cream/10 pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-cream/70 hover:text-cream [&::-webkit-details-marker]:hidden">
            <span>📦 What's in the box</span>
            <span className="text-xs text-cream/45 transition-transform group-open:rotate-90">▸</span>
          </summary>
          <ul className="mt-2 space-y-1.5">
            {game.components.map((c, i) => (
              <li key={i} className="flex gap-2 text-sm leading-snug text-cream/75">
                <span className="mt-[2px] shrink-0" style={{ color: YELLOW }}>
                  ✓
                </span>
                <span>{c}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-cream/40">
            Counts can vary by edition — give us a shout at the bar if something's missing.
          </p>
        </details>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onAsk}
          className="rounded-full bg-plonkYellow px-5 py-2.5 font-display text-base uppercase tracking-wide text-forest transition hover:brightness-110"
        >
          🎲 Ask the rules helper
        </button>
        <a
          href={game.rulesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold underline hover:text-cream"
          style={{ color: YELLOW }}
        >
          Rules ↗
        </a>
        <a
          href={bggUrl(game.name)}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-cream/70 underline hover:text-cream"
        >
          BoardGameGeek ↗
        </a>
      </div>
    </div>
  );
}

// ---------- The spinner reel (vertical) ----------
function GamesSpinner({
  games,
  onOpen,
}: {
  games: BoardGame[];
  onOpen: (g: BoardGame) => void;
}) {
  const reelRef = useRef<HTMLDivElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const [reelW, setReelW] = useState(0);
  const ROW = 100;
  const H = 520;
  const pad = (H - ROW) / 2;
  const STAT_W = 112; // w-28 stat block + padding/gap allowance
  const nameW = (reelW > 0 ? reelW : 320) - STAT_W - 52;

  // Measure the reel so names can be auto-shrunk to fit — no cut-off on a phone.
  useEffect(() => {
    const el = reelRef.current;
    if (!el) return;
    const update = () => setReelW(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reel colour blends teal→gold→rust across the sorted list (see makeHueAt).
  const hueAt = useMemo(() => makeHueAt(games), [games]);

  // On mount and whenever the filtered/sorted list changes: snap to the top.
  useEffect(() => {
    setActiveIdx(0);
    if (reelRef.current) reelRef.current.scrollTop = 0;
  }, [games]);

  function onScroll() {
    const el = reelRef.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(games.length - 1, Math.round(el.scrollTop / ROW)));
    setActiveIdx(idx);
  }

  return (
    <div className="mt-2">
      {/* the reel (full width; tapping a game pops its info up in front) */}
      <div className="mx-auto max-w-2xl">
        <div className="relative overflow-hidden rounded-2xl border border-cream/10 bg-black/60">
          {/* rest-slot band at the centre */}
          <div
            className="pointer-events-none absolute inset-x-0 top-1/2 z-20 -translate-y-1/2 border-y border-white/10"
            style={{ height: ROW }}
          />
          {/* top & bottom fades */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-14 bg-gradient-to-b from-black/85 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-14 bg-gradient-to-t from-black/85 to-transparent" />

          <div
            ref={reelRef}
            onScroll={onScroll}
            className="snap-y snap-mandatory overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            style={{ height: H, paddingTop: pad, paddingBottom: pad }}
          >
            {games.map((gm, i) => {
              const isAct = i === activeIdx;
              const dist = Math.abs(i - activeIdx);
              const f = fontForGame(gm.id);
              // Blended difficulty colour for this row, then an opaque deep fill
              // that fades toward black with distance from the centre — both edges.
              const hue = hueAt(i);
              const hueCss = rgbCss(hue);
              const tint = mixRgb(hue, BLACK, 0.82);
              const fade = Math.min(dist * 0.3, 0.9);
              const fillCss = rgbCss(mixRgb(tint, NEAR_BLACK, fade));
              const nameCol = isAct
                ? hueCss
                : rgbCss(mixRgb(WHITE, NEAR_BLACK, Math.min(0.12 + dist * 0.22, 0.72)));
              const statCol = rgbCss(mixRgb(WHITE, NEAR_BLACK, Math.min(0.4 + dist * 0.16, 0.78)));
              return (
                <button
                  key={gm.id}
                  type="button"
                  onClick={() => {
                    reelRef.current?.scrollTo({ top: i * ROW, behavior: "smooth" });
                    onOpen(gm);
                  }}
                  className="flex w-full snap-center items-center gap-3 px-5 uppercase transition-all duration-150"
                  style={{
                    height: ROW,
                    background: fillCss,
                    transform: `scale(${isAct ? 1 : 0.94})`,
                  }}
                >
                  <span
                    className="flex-1 text-center"
                    style={{
                      fontFamily: f.family,
                      // Fit to the measured reel: long names drop the font so they
                      // sit on one or two lines, never cut off (esp. on a phone).
                      fontSize: `${Math.max(
                        14,
                        Math.min(
                          (isAct ? 38 : 26) * f.scale,
                          (nameW * 1.9) / Math.max(1, gm.name.length * f.cw),
                        ),
                      )}px`,
                      lineHeight: 0.92,
                      color: nameCol,
                      display: "-webkit-box",
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: "vertical",
                      overflow: "hidden",
                    }}
                  >
                    {gm.name}
                  </span>
                  <span
                    className="w-28 shrink-0 whitespace-nowrap text-right font-body leading-tight tracking-wide"
                    style={{ color: statCol }}
                  >
                    <span className="block text-[15px] font-bold">{gm.players} players</span>
                    <span className="block text-[13px] font-semibold opacity-80">{gm.time}</span>
                  </span>
                </button>
              );
            })}
            {games.length === 0 && (
              <div className="flex h-full items-center justify-center text-sm text-cream/40">
                No games match those filters.
              </div>
            )}
          </div>
        </div>
        <p className="mt-2 text-center text-xs font-semibold uppercase tracking-wider text-cream/40">
          Spin the reel · tap a game for its rules
        </p>
      </div>
    </div>
  );
}

// ---------- The AI rules helper ----------
type HelperProps = {
  game: string;
  setGame: (s: string) => void;
  questionRef: React.RefObject<HTMLTextAreaElement>;
};

function RulesHelper({ game, setGame, questionRef }: HelperProps) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const recogRef = useRef<any>(null);
  const answerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    setVoiceSupported(!!SR);
  }, []);

  function toggleListening() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    if (listening) {
      recogRef.current?.stop();
      return;
    }
    const recog = new SR();
    recog.lang = "en-GB";
    recog.interimResults = false;
    recog.maxAlternatives = 1;
    recog.onresult = (e: any) => {
      const text = e.results?.[0]?.[0]?.transcript ?? "";
      setQuestion((q) => (q ? `${q} ${text}` : text).slice(0, 500));
    };
    recog.onend = () => setListening(false);
    recog.onerror = () => setListening(false);
    recogRef.current = recog;
    setListening(true);
    try {
      recog.start();
    } catch {
      setListening(false);
    }
  }


  async function ask() {
    const g = game.trim();
    const q = question.trim();
    setErr("");
    if (!g) {
      setErr("Pick a game first.");
      return;
    }
    if (!q) {
      setErr("Type or say a question about the rules.");
      return;
    }
    setLoading(true);
    setAnswer("");
    try {
      const r = await fetch(`${SUPA}/functions/v1/boardgame-rules`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ game: g, gameId: idForName(g), question: q }),
      });
      const data = await r.json();
      if (!r.ok || data?.error) {
        setErr(data?.error || "Something went wrong — try again in a moment.");
      } else {
        const clean = String(data.answer || "").replace(/\*\*|__/g, "");
        setAnswer(clean);
        requestAnimationFrame(() => {
          answerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
        });
      }
    } catch {
      setErr("Couldn't reach the rules helper — check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section id="rules-helper" className="scroll-mt-24 px-6 pb-8 pt-12">
      <div className="mx-auto max-w-5xl rounded-2xl border border-cream/15 bg-white/5 p-6 sm:p-8">
        <h2 className="font-display text-2xl text-cream sm:text-3xl">
          Don't know the rules?
        </h2>
        <p className="mt-2 text-sm text-cream/70">
          Pick the game, ask your question, and our helper will talk you through
          it. You can type or tap the mic.
        </p>

        <label className="mt-6 block text-xs font-semibold uppercase tracking-wider text-cream/55">
          Which game?
        </label>
        <select
          value={game}
          onChange={(e) => setGame(e.target.value)}
          className="mt-1.5 w-full rounded-lg border border-cream/20 bg-white/5 px-3 py-3 text-base text-cream focus:border-plonkYellow focus:outline-none"
        >
          <option value="">Choose a game…</option>
          {DIFFICULTY_ORDER.map((d) => (
            <optgroup key={d} label={DIFFICULTY_LABEL[d]}>
              {gamesByDifficulty(d).map((gm) => (
                <option key={gm.id} value={gm.name}>
                  {gm.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <label className="mt-5 block text-xs font-semibold uppercase tracking-wider text-cream/55">
          Your question
        </label>
        <textarea
          ref={questionRef}
          value={question}
          onChange={(e) => setQuestion(e.target.value.slice(0, 500))}
          rows={3}
          placeholder="e.g. How does the robber work? What happens on a tie?"
          className="mt-1.5 w-full resize-y rounded-lg border border-cream/20 bg-white/5 px-3 py-3 text-base text-cream placeholder:text-cream/35 focus:border-plonkYellow focus:outline-none"
        />

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleListening}
              aria-label={listening ? "Stop recording" : "Record your question"}
              title={listening ? "Recording — tap to stop" : "Tap to record your question"}
              className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-plonkYellow text-white shadow-lg transition hover:brightness-110 ${
                listening ? "animate-pulse ring-4 ring-plonkYellow/40" : ""
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-6 w-6"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="9" y="2.5" width="6" height="11" rx="3" fill="currentColor" stroke="none" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <line x1="12" y1="18" x2="12" y2="21.5" />
                <line x1="8.5" y1="21.5" x2="15.5" y2="21.5" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={ask}
            disabled={loading}
            className="rounded-full bg-plonkYellow px-6 py-3 font-display text-lg uppercase tracking-wide text-forest transition hover:brightness-110 disabled:opacity-60"
          >
            {loading ? "Thinking…" : "Ask"}
          </button>
        </div>

        {err && <p className="mt-4 text-sm text-red-300">{err}</p>}

        {answer && (
          <div
            ref={answerRef}
            className="scroll-mt-24 mt-6 whitespace-pre-wrap rounded-xl border border-cream/15 bg-white/5 p-5 text-[15px] leading-relaxed text-cream/90"
          >
            {answer}
          </div>
        )}
      </div>
    </section>
  );
}
