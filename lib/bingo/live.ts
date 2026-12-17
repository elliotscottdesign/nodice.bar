// Shared helpers for the 75-ball live caller board.
// Column letters: B 1-15, I 16-30, N 31-45, G 46-60, O 61-75.

export const COLUMNS: { letter: string; lo: number; hi: number }[] = [
  { letter: "B", lo: 1, hi: 15 },
  { letter: "I", lo: 16, hi: 30 },
  { letter: "N", lo: 31, hi: 45 },
  { letter: "G", lo: 46, hi: 60 },
  { letter: "O", lo: 61, hi: 75 },
];

export function letterFor(n: number): string {
  const col = COLUMNS.find((c) => n >= c.lo && n <= c.hi);
  return col ? col.letter : "";
}

export function ballLabel(n: number | null | undefined): string {
  if (n == null) return "";
  return `${letterFor(n)}${n}`;
}

// -------------------------------------------------------------
// Prizes for the night (public big-screen "remaining prizes" panel).
// Order is the order they're played for. The `key` is what the caller
// writes into the bingo_live `won` text[] column when a prize is claimed.
// The matcher below is deliberately forgiving so the board still lights
// a prize as WON even if the team-hub caller writes a slightly different
// spelling (e.g. "four_corners", "full house", "line").
// -------------------------------------------------------------
// Full House was retired as a prize (founder, 17 Dec 2026) — the caller no
// longer sends `fullhouse` in the won[] array. The four live prizes:
export const PRIZES: { key: string; label: string }[] = [
  { key: "across", label: "Horizontal" },
  { key: "down", label: "Vertical" },
  { key: "diagonal", label: "Diagonal" },
  { key: "4corners", label: "Four Corners" },
];

const PRIZE_ALIASES: Record<string, string[]> = {
  across: ["across", "line", "horizontal", "row"],
  down: ["down", "vertical", "column", "col"],
  diagonal: ["diagonal", "diag"],
  "4corners": ["4corners", "fourcorners", "corners", "corner", "edges", "edge"],
  fullhouse: ["fullhouse", "full", "house", "fullcard", "fullboard", "blackout"],
};

const normPrize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// Is `prizeKey` present in the caller's `won` list? Tolerant of spelling.
export function isPrizeWon(won: string[] | null | undefined, prizeKey: string): boolean {
  if (!won || won.length === 0) return false;
  const have = new Set(won.map(normPrize));
  const aliases = PRIZE_ALIASES[prizeKey] ?? [prizeKey];
  return aliases.some((a) => have.has(normPrize(a)));
}
