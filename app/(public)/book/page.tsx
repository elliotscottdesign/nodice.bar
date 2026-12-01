"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useContent, useImage } from "@/lib/content";
import { loadUpcomingEventsByCategory } from "@/lib/db/eventsPlatform";

// /book — the bookings landing. Four cards (Tables / Pool / Parties /
// Golf) per founder brief. Now CMS-driven: every label, blurb, image
// and link is editable from /admin/content/info/book.
//
// Hardcoded fallbacks below mirror the seeded values so the page
// renders immediately even on a fresh DB. The useContent hook returns
// the DB value when present and the fallback otherwise.

const FALLBACK_CARDS = [
  {
    id: "tables",
    name: "Tables",
    tagline: "Dinner · Drinks · Groups",
    blurb: "Reserve a table for dinner, drinks or a group of friends. Hackney only.",
    image: "",
    // Tables go to the bar-table reservation flow, NOT the legacy
    // /book/hackney golf-only catalogue inherited from the fork.
    href: "/book/table",
  },
  {
    id: "pool",
    name: "Pool Tables",
    tagline: "American 7ft · Hourly",
    blurb: "Book a pool table for an hour or for the whole evening.",
    image: "",
    href: "/book/pool",
  },
  {
    id: "tournament",
    name: "Pool Tournament",
    tagline: "Team entry · Pay in advance",
    blurb: "Register your team for the next No Dice pool tournament. Spots reserved on payment.",
    image: "",
    // Tournament sign-up lives inline on /pool now — link straight
    // to the schedule section instead of the retired standalone form.
    href: "/pool#tournaments",
  },
  // Comedy Bingo card pulled 19 Oct 2026 — the /comedybingo page is hidden
  // pre-launch (redirects to home), so nothing should link to it yet. To
  // re-add at launch, restore the card here (id "comedybingo", href
  // "/comedybingo", pink hero.bingo image) — see git history for the full
  // object. It should sit right after Pool Tournament, before Parties.
  {
    id: "special",
    name: "Special Events",
    tagline: "Fundraisers · Comps · One-offs",
    blurb:
      "Charity fundraisers, one-off competitions and limited nights, grab a ticket before they sell out.",
    image: "",
    // Leads to the current special-events page (the Macmillan 12-hour pool
    // marathon). Repoint via /admin/content/info/book → book.special.href when
    // the next special takes over.
    href: "/macmillan",
  },
  {
    id: "parties",
    name: "Party Inquiries",
    tagline: "Private hire · Groups of 10+",
    blurb: "Birthdays, leaving dos, brand activations, whole-venue or arch-end hires.",
    image: "",
    href: "/parties",
  },
  // Mini Golf restored 2026-07-19: the standalone plonkgolf.co.uk site
  // is still being finished, so tee times are being sold on nodice.bar
  // via the interim /book/hackney flow until then. When plonkgolf.co.uk
  // launches, admin can repoint this card's href in /admin/content/info/book.
  {
    id: "minigolf",
    name: "No Dice Crazy Golf",
    tagline: "Crazy golf · 9 holes · London Fields",
    blurb: "A Polynesian-themed crazy golf course, next door to the bar. Book a tee time.",
    // Same fallback image the /minigolf hero uses so the card matches
    // the landing page visually. Founder can override per-card via the
    // CMS ("book.minigolf.image") without touching this file.
    image: "https://rntcujcpsozvuxvmlejv.supabase.co/storage/v1/object/public/media/page/1781610983789-golf-rsaterized-300x-colour.png",
    href: "/book/hackney",
  },
  {
    id: "contact",
    name: "Get in touch",
    tagline: "Anything else · We're here",
    blurb: "Question, special request, or something we don't have a card for? Drop us a line.",
    image: "",
    href: "/contact",
  },
] as const;

