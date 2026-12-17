import type { Metadata, Viewport } from "next";

// The Poker Dice score card is a tool for the table, like the darts board at
// /score: no header, no footer, nothing to click away to, and the viewport is
// pinned so a thumb on the score sheet never pinch-zooms the grid.
export const metadata: Metadata = {
  title: "Poker Dice score card",
  description: "Score your Poker Dice game at No Dice — type each score in, the card adds up the bonuses and totals for you.",
};

export const viewport: Viewport = {
  themeColor: "#07130E",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function PokerDiceLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
