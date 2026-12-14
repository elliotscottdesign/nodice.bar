// Square black-and-white "scan here" QR sign (founder, 14 Dec 2026).
//
// Built for a Brother label maker: everything BLACK ON WHITE, square, in the
// brand font. Stacked top-to-bottom: the No Dice logo, an optional title, the
// "scan here" line, then a big scannable QR. For the board-games box stickers
// and any other scan-here label.
//
// Standalone (not lib/poster/engine.ts) so it can't affect the live posters; it
// only borrows the engine's loaded brand font and the shared QR matrix.

import { ensureFont } from "./engine";
import { qrMatrix } from "./qr";

const FONT = "AmsiProCondUltra";
const BLACK = "#000000";

export type QrSignInput = {
  title: string; // optional line under the logo (e.g. "BOARD GAMES")
  caption: string; // the "scan here…" line
  footer?: string;
  qrUrl: string;
  logo?: HTMLImageElement | null; // the No Dice wordmark (drawn solid black)
};

const S = 2000; // square, crisp for screen + a label printer
const M = 70; // tight margin — fill the label, little empty space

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
): { size: number; lines: string[]; height: number } {
  for (let size = start; size >= min; size -= 6) {
    ctx.font = `${size}px "${FONT}"`;
    const lines = wrapLines(ctx, text, maxW);
    const h = lines.length * size * lineRatio;
    if (h <= maxH) return { size, lines, height: h };
  }
  ctx.font = `${min}px "${FONT}"`;
  const lines = wrapLines(ctx, text, maxW);
  return { size: min, lines, height: lines.length * min * lineRatio };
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

// Draw the logo as a SOLID BLACK silhouette (its own colour ignored), so it
// prints clean on a black-and-white label whatever the source art is.
function drawBlackLogo(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement,
  cx: number,
  top: number,
  maxW: number,
): number {
  const aspect = logo.width / logo.height;
  const w = Math.min(maxW, S * 0.5);
  const h = w / aspect;
  const off = document.createElement("canvas");
  off.width = Math.round(w);
  off.height = Math.round(h);
  const octx = off.getContext("2d")!;
  octx.drawImage(logo, 0, 0, off.width, off.height);
  octx.globalCompositeOperation = "source-in";
  octx.fillStyle = BLACK;
  octx.fillRect(0, 0, off.width, off.height);
  ctx.drawImage(off, cx - w / 2, top, w, h);
  return h;
}

export async function renderQrSign({
  title,
  caption,
  footer,
  qrUrl,
  logo,
}: QrSignInput): Promise<HTMLCanvasElement> {
  await ensureFont();

  const cv = document.createElement("canvas");
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext("2d")!;

  // White background
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, S, S);

  ctx.fillStyle = BLACK;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  let y = M;

  // 1) No Dice logo (or a text fallback)
  if (logo) {
    const h = drawBlackLogo(ctx, logo, S / 2, y, S - 2 * M);
    y += h + 24;
  } else {
    const lf = fitText(ctx, "NO DICE", S - 2 * M, 320, 300, 140, 0.92);
    ctx.font = `${lf.size}px "${FONT}"`;
    drawCentred(ctx, lf.lines, lf.size, 0.92, y);
    y += lf.height + 24;
  }

  // 2) Optional title line
  if ((title || "").trim()) {
    const tf = fitText(ctx, title.toUpperCase(), S - 2 * M, 170, 180, 90, 0.92);
    ctx.fillStyle = BLACK;
    ctx.font = `${tf.size}px "${FONT}"`;
    drawCentred(ctx, tf.lines, tf.size, 0.92, y);
    y += tf.height + 14;
  }

  // 3) Scan-here caption
  if ((caption || "").trim()) {
    const cf = fitText(ctx, caption.toUpperCase(), S - 2 * M, 170, 92, 50, 1.05);
    ctx.fillStyle = BLACK;
    ctx.font = `${cf.size}px "${FONT}"`;
    drawCentred(ctx, cf.lines, cf.size, 1.05, y);
    y += cf.height + 22;
  }

  // 4) QR — fills the space that's left, centred, as wide as it can go
  const footerText = (footer || "").trim().toUpperCase();
  const footerSize = footerText ? 64 : 0;
  const qrTop = y;
  const qrBottom = S - M - footerSize - (footerText ? 24 : 0);
  const qrMax = Math.min(S - 2 * M, qrBottom - qrTop);
  if (qrMax > 200) {
    const mods = qrMatrix(qrUrl || "https://nodice.bar/boardgames");
    const QUIET = 4;
    const units = mods.length + QUIET * 2;
    const mpx = Math.floor(qrMax / units);
    const total = mpx * units;
    const xq = (S - total) / 2;
    const yq = qrTop + (qrBottom - qrTop - total) / 2;
    const q = mpx * QUIET;
    ctx.fillStyle = BLACK;
    for (let r = 0; r < mods.length; r++) {
      for (let c = 0; c < mods[r].length; c++) {
        if (mods[r][c]) ctx.fillRect(xq + q + c * mpx, yq + q + r * mpx, mpx, mpx);
      }
    }
  }

  // 5) Footer
  if (footerText) {
    ctx.fillStyle = BLACK;
    ctx.font = `${footerSize}px "${FONT}"`;
    ctx.fillText(footerText, S / 2, S - M - footerSize);
  }

  return cv;
}
