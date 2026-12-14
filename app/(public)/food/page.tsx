"use client";

import { useEffect, useState } from "react";
import PageHero from "@/components/PageHero";
import XmasMenuTab from "@/components/XmasMenuTab";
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
  // The festive menu sits below the core menu and draws down on click. Its
  // content comes from the same Christmas-menu source as /parties (the shared
  // XmasMenuTab), so there's never a second place to update it. Mounted only
  // once opened, so the food page stays light when nobody expands it.
  const [xmasOpen, setXmasOpen] = useState(false);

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

      <section className="px-6 pb-10 pt-14">
        <div className="mx-auto max-w-5xl">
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

      {/* Christmas menu — draws down below the core menu, same source as the
          /parties festive menu (shared XmasMenuTab), mounted only on open. */}
      <section className="px-6 pb-20">
        <div className="mx-auto max-w-5xl">
          <details
            open={xmasOpen}
            onToggle={(e) => setXmasOpen((e.currentTarget as HTMLDetailsElement).open)}
            className="group overflow-hidden rounded-xl border border-cream/15 bg-white/5"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-3">
                <span
                  className="font-display text-2xl uppercase tracking-wider sm:text-3xl"
                  style={{ color: MENU_YELLOW }}
                >
                  🎄 Christmas menu
                </span>
                <span className="hidden text-sm text-cream/55 sm:inline">
                  Our festive spread — packages &amp; à la carte
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-cream/45">
                  {xmasOpen ? "Hide" : "View"}
                </span>
                <span className="text-lg text-cream/50 transition-transform group-open:rotate-90">
                  ▸
                </span>
              </span>
            </summary>
            <div className="border-t border-cream/10">
              {xmasOpen && <XmasMenuTab />}
            </div>
          </details>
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
