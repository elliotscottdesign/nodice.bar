// Square "scan here" QR sign (founder, 14 Dec 2026).
//
// A standalone square sign where the QR code is the hero: a title across the
// top, a big scannable QR on a white card in the middle, and a caption line
// under it. Built for the board-games sign ("NO DICE BOARD GAMES" → scan for
// the full list + the Online Rules Helper) and reusable for any scan-here sign.
//
// Separate from lib/poster/engine.ts so it can't affect the live posters; it
// only borrows the engine's loaded brand font and the shared QR matrix.

import { ensureFont } from "./engine";
import { qrMatrix } from "./qr";

const FONT = "AmsiProCondUltra";
const INK = "#141414";
const CREAM = "#F2EBD9";

export type QrSignInput = {
  title: string;
  caption: string;
  footer?: string;
  colour: string; // hex background
  qrUrl: string; // what the QR points at
};

const S = 2000; // square, crisp for screen + print
const M = 150;

function hexRGB(h: string): [number, number, number] {
  const s = (h || "#224378").replace("#", "");
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexRGB(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push("");
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width > maxW && line) {
        out.push(line);
        line = words[i];
      } else {
        line = test;
      }
    }
    out.push(line);
  }
  return out;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  maxH: number,
  start: number,
  min: number,
  lineRatio: number,
): { size: number; lines: string[] } {
  for (let size = start; size >= min; size -= 6) {
    ctx.font = `${size}px "${FONT}"`;
    const lines = wrapLines(ctx, text, maxW);
    if (lines.length * size * lineRatio <= maxH) return { size, lines };
  }
  ctx.font = `${min}px "${FONT}"`;
  return { size: min, lines: wrapLines(ctx, text, maxW) };
}

function drawCentred(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  size: number,
  lineRatio: number,
  top: number,
): number {
  let y = top;
  for (const line of lines) {
    ctx.fillText(line, S / 2, y);
    y += size * lineRatio;
  }
  return y;
}

export async function renderQrSign({
  title,
  caption,
  footer,
  colour,
  qrUrl,
}: QrSignInput): Promise<HTMLCanvasElement> {
  await ensureFont();

  const cv = document.createElement("canvas");
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext("2d")!;

  // Background
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, S, S);

  const ink = luminance(colour) > 150 ? INK : CREAM;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  // --- QR card (white, so it scans on any colour) ---
  const cardSide = 1040;
  const cardX = (S - cardSide) / 2;
  const cardY = 540;
  ctx.save();
  roundRectPath(ctx, cardX, cardY, cardSide, cardSide, 48);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  // QR modules with a 4-module quiet zone inside the card
  const mods = qrMatrix(qrUrl || "https://nodice.bar/boardgames");
  const QUIET = 4;
  const units = mods.length + QUIET * 2;
  const area = cardSide * 0.86;
  const mpx = Math.floor(area / units);
  const drawn = mpx * mods.length;
  const q = mpx * QUIET;
  const ox = cardX + (cardSide - (drawn + 2 * q)) / 2 + q;
  const oy = cardY + (cardSide - (drawn + 2 * q)) / 2 + q;
  ctx.fillStyle = INK;
  for (let r = 0; r < mods.length; r++) {
    for (let c = 0; c < mods[r].length; c++) {
      if (mods[r][c]) ctx.fillRect(ox + c * mpx, oy + r * mpx, mpx, mpx);
    }
  }
  ctx.restore();

  // --- Title (top) ---
  ctx.fillStyle = ink;
  const titleFit = fitText(
    ctx,
    (title || "").toUpperCase() || "NO DICE",
    S - 2 * M,
    cardY - M - 30,
    260,
    90,
    0.92,
  );
  ctx.font = `${titleFit.size}px "${FONT}"`;
  // bottom-align the title block just above the QR card
  const titleBlockH = titleFit.lines.length * titleFit.size * 0.92;
  drawCentred(
    ctx,
    titleFit.lines,
    titleFit.size,
    0.92,
    Math.max(M, cardY - 40 - titleBlockH),
  );

  // --- Caption (under the QR) ---
  const footerText = (footer || "").trim().toUpperCase();
  const footerSize = footerText ? 70 : 0;
  const capTop = cardY + cardSide + 50;
  const capBottom = S - M - footerSize - (footerText ? 30 : 0);
  if ((caption || "").trim()) {
    const capFit = fitText(
      ctx,
      caption.toUpperCase(),
      S - 2 * M,
      capBottom - capTop,
      120,
      56,
      1.1,
    );
    ctx.fillStyle = ink;
    ctx.font = `${capFit.size}px "${FONT}"`;
    drawCentred(ctx, capFit.lines, capFit.size, 1.1, capTop);
  }

  // --- Footer ---
  if (footerText) {
    ctx.fillStyle = ink;
    ctx.font = `${footerSize}px "${FONT}"`;
    ctx.fillText(footerText, S / 2, S - M - footerSize);
  }

  return cv;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
