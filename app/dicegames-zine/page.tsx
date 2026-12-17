"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { DICE_GAMES, keepRuns, type DiceGame } from "@/lib/diceGames";
import { Die3D, DiceGamesQR } from "@/components/DiceGamesArt";

// =============================================================
// /dicegames-zine — the DICE GAMES mini zine, ready to print
// =============================================================
// Founder, 6 Dec 2026: "Take this mini zine I made previously of different
// dice games … remove that Plonk logo and make it a No Dice logo. Change the
// QR code to a new page on our website which has dice games in it … remake
// the zine for printing so that we can print it from the site."
//
// ONE sheet of A4, landscape, printed at true size: eight panels, four
// across and two down — the classic one-sheet mini zine. The top row prints
// upside down so that, folded, every page is the right way up. Same
// imposition as the founder's original Plonk zine:
//
//    top (upside down):  5·21    4·MAFIA   3·ACES   2·SHIP CAPTAIN CREW
//    bottom:             6·+&−   7·3 OR MORE   8·BACK (QR)   1·COVER
//
// Fold it in half lengthways, cut the middle of the fold (the ✂ line),
// open it out and push the ends together — the booklet falls into place.
// =============================================================

const DISPLAY = "'Bebas Neue', Impact, sans-serif";
const BODY = "Inter, system-ui, sans-serif";
const byslug = (s: string) => DICE_GAMES.find((g) => g.slug === s) as DiceGame;

const TOP = ["21", "mafia", "aces", "ship-captain-crew"].map(byslug);
const PAGE_NO: Record<string, number> = { "ship-captain-crew": 2, aces: 3, mafia: 4, "21": 5, "plus-and-minus": 6, "3-or-more": 7 };

