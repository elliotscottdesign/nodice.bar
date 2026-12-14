"use client";

import PageHero from "@/components/PageHero";
import MediaStrip from "@/components/MediaStrip";
import EditableText from "@/components/EditableText";
import { useContent } from "@/lib/content";

// /arcades — the machines we have and the games on the multi-game cabinets
// (founder, 14 Dec 2026). Every bit of copy is CMS-editable, and the photo
// strip is driven by the `arcades.gallery` gallery so the founder can upload
// pictures in admin later; until then it shows placeholder tiles.

const YELLOW = "#E8C547";

// The machine types we have — editable per card. Photos go in the gallery
// above; this is the "what you'll find" breakdown.
const MACHINES = [
  {
    id: "pinball",
    name: "Pinball",
    blurb: "Real tables with real flippers — chase the high score between rounds.",
  },
  {
    id: "multicade",
    name: "Retro multi-game cabinets",
    blurb: "Hundreds of arcade classics in one cabinet. The full line-up is below.",
  },
  {
    id: "shooters",
    name: "Shoot-'em-ups",
    blurb: "Light-gun and scrolling shooters — grab a partner and clear the screen.",
  },
  {
    id: "foosball",
    name: "Foosball",
    blurb: "Table football for two or four. Winner stays on.",
  },
  {
    id: "skeeball",
    name: "Skee-ball",
    blurb: "Roll for the top ring. Harder than it looks after a pint.",
  },
];

// A rotating library of classics on the multicade. Seeded with widely-known
// titles; the founder can edit the list in admin (arcades.multicade_list).
const MULTICADE_FALLBACK = [
  "Pac-Man",
  "Ms. Pac-Man",
  "Galaga",
  "Donkey Kong",
  "Space Invaders",
  "Frogger",
  "Dig Dug",
  "Street Fighter II",
  "Mortal Kombat",
  "Metal Slug",
  "Bubble Bobble",
  "1942",
].join("\n");

export default function ArcadesPage() {
  const eyebrow = useContent("arcades.eyebrow", "Press start");
  const title = useContent("arcades.title", "Arcades");
  const intro = useContent(
    "arcades.intro",
    "Pinball, retro multi-game cabinets, shoot-'em-ups, foosball and skee-ball — scattered through the bar. Buy tokens at the bar and play between rounds.",
  );

  const multicadeRaw = useContent("arcades.multicade_list", MULTICADE_FALLBACK);
  const multicade = multicadeRaw
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <main>
      <PageHero
        eyebrow={eyebrow}
        title={title}
        intro={intro}
        image={[""]}
        eyebrowKey="arcades.eyebrow"
        titleKey="arcades.title"
        introKey="arcades.intro"
        sliderKey="hero.arcades"
      />

      {/* Photo strip — founder uploads to the arcades.gallery gallery in
          admin; placeholder tiles show until then. */}
      <MediaStrip
        galleryKey="arcades.gallery"
        heading="On the floor"
        intro="A look at the machines — swipe through."
        headingKey="arcades.gallery_heading"
        introKey="arcades.gallery_intro"
        blankLabel="Arcade photo"
        aspect="4 / 3"
        blankCount={5}
      />

      {/* What you'll find — machine types */}
      <section className="px-6 pb-8 pt-12">
        <div className="mx-auto max-w-5xl">
          <h2
            className="mb-6 font-display text-3xl uppercase tracking-wider"
            style={{ color: YELLOW }}
          >
            What you'll find
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {MACHINES.map((m) => (
              <div
                key={m.id}
                className="rounded-xl border border-cream/15 bg-white/5 p-5"
              >
                <EditableText
                  as="h3"
                  k={`arcades.machine.${m.id}.name`}
                  fallback={m.name}
                  className="font-display text-xl text-cream"
                />
                <EditableText
                  as="p"
                  k={`arcades.machine.${m.id}.blurb`}
                  fallback={m.blurb}
                  multiline
                  className="mt-2 block text-sm leading-snug text-cream/70"
                />
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* On the multi-game cabinets */}
      <section className="px-6 pb-20 pt-4">
        <div className="mx-auto max-w-5xl">
          <h2
            className="mb-1 font-display text-3xl uppercase tracking-wider"
            style={{ color: YELLOW }}
          >
            On the multi-game cabinets
          </h2>
          <p className="mb-6 text-sm text-cream/55">
            A rotating library of arcade classics. A few you'll find in the
            cabinets:
          </p>
          <div className="flex flex-wrap gap-2.5">
            {multicade.map((g) => (
              <span
                key={g}
                className="rounded-full border border-cream/20 bg-white/5 px-4 py-2 text-sm text-cream/85"
              >
                {g}
              </span>
            ))}
          </div>
          <p className="mt-6 text-xs text-cream/40">
            …and plenty more. The line-up changes — come and see what's plugged
            in.
          </p>
        </div>
      </section>
    </main>
  );
}
