import type { Metadata, Viewport } from "next";

// The darts board is a tool for the room, not a page for Google: it is kept
// out of the index, and the viewport is pinned so a thumb on the keypad can
// never pinch-zoom the board out of shape mid-leg.
export const metadata: Metadata = {
  title: "Darts scoreboard",
  description: "Score your darts game at No Dice — scan, type, no maths.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0B0713",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
};

export default function ScoreLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
