import Link from "next/link";
import type { Metadata } from "next";
import { DICE_GAMES, keepRuns } from "@/lib/diceGames";
import { Die3D } from "@/components/DiceGamesArt";

// =============================================================
// /dicegames — six dice games to play at the bar (founder, 6 Dec 2026)
// =============================================================
// The page the QR on the back of the DICE GAMES zine points at. Lists the
// games exactly as the zine does (both read lib/diceGames.ts), links to the
// printable zine at /dicegames-zine, and to the Poker Dice score card.
// =============================================================

export const metadata: Metadata = {
  title: "Dice games",
  description:
    "Six great dice games to play at No Dice, London Fields — Ship, Captain, Crew; Aces; Mafia; 21; + & −; and 3 or More. Rules for each, plus a mini zine to print.",
  alternates: { canonical: "/dicegames" },
};

export default function DiceGamesPage() {
  return (
    <main className="px-5 pb-24 pt-10 text-cream md:px-6 md:pt-16">
      {/* intro */}
      <section className="mx-auto max-w-3xl text-center">
        <div className="mb-4 flex items-end justify-center gap-3 text-cream">
          <Die3D n={5} top={1} side={3} size={52} tilt={-10} color="#F2EDE4" paper="#000" />
          <Die3D n={2} top={6} side={4} size={44} tilt={9} color="#DA1B33" paper="#000" />
        </div>
        <p className="mb-3 text-[11px] font-bold uppercase tracking-[0.28em] text-plonkPink">No Dice · London Fields</p>
        <h1 className="font-display text-[clamp(52px,13vw,104px)] uppercase leading-[0.9] tracking-[0.02em] text-cream">
          Dice games
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-cream/75 md:text-lg">
          Six great dice games and the rules to play them. Grab a table, grab some dice, and settle it once and for all.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/dicegames-zine"
            className="inline-block rounded-full bg-plonkPink px-8 py-4 text-sm font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
          >
            🖨 Print the mini zine
          </Link>
          <Link
            href="/pokerdice"
            className="inline-block rounded-full border border-cream/25 px-8 py-4 text-sm font-bold uppercase tracking-widest text-cream transition hover:bg-cream/10"
          >
            🎲 Poker Dice score card
          </Link>
        </div>

        {/* jump list */}
        <nav aria-label="The games" className="mt-8 flex flex-wrap justify-center gap-2">
          {DICE_GAMES.map((g) => (
            <a
              key={g.slug}
              href={`#${g.slug}`}
              className="rounded-full border border-cream/15 px-4 py-2 font-display text-lg uppercase tracking-[0.04em] text-cream/85 transition hover:border-plonkPink hover:text-cream"
            >
              {g.title}
            </a>
          ))}
        </nav>
      </section>

      {/* the games */}
      <section className="mx-auto mt-12 grid max-w-5xl gap-5 md:grid-cols-2">
        {DICE_GAMES.map((g, i) => (
          <article
            key={g.slug}
            id={g.slug}
            className="scroll-mt-24 rounded-2xl border border-cream/12 bg-white/[0.03] p-6 md:p-7"
          >
            <div className="flex items-center gap-4">
              <Die3D
                n={g.faces[0]}
                top={((g.faces[0] + 1) % 6) + 1}
                side={((g.faces[0] + 3) % 6) + 1}
                size={50}
                tilt={i % 2 ? 8 : -8}
                color="#F2EDE4"
                paper="#000"
              />
              <div className="min-w-0">
                <h2 className="font-display text-[clamp(34px,8vw,44px)] uppercase leading-[0.95] tracking-[0.02em] text-cream">
                  {g.title}
                </h2>
                <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.22em] text-plonkPink">{g.need}</p>
              </div>
            </div>
            <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-cream/80">
              {g.blocks.map((b, j) => (
                <p key={j}>
                  {b.lead && (
                    <span className="mr-1 font-display text-lg uppercase tracking-[0.05em] text-cream">{b.lead}:</span>
                  )}
                  {keepRuns(b.text)}
                </p>
              ))}
            </div>
          </article>
        ))}

        {/* bonus: Poker Dice, scored on your phone */}
        <article className="rounded-2xl border border-plonkPink/45 bg-plonkPink/[0.07] p-6 md:col-span-2 md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="flex items-center gap-4">
              <Die3D n={6} top={5} side={4} size={50} tilt={-6} color="#F2EDE4" paper="#000" />
              <div>
                <h2 className="font-display text-[clamp(34px,8vw,44px)] uppercase leading-[0.95] tracking-[0.02em] text-cream">
                  Plus: Poker Dice
                </h2>
                <p className="mt-1 max-w-md text-[15px] leading-relaxed text-cream/80">
                  The classic five-dice scoring game. Keep score on your phone — it adds up the bonuses for you, and it can even roll the dice.
                </p>
              </div>
            </div>
            <Link
              href="/pokerdice"
              className="inline-block rounded-full bg-plonkPink px-8 py-4 text-sm font-bold uppercase tracking-widest text-white transition hover:bg-plonkPink/90"
            >
              Open the score card
            </Link>
          </div>
        </article>
      </section>

      {/* print it */}
      <section className="mx-auto mt-14 max-w-xl border-t border-cream/10 pt-10 text-center">
        <h2 className="font-display text-4xl uppercase tracking-[0.02em] text-cream">Take the rules with you</h2>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-cream/70">
          All six games fit on one sheet of A4 that folds into a pocket-sized booklet — no stapler needed.
        </p>
        <Link
          href="/dicegames-zine"
          className="mt-6 inline-block rounded-full border border-cream/25 px-8 py-3 text-xs font-bold uppercase tracking-widest text-cream transition hover:bg-cream/10"
        >
          🖨 Print the mini zine
        </Link>
      </section>
    </main>
  );
}
