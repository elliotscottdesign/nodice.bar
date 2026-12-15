"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import PageHero from "@/components/PageHero";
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
  basePos,
  timeMidMin,
  bggUrl,
  idForName,
  GAME_DESCRIPTIONS,
  type BoardGame,
  type Difficulty,
  type Genre,
} from "@/lib/boardGames";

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
const SPINNER_FONTS: { family: string; scale: number }[] = [
  { family: "'Bebas Neue', Impact, sans-serif", scale: 1 },
  { family: "'Anton', Impact, sans-serif", scale: 0.92 },
  { family: "'Staatliches', Impact, sans-serif", scale: 1 },
  { family: "'Archivo Black', system-ui, sans-serif", scale: 0.66 },
  { family: "'Bungee', system-ui, sans-serif", scale: 0.6 },
];
function fontForGame(id: string): { family: string; scale: number } {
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
    </main>
  );
}

// ---------- The interactive scatter map ----------
type Dims = { w: number; h: number };

// Split a game name across (at most) two balanced lines, so the label reads big
// without stretching wide. Single-word names stay on one line.
function wrapName(name: string): string[] {
  const words = name.split(" ");
  if (words.length < 2) return [name];
  let best = [name];
  let bestScore = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l1 = words.slice(0, i).join(" ");
    const l2 = words.slice(i).join(" ");
    const score = Math.max(l1.length, l2.length);
    if (score < bestScore) {
      bestScore = score;
      best = [l1, l2];
    }
  }
  return best;
}

// De-overlap the games on a plane of w×h pixels. Each game starts at its base
// position (players × time) and gets nudged apart from its neighbours so no two
// labels sit on top of each other. Runs over ALL games so positions stay put
// when filters change (filtering only dims the out-of-scope labels).
function layoutGames(w: number, h: number, fontPx: number): Map<string, { left: number; top: number }> {
  const pad = 6;
  const pts = BOARD_GAMES.map((gm) => {
    const b = basePos(gm);
    const lines = wrapName(gm.name);
    const widest = Math.max(...lines.map((l) => l.length));
    return {
      id: gm.id,
      x: b.x * w,
      y: b.y * h,
      hw: (widest * fontPx * 0.54 + 14) / 2,
      hh: (lines.length * fontPx * 1.05) / 2 + 3,
    };
  });
  for (let iter = 0; iter < 160; iter++) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const a = pts[i];
        const b = pts[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const ox = a.hw + b.hw + 7 - Math.abs(dx);
        const oy = a.hh + b.hh + 6 - Math.abs(dy);
        if (ox > 0 && oy > 0) {
          if (ox < oy) {
            const s = ((dx < 0 ? -1 : 1) * ox) / 2;
            a.x -= s;
            b.x += s;
          } else {
            const s = ((dy < 0 ? -1 : 1) * oy) / 2;
            a.y -= s;
            b.y += s;
          }
        }
      }
    }
    for (const p of pts) {
      p.x = Math.max(p.hw + pad, Math.min(w - p.hw - pad, p.x));
      p.y = Math.max(p.hh + pad, Math.min(h - p.hh - pad, p.y));
    }
  }
  const out = new Map<string, { left: number; top: number }>();
  for (const p of pts) out.set(p.id, { left: (p.x / w) * 100, top: (p.y / h) * 100 });
  return out;
}

