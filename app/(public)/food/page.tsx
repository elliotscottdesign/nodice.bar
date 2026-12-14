"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PageHero from "@/components/PageHero";
import { useContent } from "@/lib/content";
import { loadFoodMenu, type MenuSection } from "@/lib/db/barMenu";

// /food — the LIVE kitchen menu (On A Roll) on its own page (founder 14 Dec
// 2026). Same live `menu` feed the /bar page uses, food only — a price change
// or a new item on the till shows here with no upload and no publish step. The
// header photo + title/intro are CMS-managed (hero.food gallery + food.* keys).

const MENU_YELLOW = "#E8C547";
// Fallback hero until the founder uploads to the hero.food gallery in admin.
const HERO_FALLBACK =
  "https://rntcujcpsozvuxvmlejv.supabase.co/storage/v1/object/public/media/library/1781565605067-food-night-burger.jpg";

export default function FoodPage() {
  const eyebrow = useContent("food.eyebrow", "The Kitchen");
  const title = useContent("food.title", "On A Roll");
  const intro = useContent(
    "food.intro",
    "Our kitchen menu — fresh rolls and proper sides, cooked to order. Live from the pass, so what you see is what's on today.",
  );

  const [food, setFood] = useState<MenuSection[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    loadFoodMenu()
      .then((f) => {
        if (!alive) return;
        setFood(f);
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main>
      <PageHero
        eyebrow={eyebrow}
        title={title}
        intro={intro}
        image={[HERO_FALLBACK]}
        eyebrowKey="food.eyebrow"
        titleKey="food.title"
        introKey="food.intro"
        sliderKey="hero.food"
      />

      <section className="px-6 pb-20 pt-14">
        <div className="mx-auto max-w-5xl">
          {/* Cross-link to the festive menu */}
          <div className="mb-10 flex justify-center">
            <Link
              href="/xmas"
              className="inline-flex items-center gap-2 rounded-full border-2 px-6 py-3 font-display text-lg uppercase tracking-wide transition hover:bg-plonkYellow hover:text-forest"
              style={{ color: MENU_YELLOW, borderColor: MENU_YELLOW }}
            >
              🎄 See our Christmas menu
            </Link>
          </div>

          {loading ? (
            <p className="py-16 text-center text-sm text-cream/55">
              Loading the menu…
            </p>
          ) : !food || food.length === 0 ? (
            <p className="py-16 text-center text-sm text-cream/55">
              Menu's having a moment. Try again in a sec.
            </p>
          ) : (
            <div className="gap-x-10 sm:columns-2 [&>*]:mb-8 [&>*]:break-inside-avoid">
              {food.map((s) => (
                <SectionBlock key={s.id} section={s} />
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

// One menu section: a yellow title, an optional note, then its items.
// (Mirrors the /bar page's SectionBlock — kept local so the food page is
// self-contained and can't be broken by a drinks-side change.)
function SectionBlock({ section }: { section: MenuSection }) {
  return (
    <div>
      <h3
        className="font-display text-xl uppercase tracking-wide"
        style={{ color: MENU_YELLOW }}
      >
        {section.title}
      </h3>
      {section.note && (
        <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wider text-cream/55">
          {section.note}
        </p>
      )}
      <ul className="mt-3 space-y-3">
        {section.items.map((it, i) =>
          it.note ? (
            <li
              key={`${it.name}-${i}`}
              className="pt-1 text-[11px] font-bold uppercase tracking-wider text-cream/50"
            >
              {it.name}
            </li>
          ) : (
            <li key={`${it.name}-${i}`}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="font-semibold text-cream">{it.name}</span>
                {it.price && (
                  <span className="shrink-0 font-semibold tabular-nums text-cream/85">
                    {it.price}
                  </span>
                )}
              </div>
              {it.desc && (
                <p className="mt-0.5 text-xs leading-snug text-cream/55">
                  {it.desc}
                </p>
              )}
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
