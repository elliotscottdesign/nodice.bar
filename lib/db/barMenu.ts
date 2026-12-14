"use client";

import { loadCalendarDeals, type CalendarDeal } from "@/lib/db/dealsCalendar";

// The public /bar page renders the live A4 menu (founder 29 Oct 2026): the
// drinks come from the print lane's `drinks-menu` edge function (its public
// `get` action resolves till prices server-side — bar_menu_items stays locked),
// the food comes from the kitchen's `menu` edge function (`getMenu`), and the
// day's deal + Happy Hour come from the events calendar. Everything is live, so
// a price change on the till or a new deal on the calendar shows here with no
// upload and no "publish" step.

const SUPA = "https://rntcujcpsozvuxvmlejv.supabase.co";

export type MenuItem = {
  name: string;
  desc: string;
  price: string;
  // A sub-heading row (e.g. "Draught") or a banner note — rendered without a
  // price, slightly set apart from priced items.
  note?: boolean;
  // A "house drink" — what's included when a deal says "a house drink" (founder
  // 29 Oct 2026). Marked with a 🏠 so people can see their deal options.
  house?: boolean;
};

// Which drinks count as "house" (deal-included). Founder's list: all draught
// pints, all wine + Prosecco, house single & mixer, draught cider, all softs
// and hot drinks.
function isHouseDrink(sectionId: string, mode: string, name: string): boolean {
  if (sectionId === "alcoholfree" || sectionId === "hotdrinks") return true;
  if (sectionId === "wine") return true;
  if (sectionId === "beers" && mode === "halfpint") return true; // draught pints
  if (sectionId === "cider" && /draught/i.test(name)) return true;
  if (/single\s*&?\s*(and)?\s*mix/i.test(name)) return true; // "single & mixer"
  return false;
}
export type MenuSection = { id: string; title: string; note: string; items: MenuItem[] };

function poundsFromPence(p: number | null | undefined): string {
  if (p == null) return "";
  const n = p / 100;
  return n % 1 === 0 ? `£${n}` : `£${n.toFixed(2)}`;
}
// Format a single price value off the menu. It can be a plain number ("7.5"),
// a word ("Varies"), or already a range ("4 / 7.5", "6/12"). £-prefix the
// numeric parts, leave words alone.
function fmtPrice(s: string | null | undefined): string {
  const t = (s ?? "").trim();
  if (!t) return "";
  if (/[a-z]/i.test(t)) return t; // "Varies", "MKT" etc.
  if (t.includes("/")) {
    return t
      .split("/")
      .map((p) => {
        const v = p.trim();
        return v ? `£${v}` : v;
      })
      .join(" / ");
  }
  return t.startsWith("£") ? t : `£${t}`;
}
// A two-price row (half/pint, glass/bottle) → "½ £4 · pt £7.5".
function fmtPair(a: string, aLabel: string, b: string, bLabel: string): string {
  const parts: string[] = [];
  if (a) parts.push(`${aLabel} ${fmtPrice(a)}`);
  if (b) parts.push(`${bLabel} ${fmtPrice(b)}`);
  return parts.join(" · ");
}

// Flatten one drinks section's blocks into a flat item list. Blocks come in a
// few shapes: a direct priced item ({name,desc,price}); a "list" block with
// `rows` priced by its `mode` (single / halfpint / glassbottle), optionally
// under a `subhead`; or a "banner" note ({text}).
function flattenBlocks(sectionId: string, blocks: any[]): MenuItem[] {
  const items: MenuItem[] = [];
  for (const b of blocks ?? []) {
    if (!b) continue;
    if (b.type === "banner") {
      if (b.text) items.push({ name: b.text, desc: "", price: "", note: true });
      continue;
    }
    if (Array.isArray(b.rows)) {
      if (b.subhead) items.push({ name: b.subhead, desc: "", price: "", note: true });
      for (const r of b.rows) {
        if (!r || !r.name) continue;
        let price = "";
        if (b.mode === "halfpint") price = fmtPair(r.half, "½", r.pint, "pt");
        else if (b.mode === "glassbottle") price = fmtPair(r.glass, "gls", r.bottle, "btl");
        else price = fmtPrice(r.price);
        const name = r.name.trim();
        items.push({
          name,
          desc: r.desc ?? "",
          price,
          house: isHouseDrink(sectionId, b.mode, name),
        });
      }
      continue;
    }
    if (b.name)
      items.push({
        name: b.name,
        desc: b.desc ?? "",
        price: fmtPrice(b.price),
        house: isHouseDrink(sectionId, "", b.name),
      });
  }
  return items;
}

