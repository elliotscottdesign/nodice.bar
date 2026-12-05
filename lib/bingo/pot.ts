// =============================================================
// Public "receipt bingo" pot/ticket feed — big-screen hype numbers.
// =============================================================
// Reads a CORS-open, no-apikey public summary of tonight's receipt-bingo
// takings, exactly like the live customer menus (/bar, /deals) read their
// drinks feed: a plain POST, Content-Type only, no `apikey` header (adding one
// trips the function's CORS preflight). The TILL session owns the endpoint and
// its shape; this client degrades to null on any error / non-bingo-night so the
// board always renders without it.
//
// Contract (from the TILL session):
//   POST /functions/v1/till   body { action: "bingoPot" }
//   On a bingo night (operating day, before 8am counts as the night before):
//     { ok, bingoNight: true, label, name, sessions, charity,
//       potPence, raisedPence, capped, cardsInPlay }
//   Otherwise: { ok, bingoNight: false }  → hide the live numbers entirely.
//   charity:true → show raisedPence ("raised for the cause"), not a pot.
//   NEVER render potPence as a %, just the growing £ figure.
//
// PRIVACY: these numbers reveal how busy the night is, a private signal — the
// page only ever fetches + shows them in in-venue screen mode (?screen=1).
//
// Override the endpoint at build time with NEXT_PUBLIC_BINGO_POT_FEED if needed.

const POT_FEED =
  process.env.NEXT_PUBLIC_BINGO_POT_FEED ||
  "https://rntcujcpsozvuxvmlejv.supabase.co/functions/v1/till";

// The bar caps the pot it puts up at £200 (founder). The feed already caps it
// (and flags `capped`), but we clamp the DISPLAYED figure here too so a feed
// glitch can never show more than the real ceiling.
export const POT_CAP_PENCE = 20000;

export type BingoPot = {
  charity: boolean; // charity night → show raisedPence, not a pot
  potPence: number; // growing cash pot in pence (bar top-ups + stakes), capped
  raisedPence: number; // raised for the cause (charity nights)
  cardsInPlay: number; // bingo cards entered tonight
  capped: boolean; // true once the pot hit its ceiling
  label: string; // night label, e.g. the event name (optional display)
};

const clampPence = (n: unknown) =>
  Number.isFinite(Number(n)) ? Math.min(Math.max(0, Math.round(Number(n))), POT_CAP_PENCE) : 0;
const posInt = (n: unknown) =>
  Number.isFinite(Number(n)) ? Math.max(0, Math.round(Number(n))) : 0;

// Returns the live pot summary, or null when it's not a bingo night, the feed
// isn't live yet, or it errored. Never throws — the caller hides the live block
// and shows the board regardless.
export async function loadBingoPot(): Promise<BingoPot | null> {
  try {
    const res = await fetch(POT_FEED, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "bingoPot" }),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.ok !== true || data.bingoNight !== true) return null;

    return {
      charity: !!data.charity,
      potPence: clampPence(data.potPence),
      raisedPence: clampPence(data.raisedPence),
      cardsInPlay: posInt(data.cardsInPlay),
      capped: !!data.capped,
      label: typeof data.label === "string" ? data.label : "",
    };
  } catch {
    return null;
  }
}

// £1,234 style — whole pounds, no pennies, with a thousands separator.
export function fmtPounds(pence: number): string {
  return `£${Math.round(pence / 100).toLocaleString("en-GB")}`;
}