function GamesMap({ onAsk }: { onAsk: (name: string) => void }) {
  const planeRef = useRef<HTMLDivElement | null>(null);
  const [dims, setDims] = useState<Dims>({ w: 0, h: 0 });
  const [diff, setDiff] = useState<Difficulty | "all">("all");
  const [genresOff, setGenresOff] = useState<Set<Genre>>(new Set());
  const [showGenres, setShowGenres] = useState(false);
  const [selected, setSelected] = useState<BoardGame | null>(null);
  // Default to the familiar lists; the scatter map and spinner reel are openable
  // alternatives.
  const [view, setView] = useState<"list" | "map" | "spinner">("list");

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

  // Measure the plane so the de-overlap uses real pixels — this is what makes it
  // work on a phone: fewer pixels → the same spreading maths just packs tighter,
  // and filtering opens it back up. Debounced to the next frame.
  useEffect(() => {
    const el = planeRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setDims({ w: el.clientWidth, h: el.clientHeight });
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // Re-attach when the map view mounts (the plane only exists in map view).
  }, [view]);

  const fontPx = dims.w > 0 && dims.w < 560 ? 12.5 : 16;
  const positions = useMemo(
    () => (dims.w > 40 && dims.h > 40 ? layoutGames(dims.w, dims.h, fontPx) : null),
    [dims.w, dims.h, fontPx],
  );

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
    if (selected && !isActive(selected)) setSelected(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diff, genresOff]);

  return (
    <section className="px-5 pb-20 pt-2 sm:px-6">
      <div className="mx-auto max-w-5xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2
            className="font-display text-2xl uppercase tracking-wider sm:text-3xl"
            style={{ color: YELLOW }}
          >
            All our games
          </h2>
          {/* Lists (default) / Map view toggle */}
          <div className="flex shrink-0 rounded-full border border-cream/15 p-1">
            <button
              type="button"
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                view === "list" ? "bg-white/15 text-cream" : "text-cream/50 hover:text-cream"
              }`}
            >
              ☰ Lists
            </button>
            <button
              type="button"
              onClick={() => setView("map")}
              aria-pressed={view === "map"}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                view === "map" ? "bg-white/15 text-cream" : "text-cream/50 hover:text-cream"
              }`}
            >
              ✦ Map
            </button>
            <button
              type="button"
              onClick={() => setView("spinner")}
              aria-pressed={view === "spinner"}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                view === "spinner" ? "bg-white/15 text-cream" : "text-cream/50 hover:text-cream"
              }`}
            >
              🎰 Spin
            </button>
          </div>
        </div>

        {/* Difficulty — segmented control; active segment = opaque difficulty tint */}
        <div className="flex w-full overflow-hidden rounded-xl border border-cream/15 sm:inline-flex sm:w-auto">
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

        {/* The scatter plane (map view only) */}
        {view === "map" ? (
        <div
          ref={planeRef}
          className="relative mt-2 w-full overflow-hidden rounded-2xl border border-cream/10 bg-black/50"
          style={{ aspectRatio: dims.w > 0 && dims.w < 560 ? "2 / 3" : "4 / 3" }}
        >
          {/* faint centre cross + axis hints (don't catch taps) */}
          <div className="pointer-events-none absolute inset-0 select-none">
            <div className="absolute left-1/2 top-0 h-full w-px bg-cream/5" />
            <div className="absolute left-0 top-1/2 h-px w-full bg-cream/5" />
            <span className="absolute left-2 top-2 text-[10px] font-semibold uppercase tracking-wider text-cream/25">
              ↑ quick
            </span>
            <span className="absolute bottom-2 left-2 text-[10px] font-semibold uppercase tracking-wider text-cream/25">
              ↓ settle in
            </span>
            <span className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[10px] font-semibold uppercase tracking-wider text-cream/25">
              few players → big group
            </span>
          </div>

          {positions &&
            BOARD_GAMES.map((gm) => {
              const pos = positions.get(gm.id);
              if (!pos) return null;
              const active = isActive(gm);
              const isSel = selected?.id === gm.id;
              return (
                <button
                  key={gm.id}
                  type="button"
                  onClick={() => active && setSelected(gm)}
                  tabIndex={active ? 0 : -1}
                  aria-hidden={!active}
                  title={active ? `${gm.name} — ${gm.players} players · ${gm.time}` : undefined}
                  className="absolute -translate-x-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-center font-display uppercase leading-[1.03] tracking-tight transition-all duration-200"
                  style={{
                    left: `${pos.left}%`,
                    top: `${pos.top}%`,
                    fontSize: `${fontPx}px`,
                    color: active ? DIFFICULTY_COLOR[gm.difficulty] : "rgba(245,240,230,0.9)",
                    opacity: active ? 1 : 0.1,
                    pointerEvents: active ? "auto" : "none",
                    zIndex: isSel ? 30 : active ? 10 : 1,
                    background: isSel ? DIFFICULTY_COLOR[gm.difficulty] : "transparent",
                    transform: `translate(-50%, -50%) scale(${isSel ? 1.18 : 1})`,
                    boxShadow: isSel ? "0 2px 12px rgba(0,0,0,0.6)" : "none",
                    filter: isSel ? "none" : undefined,
                  }}
                >
                  {wrapName(gm.name).map((ln, i) => (
                    <span
                      key={i}
                      className="block whitespace-nowrap"
                      style={{ color: isSel ? "#0d0d0f" : undefined }}
                    >
                      {ln}
                    </span>
                  ))}
                </button>
              );
            })}

          {!positions && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-cream/40">
              Loading the map…
            </div>
          )}
        </div>
        ) : view === "spinner" ? (
          <GamesSpinner
            games={spinnerGames}
            selected={selected}
            onSettle={setSelected}
            onAsk={onAsk}
          />
        ) : (
          /* Colour-coded lists (default view) */
          <div className="mt-2 space-y-8">
            {DIFFICULTY_ORDER.filter((d) => diff === "all" || diff === d).map((d) => {
              const games = gamesByDifficulty(d).filter((gm) => !genresOff.has(gm.genre));
              if (games.length === 0) return null;
              return (
                <div key={d}>
                  <h3
                    className="mb-3 flex items-center gap-2 font-display text-xl uppercase tracking-wider"
                    style={{ color: DIFFICULTY_COLOR[d] }}
                  >
                    <span
                      className="inline-block h-3 w-3 rounded-full"
                      style={{ background: DIFFICULTY_COLOR[d] }}
                    />
                    {DIFFICULTY_LABEL[d]}
                    <span className="text-sm font-semibold text-cream/40">· {games.length}</span>
                  </h3>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {games.map((gm) => {
                      const isSel = selected?.id === gm.id;
                      return (
                        <button
                          key={gm.id}
                          type="button"
                          onClick={() => setSelected(gm)}
                          className="rounded-xl border bg-white/5 p-3 text-left transition hover:bg-white/10"
                          style={{
                            borderColor: isSel ? DIFFICULTY_COLOR[d] : "rgba(245,240,230,0.12)",
                            borderLeftWidth: 3,
                            borderLeftColor: DIFFICULTY_COLOR[d],
                          }}
                        >
                          <div className="font-display text-base uppercase leading-tight tracking-tight text-white">
                            {gm.name}
                          </div>
                          <div className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-cream/45">
                            {gm.players} · {gm.time}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* selected-game detail (spinner shows its own side panel) */}
        {view !== "spinner" && selected && (
          <GameDetail
            game={selected}
            onClose={() => setSelected(null)}
            onAsk={() => onAsk(selected.name)}
          />
        )}
      </div>
    </section>
  );
}

function GameDetail({
  game,
  onClose,
  onAsk,
  autoScroll = true,
  hideClose = false,
}: {
  game: BoardGame;
  onClose: () => void;
  onAsk: () => void;
  autoScroll?: boolean;
  hideClose?: boolean;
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
          <h3 className="font-display text-2xl leading-tight text-cream">{game.name}</h3>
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
  selected,
  onSettle,
  onAsk,
}: {
  games: BoardGame[];
  selected: BoardGame | null;
  onSettle: (g: BoardGame) => void;
  onAsk: (name: string) => void;
}) {
  const reelRef = useRef<HTMLDivElement | null>(null);
  const settleRef = useRef<number | undefined>(undefined);
  const [activeIdx, setActiveIdx] = useState(0);
  const ROW = 100;
  const H = 520;
  const pad = (H - ROW) / 2;

  // Colour anchors = the centre index of each difficulty block in the sorted
  // list. hueAt() lerps between them so the reel's colour BLENDS smoothly from
  // teal (easy) → gold (medium) → rust (hard), and a game sitting near a
  // boundary picks up a colour between the two ability levels.
  const anchors = useMemo(() => {
    const byDiff: Partial<Record<Difficulty, number[]>> = {};
    games.forEach((g, i) => {
      (byDiff[g.difficulty] ||= []).push(i);
    });
    return DIFFICULTY_ORDER.filter((d) => byDiff[d]?.length).map((d) => {
      const arr = byDiff[d]!;
      return {
        idx: arr.reduce((a, b) => a + b, 0) / arr.length,
        col: hexToRgb(DIFFICULTY_COLOR[d]),
      };
    });
  }, [games]);
  function hueAt(i: number): RGB {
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
  }

  // On mount and whenever the filtered/sorted list changes: snap to the top and
  // settle on the first game so the side panel is never empty.
  useEffect(() => {
    setActiveIdx(0);
    if (reelRef.current) reelRef.current.scrollTop = 0;
    if (games[0]) onSettle(games[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [games]);

  function onScroll() {
    const el = reelRef.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(games.length - 1, Math.round(el.scrollTop / ROW)));
    setActiveIdx(idx);
    window.clearTimeout(settleRef.current);
    settleRef.current = window.setTimeout(() => {
      if (games[idx]) onSettle(games[idx]);
    }, 130);
  }

  return (
    <div className="mt-2 flex flex-col gap-5 md:flex-row md:items-start">
      {/* the reel */}
      <div className="md:w-[45%]">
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
                  onClick={() => reelRef.current?.scrollTo({ top: i * ROW, behavior: "smooth" })}
                  className="flex w-full snap-center items-center gap-3 px-5 uppercase transition-all duration-150"
                  style={{
                    height: ROW,
                    background: fillCss,
                    transform: `scale(${isAct ? 1 : 0.94})`,
                  }}
                >
                  <span
                    className="flex-1 truncate text-center"
                    style={{
                      fontFamily: f.family,
                      fontSize: `${(isAct ? 38 : 26) * f.scale}px`,
                      lineHeight: 1,
                      color: nameCol,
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
          Spin the reel · tap a row to centre it
        </p>
      </div>

      {/* side info — the game the reel is resting on */}
      <div className="md:flex-1">
        {selected ? (
          <GameDetail
            game={selected}
            onClose={() => {}}
            onAsk={() => onAsk(selected.name)}
            autoScroll={false}
            hideClose
          />
        ) : (
          <div className="rounded-2xl border border-cream/10 bg-white/[0.02] p-6 text-sm text-cream/40">
            Spin the reel to a game to see its details.
          </div>
        )}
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
      <div className="mx-auto max-w-2xl rounded-2xl border border-cream/15 bg-white/5 p-6 sm:p-8">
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
