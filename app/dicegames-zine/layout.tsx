import type { Metadata } from "next";

// The printable dice-games zine: one A4 sheet, folded into an 8-page booklet.
// A print page, not a page for Google.
export const metadata: Metadata = {
  title: "Dice games zine — print it",
  robots: { index: false, follow: false },
};

export default function DiceGamesZineLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
