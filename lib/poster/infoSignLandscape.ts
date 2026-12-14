// Landscape info-sign renderer (founder, 14 Dec 2026).
//
// A standalone renderer JUST for the info-sign maker's landscape layout —
// title + text on the LEFT, artwork on the RIGHT. It is deliberately separate
// from lib/poster/engine.ts so it can't affect the live deal/event posters; it
// only borrows the engine's loaded brand font + its coverRect helper.
//
// Output is A4-landscape at 300dpi (3508×2480), which prints clean on A4/A5
// landscape and looks sharp on screen (the preview scales it down with CSS).

import { ensureFont, coverRect } from "./engine";

const FONT = "AmsiProCondUltra"; // same brand headline face the posters use
const INK = "#141414";
const CREAM = "#F2EBD9";

export type LandscapeTreatment = "colour" | "natural";

export type InfoSignLandscapeInput = {
  title: string;
  body: string;
  footer?: string;
  colour: string; // hex background
  img?: HTMLImageElement | null;
  treatment?: LandscapeTreatment;
};

const W = 3508;
const H = 2480;
const M = 240; // outer margin

function hexRGB(h: string): [number, number, number] {
  const s = (h || "#224378").replace("#", "");
  return [
    parseInt(s.slice(0, 2), 16),
    parseInt(s.slice(2, 4), 16),
    parseInt(s.slice(4, 6), 16),
  ];
}

// Perceived brightness 0–255, to pick readable text ink on the colour.
function luminance(hex: string): number {
  const [r, g, b] = hexRGB(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Greedy word-wrap at a given font, to a max width.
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

// Pick the biggest font size (≤ start) whose wrapped lines fit maxW × maxH.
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
    const h = lines.length * size * lineRatio;
    if (h <= maxH) return { size, lines };
  }
  ctx.font = `${min}px "${FONT}"`;
  return { size: min, lines: wrapLines(ctx, text, maxW) };
}

// "Colour-through" duotone: greyscale mapped from ink (shadows) to the poster
// colour (highlights), so the artwork reads as one with the coloured panel —
// the same look as the posters' whites treatment.
function duotone(
  img: HTMLImageElement,
  w: number,
  h: number,
  colour: string,
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const r = coverRect(img.width, img.height, w, h, 50, 50, 1);
  ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
  const [cr, cg, cb] = hexRGB(colour);
  const [ir, ig, ib] = hexRGB(INK);
  const data = ctx.getImageData(0, 0, w, h);
  const d = data.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255;
    d[i] = ir + (cr - ir) * gray;
    d[i + 1] = ig + (cg - ig) * gray;
    d[i + 2] = ib + (cb - ib) * gray;
  }
  ctx.putImageData(data, 0, 0);
  return c;
}

export async function renderInfoSignLandscape({
  title,
  body,
  footer,
  colour,
  img,
  treatment = "colour",
}: InfoSignLandscapeInput): Promise<HTMLCanvasElement> {
  await ensureFont();

  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;

  // Background
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, W, H);

  const ink = luminance(colour) > 150 ? INK : CREAM;
  ctx.fillStyle = ink;
  ctx.textBaseline = "top";

  const hasImg = !!img;
  // Left text column; right image column when there's a picture.
  const textW = hasImg ? Math.round((W - 3 * M) * 0.54) : W - 2 * M;

  // Image on the right.
  if (hasImg) {
    const imgX = M + textW + M;
    const imgW = W - imgX - M;
    const imgY = M;
    const imgH = H - 2 * M;
    ctx.save();
    const radius = 36;
    roundRectPath(ctx, imgX, imgY, imgW, imgH, radius);
    ctx.clip();
    if (treatment === "natural") {
      const r = coverRect(img!.width, img!.height, imgW, imgH, 50, 50, 1);
      ctx.drawImage(img!, r.sx, r.sy, r.sw, r.sh, imgX, imgY, imgW, imgH);
    } else {
      const duo = duotone(img!, imgW, imgH, colour);
      ctx.drawImage(duo, imgX, imgY);
    }
    ctx.restore();
  }

  // --- Left column text ---
  const colTop = M;
  const colBottom = H - M;
  const footerText = (footer || "").trim().toUpperCase();
  const footerSize = footerText ? 120 : 0;
  const footerGap = footerText ? 40 : 0;
  const textBottom = colBottom - footerSize - footerGap;
  const avail = textBottom - colTop;

  // Title takes up to ~55% of the available height, body the rest.
  const titleFit = fitText(
    ctx,
    (title || "").toUpperCase() || "INFO",
    textW,
    avail * 0.55,
    440,
    120,
    0.92,
  );
  let y = colTop;
  ctx.fillStyle = ink;
  ctx.font = `${titleFit.size}px "${FONT}"`;
  for (const line of titleFit.lines) {
    ctx.fillText(line, M, y);
    y += titleFit.size * 0.92;
  }

  // Body
  if ((body || "").trim()) {
    y += titleFit.size * 0.35; // gap after the title
    const bodyFit = fitText(
      ctx,
      body.toUpperCase(),
      textW,
      textBottom - y,
      160,
      70,
      1.18,
    );
    ctx.font = `${bodyFit.size}px "${FONT}"`;
    for (const line of bodyFit.lines) {
      if (y + bodyFit.size > textBottom) break;
      ctx.fillText(line, M, y);
      y += bodyFit.size * 1.18;
    }
  }

  // Footer pinned to the bottom-left
  if (footerText) {
    ctx.font = `${footerSize}px "${FONT}"`;
    ctx.fillText(footerText, M, colBottom - footerSize);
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
