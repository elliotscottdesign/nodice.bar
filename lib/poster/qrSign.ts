// Narrow black-and-white "scan here" QR label (founder, 14 Dec 2026).
//
// Built for a Brother label maker: everything BLACK ON WHITE, in the brand
// font, and no wider than the QR code — a narrow label. Stacked top-to-bottom:
// an optional title, the caption (your "scan here" copy), then a big scannable
// QR. No logo. For the board-games box stickers and any other scan-here label.
//
// Standalone (not lib/poster/engine.ts) so it can't affect the live posters; it
// only borrows the engine's loaded brand font and the shared QR matrix.

import { ensureFont } from "./engine";
import { qrMatrix } from "./qr";

const FONT = "AmsiProCondUltra";
const BLACK = "#000000";
const MARGIN = 40;

export type QrSignInput = {
  title?: string; // optional heading above the caption
  caption: string; // the "scan here…" copy (use \n to force a line break)
  footer?: string;
  qrUrl: string;
};

const LINE = 1.08;

// The caller controls the line breaks (Enter in the text box = a new line); we
// never re-wrap. Split on newlines only, and drop empty lines.
function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

// Largest font (≤ start) at which every given line fits within maxW. No
// re-wrapping — the lines are exactly as the caller wrote them.
function fitExact(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  maxW: number,
  start: number,
  min: number,
): { size: number; lines: string[]; height: number } {
  for (let size = start; size >= min; size -= 3) {
    ctx.font = `${size}px "${FONT}"`;
    if (lines.every((l) => ctx.measureText(l).width <= maxW)) {
      return { size, lines, height: lines.length * size * LINE };
    }
  }
  return { size: min, lines, height: lines.length * min * LINE };
}

function drawCentred(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  size: number,
  lineRatio: number,
  top: number,
  cx: number,
): void {
  let y = top;
  for (const line of lines) {
    ctx.fillText(line, cx, y);
    y += size * lineRatio;
  }
}

export async function renderQrSign({
  title,
  caption,
  footer,
  qrUrl,
}: QrSignInput): Promise<HTMLCanvasElement> {
  await ensureFont();

  // ── QR geometry drives the whole width (nothing is wider than the code) ──
  // A 2-module quiet border (not the textbook 4) keeps the code scannable at
  // print size while letting the caption sit close to the code (founder).
  const mods = qrMatrix(qrUrl || "https://nodice.bar/boardgames");
  const QUIET = 2;
  const units = mods.length + QUIET * 2;
  const MODULE = Math.max(10, Math.round(980 / units));
  const qrSize = units * MODULE;
  const W = qrSize + MARGIN * 2;
  const contentW = qrSize; // text never wider than the QR

  // Measure the text blocks first so the canvas is exactly as tall as needed.
  const meas = document.createElement("canvas").getContext("2d")!;
  const titleLines = splitLines((title || "").toUpperCase());
  const titleFit =
    titleLines.length > 0
      ? fitExact(meas, titleLines, contentW, Math.round(qrSize * 0.16), 50)
      : null;
  const capLines = splitLines((caption || "").toUpperCase());
  const capFit = fitExact(
    meas,
    capLines.length ? capLines : [" "],
    contentW,
    Math.round(qrSize * 0.18),
    36,
  );
  const footerText = (footer || "").trim().toUpperCase();
  const footerSize = footerText ? Math.round(qrSize * 0.07) : 0;

  // Keep the "scan for…" copy tucked right up against the QR (founder, 14 Dec
  // 2026 — the text should sit close to the code, not float above it).
  const gapTitle = titleFit ? Math.round(MARGIN * 0.2) : 0;
  const gapCap = Math.round(MARGIN * 0.18);
  const gapFooter = footerText ? Math.round(MARGIN * 0.5) : 0;

  const H =
    MARGIN +
    (titleFit ? titleFit.height + gapTitle : 0) +
    capFit.height +
    gapCap +
    qrSize +
    gapFooter +
    footerSize +
    MARGIN;

  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = Math.round(H);
  const ctx = cv.getContext("2d")!;

  // White background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, cv.width, cv.height);

  ctx.fillStyle = BLACK;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const cx = W / 2;

  let y = MARGIN;

  // Title (optional)
  if (titleFit) {
    ctx.font = `${titleFit.size}px "${FONT}"`;
    drawCentred(ctx, titleFit.lines, titleFit.size, LINE, y, cx);
    y += titleFit.height + gapTitle;
  }

  // Caption
  ctx.font = `${capFit.size}px "${FONT}"`;
  drawCentred(ctx, capFit.lines, capFit.size, LINE, y, cx);
  y += capFit.height + gapCap;

  // QR — full content width, centred
  const qrX = MARGIN + QUIET * MODULE;
  const qrY = y + QUIET * MODULE;
  ctx.fillStyle = BLACK;
  for (let r = 0; r < mods.length; r++) {
    for (let c = 0; c < mods[r].length; c++) {
      if (mods[r][c]) {
        ctx.fillRect(qrX + c * MODULE, qrY + r * MODULE, MODULE, MODULE);
      }
    }
  }
  y += qrSize + gapFooter;

  // Footer (optional)
  if (footerText) {
    ctx.font = `${footerSize}px "${FONT}"`;
    ctx.fillText(footerText, cx, y);
  }

  return cv;
}
