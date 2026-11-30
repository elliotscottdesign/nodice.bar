import Link from "next/link";
import AdminPageHeader from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { Hint } from "@/components/admin/InfoMode";

export const metadata = { title: "Site Content — No Dice Admin" };

const PAGES: { label: string; href: string; description: string; group: string }[] = [
  {
    group: "Marketing",
    label: "Home page",
    href: "/admin/content/home",
    description: "Hero headline, sub-copy, hero image, venue card blurbs.",
  },
  {
    group: "Marketing",
    label: "Hackney venue page",
    href: "/admin/content/venue/hackney",
    description: "Title, intro, body copy, hero image for /venue/hackney.",
  },
  {
    group: "Parties",
    label: "Parties — overview",
    href: "/admin/content/privatehire",
    description: "Headline + body for the Parties page (/parties).",
  },
  {
    group: "Parties",
    label: "Parties — Hackney",
    href: "/admin/content/privatehire/hackney",
    description: "Headline + body for /parties/hackney.",
  },
  {
    group: "Parties",
    label: "Xmas package builder ↗",
    href: "https://team.nodice.bar/ops?tab=xmas-packages",
    description:
      "Drinks, entertainment + info notes on the Xmas party builder — edited in the team hub (Office → Xmas Packages). Food is set in On A Roll. Scroller photos live under Galleries.",
  },
  {
    group: "Parties",
    label: "Kids party builder ↗",
    href: "https://team.nodice.bar/ops?tab=kids-packages",
    description:
      "Games, drinks + food on the kids-party builder — edited in the team hub (Office → Kids Party). Scroller photos live under Galleries.",
  },

  // ──────────────────────────────────────────────────────────────
  // New nav-bar pages (BAR / POOL / DEALS / EVENTS / PLONK / BOOK)
  // Each row matches a page_content `page` value seeded in the DB.
  // ──────────────────────────────────────────────────────────────
  {
    group: "Nav pages",
    label: "Bar",
    href: "/admin/content/info/bar",
    description:
      "Hero, menu CTA and drinks slider on /bar. Hero + drinks slider images live under Galleries.",
  },
  {
    group: "Nav pages",
    label: "Pool",
    href: "/admin/content/info/pool",
    description:
      "Hero and 'book a table' CTA on /pool. Hero slider images live under Galleries.",
  },
  {
    group: "Nav pages",
    label: "Ping Pong",
    href: "/admin/content/info/pingpong",
    description:
      "Hero and copy on /pingpong. Header image lives under Galleries ('hero.pingpong').",
  },
  {
    group: "Nav pages",
    label: "Bingo",
    href: "/admin/content/info/bingo",
    description:
      "Comedy & Bingo night on /comedybingo — edit the copy in place on the live page. Header + photo-slider images live under Galleries ('hero.bingo' / 'bingo.gallery').",
  },
  {
    group: "Nav pages",
    label: "Plonk (contact)",
    href: "/admin/content/info/plonk",
    description:
      "Contact details — email, phone, address, hours, Instagram — shown on /plonk.",
  },
  {
    group: "Nav pages",
    label: "Book Now landing",
    href: "/admin/content/info/book",
    description:
      "Hero copy and the four category cards (Tables / Pool / Parties / Golf) on /book.",
  },
  {
    group: "Info pages",
    label: "About",
    href: "/admin/content/info/about",
    description: "Copy on /about.",
  },
  {
    group: "Info pages",
    label: "Contact",
    href: "/admin/content/info/contact",
    description: "Copy on /contact.",
  },
  {
    group: "Info pages",
    label: "FAQs",
    href: "/admin/content/info/faqs",
    description: "Title + intro on /faqs.",
  },
  {
    group: "Info pages",
    label: "Snack Bar",
    href: "/admin/content/info/snackbar",
    description: "Copy on /snackbar.",
  },
  {
    group: "Info pages",
    label: "Terms",
    href: "/admin/content/info/terms",
    description: "Copy on /terms.",
  },
  {
    group: "Info pages",
    label: "Privacy",
    href: "/admin/content/info/privacy",
    description: "Copy on /privacy.",
  },
  {
    group: "Info pages",
    label: "Events",
    href: "/admin/content/info/events",
    description: "Event listings shown on /events. Add, edit, delete by venue.",
  },
  {
    group: "Info pages",
    label: "Deals",
    href: "/admin/content/info/deals",
    description: "Off-peak deals shown on /deals.",
  },
  {
    group: "Info pages",
    label: "Vouchers",
    href: "/admin/content/info/vouchers",
    description: "Copy + perk blurbs on /vouchers.",
  },

  {
    group: "Seasonal",
    label: "Christmas (/xmas)",
    href: "/admin/content/xmas",
    description:
      "The venue + festive-menu photo scrollers on the Christmas parties page. (Menu items & prices are edited in the team hub → 🎄 Xmas.)",
  },

  {
    group: "Media",
    label: "Galleries",
    href: "/admin/content/galleries",
    description: "Photo grids across the site — homepage features + press logos, about, venue galleries, Hackney events posters.",
  },

  {
    group: "Site-wide",
    label: "Header",
    href: "/admin/content/global/header",
    description: "Logo, nav links and the Book Now button — everything in the sticky top bar.",
  },
  {
    group: "Site-wide",
    label: "Footer",
    href: "/admin/content/global/footer",
    description: "Brand block, venue addresses, social links, copyright.",
  },
];

const GROUPS = ["Marketing", "Nav pages", "Parties", "Info pages", "Seasonal", "Media", "Site-wide"];

export default function ContentLandingPage() {
  return (
    <>
      <AdminPageHeader
        title="Site Content"
        description="Edit the text and images shown on the public site. Changes save to the database and appear on the live site within a minute of saving — no developer needed."
      />

      <div className="space-y-8">
        {GROUPS.map((g) => {
          const items = PAGES.filter((p) => p.group === g);
          return (
            <section key={g}>
              <h2 className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-plonkYellow">
                {g}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map((item) => {
                  const external = item.href.startsWith("http");
                  const cardClass =
                    "block rounded-2xl border border-cream/10 bg-ink/40 p-5 transition hover:border-plonkPink/60 hover:bg-cream/5";
                  const inner = (
                    <>
                      <p className="font-display text-lg">{item.label}</p>
                      <Hint>
                        <p className="mt-1 text-xs text-cream/60">
                          {item.description}
                        </p>
                      </Hint>
                    </>
                  );
                  // External (team-hub) editors open in a new tab; internal
                  // content pages use Next client navigation.
                  return external ? (
                    <a
                      key={item.href}
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cardClass}
                    >
                      {inner}
                    </a>
                  ) : (
                    <Link key={item.href} href={item.href} className={cardClass}>
                      {inner}
                    </Link>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <AdminCard>
        <Hint>
          <p className="px-5 py-4 text-xs text-cream/55">
            Don't see a page or field you need to edit? Add a row to the{" "}
            <code>page_content</code> table in Supabase (or message the dev) and
            it'll appear here.
          </p>
        </Hint>
      </AdminCard>
    </>
  );
}