async function callFn(fn: string, body: unknown): Promise<any> {
  // Public actions only — send just Content-Type. The functions are deployed
  // --no-verify-jwt, and adding an `apikey` header trips drinks-menu's CORS
  // preflight (its allow-list doesn't include it). Matches the On A Roll
  // client's own unauthenticated calls.
  const r = await fetch(`${SUPA}/functions/v1/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

// Pretty section name from an id like "alcoholfree" → "Alcohol Free".
function prettyId(id: string): string {
  return id
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export type BarMenu = {
  drinks: MenuSection[]; // in A4 reading order
  food: MenuSection[];
  todayDeal: CalendarDeal | null;
  happyHour: CalendarDeal | null;
};

// Games pricing + bar snacks are NOT hardcoded here: the drinks A4 feed already
// carries live `games`, `snacks` (and `merch`) sections in its a4.cols, so they
// flow through `drinks` above with the real till prices (Pool £6/£12 for
// 30/60min, Crazy Golf £7, Ping Pong/Darts/Board Games free, Crisps free, Nuts
// £1.5, etc.). Reading them live beats a static block that would drift from the
// till — so we deliberately render them straight from the feed.

// A dated pop-up section only belongs on today's menu. Dates are encoded either
// as a trailing YYYYMMDD in the id (popup-matthew-20260919) or a DD/MM in the
// name/id (Pop-up · 03/11). A section with no parseable date is a core/undated
// section (Rolls, Sides) and always shows. The `menu` feed carries no explicit
// service-date field, so this is the signal available.
function sectionOnToday(section: any, now: Date): boolean {
  const hay = `${section?.id ?? ""} ${section?.name ?? ""}`;
  const ymd = hay.match(/(20\d{2})(\d{2})(\d{2})/);
  if (ymd) {
    return (
      Number(ymd[1]) === now.getFullYear() &&
      Number(ymd[2]) === now.getMonth() + 1 &&
      Number(ymd[3]) === now.getDate()
    );
  }
  const dm = hay.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (dm) {
    return Number(dm[1]) === now.getDate() && Number(dm[2]) === now.getMonth() + 1;
  }
  return true; // undated → core section, always on
}

// Map the kitchen `menu` getMenu response into today's live food sections —
// archived sections/items dropped, dated pop-ups kept only on their day. Shared
// by the /bar page (loadBarMenu) and the dedicated /food page (loadFoodMenu).
function foodSectionsFrom(foodRes: any, now: Date): MenuSection[] {
  const food: MenuSection[] = [];
  for (const s of (foodRes?.sections ?? []) as any[]) {
    if (!s || s.archived) continue;
    if (!sectionOnToday(s, now)) continue;
    const items: MenuItem[] = (s.items ?? [])
      .filter((i: any) => i && !i.archived && i.name)
      .map((i: any) => ({
        name: i.name,
        desc: i.desc ?? "",
        price: poundsFromPence(i.sell_pence),
      }));
    if (items.length === 0) continue;
    food.push({ id: s.id, title: s.name || prettyId(s.id), note: "", items });
  }
  return food;
}

export async function loadBarMenu(): Promise<BarMenu> {
  const todayWd = (new Date().getDay() + 6) % 7;

  const [drinksRes, foodRes, deals] = await Promise.all([
    callFn("drinks-menu", { action: "get", slug: "drinks" }).catch(() => null),
    callFn("menu", { action: "getMenu" }).catch(() => null),
    loadCalendarDeals().catch(() => ({ dayDeals: [], happyHour: null })),
  ]);

  // ----- Drinks: the `extra` sections, ordered by the A4 column layout -----
  const drinks: MenuSection[] = [];
  const data = drinksRes?.data;
  if (data?.extra) {
    const byId = new Map<string, any>();
    for (const s of data.extra as any[]) byId.set(s.id, s);
    // a4.cols is [[col1 ids], [col2 ids], …] — the sections that make up the
    // actual drinks menu, in reading order. Only these render; the zine's
    // extra pages (deal cover, "how to order", one-off deal sections) are left
    // out so the bar menu stays the drinks list.
    const order: string[] = [];
    for (const col of (data.a4?.cols ?? []) as string[][]) order.push(...col);
    for (const id of order) {
      const s = byId.get(id);
      if (!s) continue;
      const items = flattenBlocks(id, s.blocks ?? []);
      // Drop a section that would render as a bare heading (no items, no note).
      if (items.length === 0 && !s.deal) continue;
      drinks.push({
        id,
        title: s.title || prettyId(id),
        note: s.deal || "",
        items,
      });
    }
  }

  // ----- Food: today's live offering only (shared with the /food page) -----
  const food = foodSectionsFrom(foodRes, new Date());

  const todayDeal =
    deals.dayDeals.find((d) => d.weekday === todayWd) ?? null;

  return { drinks, food, todayDeal, happyHour: deals.happyHour };
}

// The dedicated /food page: just the live kitchen menu (no drinks/deals), via
// the same `menu` getMenu feed + the shared section mapping above.
export async function loadFoodMenu(): Promise<MenuSection[]> {
  const foodRes = await callFn("menu", { action: "getMenu" }).catch(() => null);
  return foodSectionsFrom(foodRes, new Date());
}

// ── Christmas menu ───────────────────────────────────────────────────────────
// The SAME live doc the kitchen edits in the On A Roll back end (🎄 Xmas tab)
// and that the /xmas page renders — fetched here so the /bar page can show the
// festive packages + à-la-carte under the kitchen menu, in the bar's own style.
// Prices aren't stored: they're derived from each item's cost ÷ target food %
// (unless a sell override is set), mirroring app/(public)/xmas/page.tsx exactly.
const xnum = (v: unknown) => {
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : 0;
};
const xgcost = (g: any) =>
  xnum(g?.packSize) > 0 && g?.packPrice !== "" && g?.packPrice != null && g?.qtyUsed !== "" && g?.qtyUsed != null
    ? (xnum(g.packPrice) / xnum(g.packSize)) * xnum(g.qtyUsed)
    : xnum(g?.cost);
const xitemCost = (it: any) => (it?.ingredients || []).reduce((s: number, g: any) => s + xgcost(g), 0);
const xtargetPct = (it: any, settings: any) => xnum(settings?.targetFoodPct) || xnum(it?.targetPct) || 0.3;
const xsellOf = (it: any, settings: any) =>
  it?.sellOverride !== "" && it?.sellOverride != null
    ? xnum(it.sellOverride)
    : xtargetPct(it, settings) > 0
      ? xitemCost(it) / xtargetPct(it, settings)
      : 0;
const xgbp = (n: number) => "£" + (n % 1 === 0 ? n.toFixed(0) : n.toFixed(2));

export async function loadXmasMenu(): Promise<MenuSection[]> {
  const res = await callFn("menu", { action: "getXmasMenu" }).catch(() => null);
  const doc = res?.doc;
  if (!doc) return [];

  const settings = doc.settings ?? { targetFoodPct: 0.3 };
  const items: any[] = Array.isArray(doc.items) ? doc.items : [];
  const byId: Record<string, any> = Object.fromEntries(items.map((it) => [it.id, it]));

  const sections: MenuSection[] = [];

  const packages = (Array.isArray(doc.packages) ? doc.packages : [])
    .filter((p: any) => p?.name)
    .map((p: any) => {
      const included = (p.items || []).map((x: any) => byId[x.itemId]?.name).filter(Boolean);
      const desc = [p.blurb || "", included.join(" · ")].filter(Boolean).join(" — ");
      return {
        name: p.name,
        desc,
        price: `${xgbp(xnum(p.pricePerHead))} /head`,
      } as MenuItem;
    });
  if (packages.length > 0) {
    sections.push({
      id: "xmas-packages",
      title: "Party Packages",
      note: "Per head · minimum numbers may apply",
      items: packages,
    });
  }

  const alacarte = items
    .filter((it) => it?.name)
    .map((it) => ({
      name: it.name,
      desc: it.desc || "",
      price: `${xgbp(xsellOf(it, settings))} ${xnum(it.portion) === 0 ? "to share" : "/head"}`,
    }) as MenuItem);
  if (alacarte.length > 0) {
    sections.push({
      id: "xmas-alacarte",
      title: "By The Item",
      note: "Festive sharing plates",
      items: alacarte,
    });
  }

  return sections;
}
