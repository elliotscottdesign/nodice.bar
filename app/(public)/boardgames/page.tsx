"use client";

import { useEffect, useRef, useState } from "react";
import PageHero from "@/components/PageHero";
import { useContent } from "@/lib/content";
import {
  DIFFICULTY_ORDER,
  DIFFICULTY_LABEL,
  DIFFICULTY_BLURB,
  gamesByDifficulty,
  type BoardGame,
} from "@/lib/boardGames";

// /boardgames — the games on our shelves, split Easy / Medium / Hard, each with
// a rules link, plus a "Don't know the rules?" helper: pick a game, ask by
// typing or voice, Claude answers (boardgame-rules edge function). Founder 14
// Dec 2026.

const SUPA = "https://rntcujcpsozvuxvmlejv.supabase.co";
const YELLOW = "#E8C547";

export default function BoardGamesPage() {
  const eyebrow = useContent("boardgames.eyebrow", "Pull up a chair");
  const title = useContent("boardgames.title", "Board Games");
  const intro = useContent(
    "boardgames.intro",
    "Dozens of games on the shelves — grab one at the bar. Don't know the rules? Ask our helper: pick a game and ask away, by typing or by voice. The full list is below.",
  );

  const [game, setGame] = useState("");
  const questionRef = useRef<HTMLTextAreaElement>(null);

  // Tap "Ask the rules helper" on a card → preselect that game, reveal and
  // scroll the helper into view (block:center + rAF per the house UX rule).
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

      <section className="px-6 pb-20 pt-4">
        <div className="mx-auto max-w-5xl">
          <h2
            className="mb-5 font-display text-2xl uppercase tracking-wider sm:text-3xl"
            style={{ color: YELLOW }}
          >
            All our games
          </h2>
          {DIFFICULTY_ORDER.map((d, i) => {
            const games = gamesByDifficulty(d);
            if (games.length === 0) return null;
            return (
              <details
                key={d}
                open={i === 0}
                className="group mb-4 overflow-hidden rounded-xl border border-cream/15 bg-white/5"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
                  <span className="flex flex-col sm:flex-row sm:items-baseline sm:gap-3">
                    <span
                      className="font-display text-2xl uppercase tracking-wider sm:text-3xl"
                      style={{ color: YELLOW }}
                    >
                      {DIFFICULTY_LABEL[d]}
                    </span>
                    <span className="text-sm text-cream/55">{DIFFICULTY_BLURB[d]}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <span className="text-xs font-semibold uppercase tracking-wider text-cream/45">
                      {games.length} games
                    </span>
                    <span className="text-lg text-cream/50 transition-transform group-open:rotate-90">
                      ▸
                    </span>
                  </span>
                </summary>
                <div className="grid grid-cols-1 gap-4 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3">
                  {games.map((gm) => (
                    <GameCard key={gm.id} game={gm} onAsk={() => askAbout(gm.name)} />
                  ))}
                </div>
              </details>
            );
          })}
        </div>
      </section>
    </main>
  );
}

function GameCard({ game, onAsk }: { game: BoardGame; onAsk: () => void }) {
  return (
    <div className="flex flex-col rounded-xl border border-cream/15 bg-white/5 p-4">
      <h3 className="font-display text-xl leading-tight text-cream">{game.name}</h3>
      <p className="mt-1 text-xs font-semibold uppercase tracking-wider text-cream/45">
        {game.players} players · {game.time}
      </p>
      <p className="mt-2 text-sm leading-snug text-cream/70">{game.blurb}</p>

      {/* What's in the box — click to open the checklist, so a customer can
          check nothing's missing and staff can check a returned box. */}
      {game.components.length > 0 && (
        <details className="group mt-3 border-t border-cream/10 pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between text-sm font-semibold text-cream/70 hover:text-cream [&::-webkit-details-marker]:hidden">
            <span>📦 What's in the box</span>
            <span className="text-xs text-cream/45 transition-transform group-open:rotate-90">
              ▸
            </span>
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
            Counts can vary by edition — give us a shout at the bar if something's
            missing.
          </p>
        </details>
      )}

      <div className="mt-3 flex items-center gap-4 text-sm">
        <a
          href={game.rulesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold underline hover:text-cream"
          style={{ color: YELLOW }}
        >
          Rules ↗
        </a>
        <button
          type="button"
          onClick={onAsk}
          className="font-semibold text-cream/70 hover:text-cream"
        >
          🎲 Ask the helper
        </button>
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
  const [readAloud, setReadAloud] = useState(false);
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

  function speak(text: string) {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-GB";
    window.speechSynthesis.speak(u);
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
        body: JSON.stringify({ game: g, question: q }),
      });
      const data = await r.json();
      if (!r.ok || data?.error) {
        setErr(data?.error || "Something went wrong — try again in a moment.");
      } else {
        // Strip any markdown bold/italic markers — we render plain text.
        const clean = String(data.answer || "").replace(/\*\*|__/g, "");
        setAnswer(clean);
        if (readAloud && clean) speak(clean);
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
          🎲 Don't know the rules?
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
        <div className="mt-1.5 flex items-stretch gap-2">
          <textarea
            ref={questionRef}
            value={question}
            onChange={(e) => setQuestion(e.target.value.slice(0, 500))}
            rows={3}
            placeholder="e.g. How does the robber work? What happens on a tie?"
            className="w-full resize-y rounded-lg border border-cream/20 bg-white/5 px-3 py-3 text-base text-cream placeholder:text-cream/35 focus:border-plonkYellow focus:outline-none"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={toggleListening}
              aria-label={listening ? "Stop listening" : "Ask by voice"}
              className={`shrink-0 self-start rounded-lg border px-3 py-3 text-xl ${
                listening
                  ? "animate-pulse border-red-400 bg-red-400/20"
                  : "border-cream/20 bg-white/5 hover:border-plonkYellow"
              }`}
            >
              🎤
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={ask}
            disabled={loading}
            className="rounded-full bg-plonkYellow px-6 py-3 font-display text-lg uppercase tracking-wide text-forest transition hover:brightness-110 disabled:opacity-60"
          >
            {loading ? "Thinking…" : "Ask"}
          </button>
          <label className="flex items-center gap-2 text-sm text-cream/70">
            <input
              type="checkbox"
              checked={readAloud}
              onChange={(e) => setReadAloud(e.target.checked)}
              className="h-4 w-4 accent-plonkYellow"
            />
            🔊 Read the answer aloud
          </label>
        </div>

        {err && <p className="mt-4 text-sm text-red-300">{err}</p>}

        {answer && (
          <div
            ref={answerRef}
            className="scroll-mt-24 mt-6 whitespace-pre-wrap rounded-xl border border-cream/15 bg-white/5 p-5 text-[15px] leading-relaxed text-cream/90"
          >
            {answer}
            <div className="mt-4 flex gap-4 text-sm">
              <button
                type="button"
                onClick={() => speak(answer)}
                className="font-semibold text-cream/60 hover:text-cream"
              >
                🔊 Read aloud
              </button>
              <button
                type="button"
                onClick={() => {
                  if (window.speechSynthesis) window.speechSynthesis.cancel();
                }}
                className="font-semibold text-cream/60 hover:text-cream"
              >
                ⏹ Stop
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
