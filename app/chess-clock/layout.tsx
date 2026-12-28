import type { Metadata, Viewport } from "next";

// A kiosk clock the players sit by the board — no site header/footer, no
// scroll. It lives outside the (public) group so it skips that chrome and
// fills the screen. Not a page for Google.
export const metadata: Metadata = {
  title: "No Dice chess clock",
  description: "A chess clock for the board-game tables at No Dice.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: "#000000",
};

export default function ChessClockLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