export default function DiceGamesZine() {
  const sheet = useRef<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  // on a phone the A4 sheet is shown shrunk to the screen (prints full size).
  // Measured off the stage, which clips on screen — measuring the window
  // would read the width the unshrunk sheet had already stretched it to.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const size = () => setZoom(Math.min(1, (el.clientWidth - 24) / 1123));
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Every game panel's words are shrunk until they fit inside its border —
  // the long ones (Ship, Captain, Crew) get a touch smaller, the short ones
  // stay big. Done after the typefaces have loaded so the sizes are true.
  useEffect(() => {
    let stop = false;
    const fit = () => {
      if (stop || !sheet.current) return;
      sheet.current.querySelectorAll<HTMLElement>("[data-fit]").forEach((box) => {
        let pt = 8.6;
        box.style.fontSize = `${pt}pt`;
        while (box.scrollHeight > box.clientHeight + 0.5 && pt > 5.2) {
          pt -= 0.2;
          box.style.fontSize = `${pt}pt`;
        }
      });
    };
    const fonts = (document as unknown as { fonts?: { ready: Promise<unknown> } }).fonts;
    (fonts ? fonts.ready : Promise.resolve()).then(fit);
    const t = setTimeout(fit, 800);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, []);

  return (
    <div className="dz-root" style={{ minHeight: "100vh", background: "#2a2a2a", fontFamily: BODY, color: "#000" }}>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />

      {/* on screen only: what to do */}
      <div className="dz-bar">
        <div style={{ maxWidth: 1060, margin: "0 auto", display: "flex", gap: 16, alignItems: "center", flexWrap: "wrap" }}>
          <button onClick={() => window.print()} className="dz-print">
            🖨 PRINT THE ZINE
          </button>
          <div style={{ fontSize: 13.5, lineHeight: 1.5, color: "#eee", flex: "1 1 320px" }}>
            One sheet of <b>A4, landscape</b>. In the print box choose <b>Scale: 100% / Actual size</b> and turn on{" "}
            <b>Background graphics</b>. Coloured paper looks great. Then fold it:{" "}
            <a href="#fold" style={{ color: "#F4C542" }}>
              how to fold →
            </a>
          </div>
          <Link href="/dicegames" style={{ color: "#bbb", fontSize: 13 }}>
            ← Dice games
          </Link>
        </div>
      </div>

      <div className="dz-stage" ref={stage}>
        <div className="dz-sheet" ref={sheet} style={{ ["--dz-zoom" as string]: zoom } as React.CSSProperties}>
          {/* top row — printed upside down */}
          {TOP.map((g) => (
            <div key={g.slug} className="dz-panel dz-flip">
              <GamePanel g={g} page={PAGE_NO[g.slug]} />
            </div>
          ))}
          {/* bottom row */}
          <div className="dz-panel">
            <GamePanel g={byslug("plus-and-minus")} page={6} />
          </div>
          <div className="dz-panel">
            <GamePanel g={byslug("3-or-more")} page={7} />
          </div>
          <div className="dz-panel">
            <BackPanel />
          </div>
          <div className="dz-panel">
            <CoverPanel />
          </div>
          {/* ✂ the one cut: the middle of the centre fold */}
          <div className="dz-cut" aria-hidden>
            <span>✂</span>
          </div>
        </div>
      </div>

      {/* on screen only: folding */}
      <div id="fold" className="dz-how">
        <div style={{ fontFamily: DISPLAY, fontSize: 30, letterSpacing: ".02em", color: "#F4C542" }}>HOW TO FOLD IT</div>
        <ol>
          <li>Fold the sheet in half the short way, crease, and open it out. Do the same again from each end, so it’s creased into 8 boxes.</li>
          <li>Fold it in half the long way, with the print on the outside.</li>
          <li>From the folded edge, cut along the dotted ✂ line — only between the two middle creases.</li>
          <li>Open it out, then fold the long way again. Hold the two ends and push them together: the cut opens into a diamond.</li>
          <li>Keep pushing until the pages close up into a little booklet, with the cover on the front. Done!</li>
        </ol>
      </div>
    </div>
  );
}

// ── a game page ──────────────────────────────────────────────────────────
function GamePanel({ g, page }: { g: DiceGame; page: number }) {
  return (
    <div className="dz-frame">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1.5mm", marginBottom: "1.6mm" }}>
        <Die3D n={g.faces[0]} top={((g.faces[0] + 1) % 6) + 1} side={((g.faces[0] + 3) % 6) + 1} size={30} tilt={-8} color="#000" />
        <div
          style={{
            fontFamily: DISPLAY,
            fontSize: g.title.length > 12 ? "17pt" : "25pt",
            lineHeight: 0.92,
            textAlign: "center",
            letterSpacing: ".01em",
            textTransform: "uppercase",
            flex: 1,
          }}
        >
          {g.title}
        </div>
        <Die3D n={g.faces[1]} top={((g.faces[1] + 2) % 6) + 1} side={((g.faces[1] + 4) % 6) + 1} size={30} tilt={7} color="#000" />
      </div>
      <div style={{ fontFamily: DISPLAY, fontSize: "9.5pt", letterSpacing: ".06em", textAlign: "center", borderTop: "0.3mm solid #000", borderBottom: "0.3mm solid #000", padding: "0.6mm 0", marginBottom: "1.8mm" }}>
        {g.need.toUpperCase()}
      </div>
      <div data-fit className="dz-body">
        {g.blocks.map((b, i) => (
          <p key={i}>
            {b.lead && <b style={{ fontFamily: DISPLAY, fontWeight: 400, fontSize: "1.22em", lineHeight: 1, letterSpacing: ".04em" }}>{b.lead.toUpperCase()}: </b>}
            {keepRuns(b.text)}
          </p>
        ))}
      </div>
      <div className="dz-foot">
        <span>NO DICE</span>
        <span>{page}</span>
      </div>
    </div>
  );
}

// ── page 1: the cover ────────────────────────────────────────────────────
function CoverPanel() {
  return (
    <div className="dz-frame" style={{ alignItems: "center", justifyContent: "space-between", textAlign: "center", padding: "5mm 3mm 3mm" }}>
      {/* the No Dice logo, as big as the page allows (founder, 6 Dec 2026:
          corner dice removed to make room for it) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nodice-wordmark.png" alt="No Dice" style={{ width: "100%", filter: "brightness(0)", margin: "1mm 0 0" }} />
      <div style={{ fontFamily: DISPLAY, fontSize: "50pt", lineHeight: 0.86, letterSpacing: ".01em" }}>
        DICE
        <br />
        GAMES
      </div>
      <div style={{ fontFamily: DISPLAY, fontSize: "15pt", lineHeight: 1.02, letterSpacing: ".03em", marginTop: "2mm" }}>
        6 GREAT DICE GAMES
        <br />
        AND THE DICE
        <br />
        TO PLAY THEM!!
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nodice-logo.png" alt="" style={{ width: "26mm", filter: "brightness(0)", margin: "-4mm 0 -5mm" }} />
    </div>
  );
}

// ── page 8: the back — the QR to the website ─────────────────────────────
function BackPanel() {
  return (
    <div className="dz-frame" style={{ alignItems: "center", justifyContent: "space-between", textAlign: "center" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nodice-wordmark.png" alt="No Dice" style={{ width: "92%", filter: "brightness(0)", marginTop: "1mm" }} />
      <div style={{ fontFamily: DISPLAY, fontSize: "19pt", lineHeight: 0.98, letterSpacing: ".02em" }}>
        MORE GREAT GAMES
        <br />
        CAN BE FOUND
        <br />
        ON OUR WEBSITE
      </div>
      <div style={{ width: "36mm", height: "36mm" }}>
        <DiceGamesQR size={136} />
      </div>
      <div style={{ fontFamily: DISPLAY, fontSize: "16pt", letterSpacing: ".04em" }}>NODICE.BAR/DICEGAMES</div>
      <div style={{ fontSize: "6.5pt", lineHeight: 1.35 }}>
        No Dice · 407 Mentmore Terrace
        <br />
        London Fields, Hackney E8 3PH
      </div>
    </div>
  );
}

// True-size A4 landscape: 297 × 210 mm, eight 74.25 × 105 mm panels.
const CSS = `
@page { size: A4 landscape; margin: 0; }
.dz-bar { position: sticky; top: 0; z-index: 5; background: #111; padding: 12px 16px; }
.dz-print { background: #F4C542; color: #14110A; border: 0; border-radius: 999px; padding: 12px 22px; font-family: ${DISPLAY}; font-size: 20px; letter-spacing: .05em; cursor: pointer; }
.dz-stage { padding: 20px 12px 8px; }
@media screen { .dz-stage { overflow: hidden; } }
@media screen { .dz-sheet { zoom: var(--dz-zoom, 1); } }
.dz-sheet {
  position: relative; box-sizing: border-box; width: 297mm; height: 210mm; margin: 0 auto; background: #fff;
  display: grid; grid-template-columns: repeat(4, 74.25mm); grid-template-rows: repeat(2, 105mm);
  box-shadow: 0 4px 24px rgba(0,0,0,.45);
  -webkit-print-color-adjust: exact; print-color-adjust: exact;
}
.dz-panel { box-sizing: border-box; width: 74.25mm; height: 105mm; padding: 5mm; overflow: hidden; }
.dz-flip { transform: rotate(180deg); }
.dz-frame {
  box-sizing: border-box; width: 100%; height: 100%; border: 0.5mm solid #000; border-radius: 1.2mm;
  padding: 3mm 3.2mm 2mm; display: flex; flex-direction: column; overflow: hidden;
}
.dz-body { flex: 1; min-height: 0; overflow: hidden; font-size: 8.6pt; line-height: 1.32; }
.dz-body p { margin: 0 0 0.55em; }
.dz-foot { display: flex; justify-content: space-between; font-family: ${DISPLAY}; font-size: 8pt; letter-spacing: .08em; padding-top: 1mm; border-top: 0.2mm solid #000; }
.dz-cut {
  position: absolute; left: 74.25mm; width: 148.5mm; top: 105mm; height: 0;
  border-top: 0.3mm dashed #888;
}
.dz-cut span { position: absolute; left: -3.2mm; top: -2.6mm; font-size: 9pt; color: #888; line-height: 1; }
.dz-how { max-width: 760px; margin: 18px auto 40px; padding: 0 16px; color: #eee; font-size: 15px; line-height: 1.55; }
.dz-how ol { padding-left: 22px; }
@media print {
  html, body { background: #fff !important; margin: 0 !important; }
  body * { visibility: hidden !important; }
  .dz-sheet, .dz-sheet * { visibility: visible !important; }
  .dz-root { background: #fff !important; min-height: 0 !important; }
  .dz-bar, .dz-how { display: none !important; }
  .dz-stage { padding: 0 !important; overflow: visible !important; }
  .dz-sheet { position: fixed; left: 0; top: 0; margin: 0; box-shadow: none; }
}
`;