// External links open in a new tab. We classify any href starting with
// http(s) as external so the admin can rewire the Golf card to an
// internal page later without code changes.
function isExternal(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

export default function BookPage() {
  const heroEyebrow = useContent("book.hero_eyebrow", "Bookings");
  const heroTitle = useContent("book.hero_title", "Book Now");
  const heroIntro = useContent(
    "book.hero_intro",
    "Pick your booking, table, pool or party.",
  );

  // Per-card hooks. Each card's five fields (name/tagline/blurb/image/
  // href) read from page_content. To add a fifth card later, add a new
  // entry to FALLBACK_CARDS, seed the matching rows in page_content,
  // and bump the prefix in the loop below.
  const cards = FALLBACK_CARDS.map((c) => ({
    id: c.id,
    name: useContent(`book.${c.id}.name`, c.name),
    tagline: useContent(`book.${c.id}.tagline`, c.tagline),
    blurb: useContent(`book.${c.id}.blurb`, c.blurb),
    image: useImage(`book.${c.id}.image`, c.image),
    href: useContent(`book.${c.id}.href`, c.href),
  }));

  // The Special Events card is a live teaser: its image is the NEXT upcoming
  // special event's poster, and it always links to the public events calendar
  // (/events) rather than one fixed special. Falls back to the CMS image when
  // there's no upcoming special, so the card is never broken.
  const [specialPoster, setSpecialPoster] = useState("");
  useEffect(() => {
    let alive = true;
    loadUpcomingEventsByCategory("special_event")
      .then((evs) => {
        const next = evs.find((e) => e.poster_url);
        if (alive && next?.poster_url) setSpecialPoster(next.poster_url);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  return (
    <main>
      <section className="px-6 pt-16 pb-8 text-center">
        <div className="mb-4 text-xs font-bold uppercase tracking-[0.3em] text-plonkPink">
          {heroEyebrow}
        </div>
        <h1 className="font-display text-5xl uppercase tracking-wider sm:text-6xl">
          {heroTitle}
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base text-cream/75">
          {heroIntro}
        </p>
      </section>

      <section className="px-6 pb-24">
        <div className="mx-auto grid max-w-5xl gap-4 sm:grid-cols-2">
          {cards.map((c) => {
            // Special Events card: live poster of the next special + link to
            // the calendar. Every other card is unchanged.
            const cardImage =
              c.id === "special" ? specialPoster || c.image : c.image;
            const cardHref = c.id === "special" ? "/events" : c.href;
            const inner = (
              <>
                <div className="relative aspect-[3/2] w-full overflow-hidden bg-ink/40">
                  {/* Skip <Image> when src is empty — Next/Image with an
                      empty string renders the broken-icon glyph. Founder
                      can upload card art via admin → Book Now landing. */}
                  {cardImage ? (
                    <Image
                      src={cardImage}
                      alt={c.name}
                      fill
                      sizes="(min-width: 640px) 50vw, 100vw"
                      className="object-cover transition duration-500 group-hover:scale-105"
                      unoptimized={cardImage.startsWith("http")}
                    />
                  ) : null}
                </div>
                <div className="p-6">
                  <div className="text-[10px] font-bold uppercase tracking-[0.28em] text-plonkPink">
                    {c.tagline}
                  </div>
                  <div className="mt-2 font-display text-3xl uppercase tracking-wider">
                    {c.name}
                  </div>
                  <div className="mt-3 text-sm text-cream/75">{c.blurb}</div>
                </div>
              </>
            );
            const className =
              "group block overflow-hidden rounded-2xl border border-cream/10 transition hover:border-cream/30";
            return isExternal(cardHref) ? (
              <a
                key={c.id}
                href={cardHref}
                target="_blank"
                rel="noopener noreferrer"
                className={className}
              >
                {inner}
              </a>
            ) : (
              <Link key={c.id} href={cardHref} className={className}>
                {inner}
              </Link>
            );
          })}
        </div>
      </section>
    </main>
  );
}
