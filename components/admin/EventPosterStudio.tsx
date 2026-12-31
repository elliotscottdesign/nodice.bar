"use client";

// =============================================================
// EventPosterStudio — the poster maker, inside the events builder
// =============================================================
// Same artwork engine as the DJ night posters (see lib/poster/engine.ts for the
// port note). Fill the event in, pick a picture, pick a colour — out come the
// Instagram post, the Instagram story and the A3 print, and the poster can be
// saved straight onto the event so it shows on nodice.bar/events.
//
// The picture comes from either route: Upload (straight off the phone) or
// Library (anything already in /admin/media). Both get the halftone and the
// exposure dial.
//
// Deliberate safety rule: "Save onto this event" only ever touches the event's
// artwork AFTER the poster has rendered AND uploaded successfully, so a failed
// render can never blank a poster that's already live. The founder is shown the
// artwork he's about to replace, and asked, before anything is written.
// =============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import MediaPicker from "@/components/admin/MediaPicker";
import Notice from "@/components/Notice";
import {
  parseRecipe,
  type PosterRecipe,
} from "@/components/admin/posterRecipe";
import { uploadImage } from "@/lib/db/media";
import { confirmDialog } from "@/lib/dialog";
import { RAL, ralLabel, ralSearch } from "@/lib/poster/ralColours";
import { eventQrUrl } from "@/lib/poster/qr";
import {
  PALETTE,
  DEAL_PALETTE,
  EVENT_PALETTE,
  canvasToBlob,
  coverRect,
  downloadCanvas,
  edgeExtendFrame,
  ensureFont,
  fontReady,
  frameCellAspect,
  loadImage,
  posterName,
  renderEventPoster,
  type PosterSize,
  type PosterTreatment,
} from "@/lib/poster/engine";

import { Hint } from "@/components/admin/InfoMode";
function describe(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

// Pull a number out of a price field ("£10" → 10, "£10.50" → 10.5, "Free" →
// null) so a deal's price is stored in its own numeric cell (ticket_price),
// not baked into a text line.
function parsePrice(s: string | null | undefined): number | null {
  const m = String(s ?? "").match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

// First sentence of the description, if it's short enough to earn a line on a
// poster. Anything longer is left blank — a poster with a paragraph on it is a
// flyer nobody reads, and he can always type his own line.
function suggestDetail(desc: string | null | undefined): string {
  const firstLine = String(desc || "").split(/\r?\n/)[0].trim();
  if (!firstLine) return "";
  const m = firstLine.match(/^(.{0,70}?[.!?])(\s|$)/);
  const s = (m ? m[1] : firstLine).replace(/\.$/, "").trim();
  if (s.length > 70) return "";
  // Most descriptions open with "… at No Dice, London Fields", and the poster
  // already signs off NO DICE in big type at the bottom. Suggesting it twice
  // makes the first poster he builds look sloppy, so don't.
  if (/no\s*dice/i.test(s)) return "";
  return s;
}

const PILL =
  "rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition";

// A poster can hold one photo (unchanged) or several — a tidy auto-reflowing
// grid (a comedian line-up, a DJ b2b, a food spread). Each photo keeps its own
// exposure + reposition; colour / treatment / title size are shared. One photo
// renders byte-identical to the old single-image poster. Capped at six — more
// than that and each headshot is too small to read.
const MAX_PHOTOS = 6;

type StudioPhoto = {
  id: string;
  /** What the canvas draws from — an upload's object URL, or a storage URL. */
  url: string;
  name: string;
  /** Persisted storage URL ("" while an upload is still in flight). */
  sourceUrl: string;
  img: HTMLImageElement | null;
  exposure: number;
  ox: number;
  oy: number;
  zoom: number;
  /** Optional words printed under THIS photo (act / DJ / dish name). */
  caption: string;
};

let _photoId = 0;
const makePhoto = (
  url: string,
  name: string,
  sourceUrl: string,
): StudioPhoto => ({
  id: `p${++_photoId}`,
  url,
  name,
  sourceUrl,
  img: null,
  exposure: 1,
  ox: 0.5,
  oy: 0.5,
  zoom: 1,
  caption: "",
});

// CSS aspect-ratio for each preview shape, so the canvas box matches the file.
// 'zine' is the A-series page ratio (1:√2) — the deal / zine-cover shape.
const PREVIEW_AR: Record<PosterSize, string> = {
  ig: "4 / 5",
  story: "9 / 16",
  zine: "1 / 1.41421",
  a3: "1 / 1.41421",
};

// What "Save onto this event" hands back. For an ordinary event it's just the
// poster_url. For a deal (isDeal) it also carries the print-ready flyer render
// and the structured fields, so the event can be regenerated and the team-hub
// Events flyer can drop in `flyer_poster_url`.
export type PosterSaveResult = {
  poster_url: string;
  flyer_poster_url?: string | null;
  poster_subcopy?: string | null;
  poster_footer?: string | null;
  poster_image_url?: string | null;
  poster_qr_url?: string | null;
  poster_day_label?: string | null;
  /** How the maker built it — so reopening can rebuild it. */
  poster_recipe?: Record<string, unknown> | null;
  /** The price as a number, parsed from the price field — the deal's own cell. */
  ticket_price?: number | null;
};

export default function EventPosterStudio({
  name,
  date,
  start,
  end,
  description,
  defaultPrice,
  currentPosterUrl,
  isDeal,
  exportFlyer,
  defaultFooter,
  defaultSubcopy,
  defaultQrUrl,
  bookingUrl,
  defaultImageUrl,
  defaultRecipe,
  defaultDayLabel,
  hideCopyInputs,
  allowFooter,
  onSave,
  saveLabel = "Save onto this event",
  saveHint,
}: {
  name: string;
  date: string;
  start?: string | null;
  end?: string | null;
  description?: string | null;
  /** Prefill for the price line, e.g. from the cheapest ticket type. */
  defaultPrice?: string | null;
  /** The artwork this event has now — what "save" would replace. */
  currentPosterUrl?: string | null;
  /**
   * True for a drinks DEAL (category drink_special, or a "Deals" calendar chip).
   * A deal's poster is shaped to the A-series page ratio ("zine" size) so it
   * fills the team-hub drinks zine's front cover, which pulls the deal event's
   * poster_url and inverts it to print black-on-pink. When set, the page shape
   * is the default preview and the one "Save" writes onto the event, the ink
   * defaults to Cream so it inverts to near-black on the stock, and Save also
   * writes a print-ready flyer render + the structured fields below.
   */
  isDeal?: boolean;
  /**
   * When true, Save also renders the print-ready flyer (black-on-transparent)
   * and returns the structured deal fields. Only the events-platform table has
   * the columns to store them, so the calendar-events CMS leaves this off and
   * gets just poster_url.
   */
  exportFlyer?: boolean;
  /** Deal fields stored on the event, used to prefill the maker. */
  defaultFooter?: string | null;
  defaultSubcopy?: string | null;
  defaultQrUrl?: string | null;
  /**
   * The event's own public link (events.external_link) — a ticket/booking page
   * like "/comedybingo", or an absolute URL. When the A3 QR is switched on, it
   * points a scanner straight here so they land where they can book. A bare
   * path is made absolute against nodice.bar. Left blank, the QR falls back to
   * the event's day on the calendar.
   */
  bookingUrl?: string | null;
  defaultImageUrl?: string | null;
  /**
   * How this event's poster was built last time. Reopening restores the whole
   * thing — every photo with its own crop, the colour, the treatment, the
   * title size and the wording — instead of starting from a blank maker.
   */
  defaultRecipe?: PosterRecipe | Record<string, unknown> | null;
  defaultDayLabel?: string | null;
  /**
   * Hide the "Words on the poster" inputs (line / price / bottom line / day).
   * Used when a parent form owns those fields and feeds them via the default*
   * props — the maker is then just photo + colour + generate.
   */
  hideCopyInputs?: boolean;
  /**
   * Let a NON-deal poster set the foot line too (normally deal-only). Shows the
   * "Bottom line" input and passes it through to the render + the saved recipe,
   * so a booking poster can carry e.g. the venue address along the bottom. The
   * day-label / QR fields stay deal-only.
   */
  allowFooter?: boolean;
  /**
   * Called once the poster(s) are safely in storage. Ordinary events get just
   * `poster_url`; a deal also gets the flyer render + the structured fields.
   * Omit to hide the save button (e.g. nothing to save onto yet).
   */
  onSave?: (result: PosterSaveResult) => void | Promise<void>;
  saveLabel?: string;
  saveHint?: string;
}) {
  // A deal's saved poster is page-shaped ("zine"); everything else saves the
  // 4:5 Instagram post exactly as before.
  const saveSize: PosterSize = isDeal ? "zine" : "ig";
  // The printed flyer is ALWAYS the A-page shape, whatever shape the online
  // poster is — it has to fill a page in the printed zine. For a deal that's
  // the same render as the colour one; for a special event the online poster
  // stays the 4:5 Instagram graphic and only the flyer is re-laid out.
  const flyerSize: PosterSize = "zine";
  // What this poster was built with last time, if it has been built before.
  const saved = parseRecipe(defaultRecipe as Record<string, unknown> | null);
  // ---- Pictures ----
  // One photo (unchanged) or several (a grid). Seed from the event's stored
  // source photo (poster_image_url) so a deal opens with its artwork already in
  // the frame, ready to regenerate.
  // Reopening restores every photo with the crop/exposure it was saved with.
  // Falls back to the single stored source photo for posters made before the
  // recipe existed, and to nothing at all for a brand-new event.
  const [photos, setPhotos] = useState<StudioPhoto[]>(() => {
    if (saved.photos?.length)
      return saved.photos.map((p) => ({
        ...makePhoto(p.sourceUrl, p.sourceUrl.split("/").pop() || "", p.sourceUrl),
        exposure: p.exposure ?? 1,
        ox: p.ox ?? 0.5,
        oy: p.oy ?? 0.5,
        zoom: p.zoom ?? 1,
        caption: p.caption ?? "",
      }));
    return defaultImageUrl
      ? [
          makePhoto(
            defaultImageUrl,
            defaultImageUrl.split("/").pop() || "",
            defaultImageUrl,
          ),
        ]
      : [];
  });
  // Which photo the crop well + exposure/zoom sliders edit, and which is being
  // dragged in the reorder strip.
  const [selId, setSelId] = useState("");
  const [dragId, setDragId] = useState("");
  const [showLibrary, setShowLibrary] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // Which photos we've already kicked a load for, so the load effect fires once
  // per photo instead of looping as it fills `img` back into state.
  const loadingRef = useRef<Set<string>>(new Set());
  // DOM nodes of the strip thumbnails, for hit-testing during a reorder drag.
  const thumbRefs = useRef<Record<string, HTMLElement | null>>({});

  // Patch one photo by id (used by the exposure / zoom / reposition controls).
  const patchPhoto = useCallback(
    (id: string, patch: Partial<StudioPhoto>) =>
      setPhotos((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p))),
    [],
  );

  // ---- Look (shared across photos) ----
  // Deals pick their ink from the dusky DEAL_PALETTE (online brand colours that
  // stand apart from the DJ brights); everything else keeps the house Pink.
  const dealSwatches = isDeal ? DEAL_PALETTE : PALETTE;
  const [colour, setColour] = useState(
    saved.colour ||
      (isDeal
        ? (DEAL_PALETTE.find((p) => p.name === "Magenta") || DEAL_PALETTE[0]).hex
        : (PALETTE.find((p) => p.name === "Pink") || PALETTE[0]).hex),
  );
  const [showRal, setShowRal] = useState(false);
  const [ralQ, setRalQ] = useState("");
  const [treatment, setTreatment] = useState<PosterTreatment>(
    saved.treatment ?? "scatter",
  );
  // Deal "text box" mode — swap the photo for a block of info text. Image stays
  // the default; this is the opt-in alternative.
  const [textBox, setTextBox] = useState(saved.textBox ?? false);
  // Headline size dial (1 = the standard DJ-poster size). The founder can make
  // the event name bigger (photo shrinks) or smaller (photo grows).
  const [titleScale, setTitleScale] = useState(saved.titleSize ?? 1);
  // Deal info-block text size dial (1 = standard). Bigger info text, the photo
  // shrinks; smaller, it grows. Only the deal layout draws that block.
  const [bodyScale, setBodyScale] = useState(saved.bodySize ?? 1);

  // When this event already has a finished poster but was built before the maker
  // recorded its recipe (poster_recipe is null), there's nothing to rebuild the
  // exact artwork from. Seeding from the single source photo would regenerate a
  // DIFFERENT-looking poster and feel like it threw the saved work away. So open
  // showing the REAL saved poster, and make editing a deliberate choice: nothing
  // is regenerated over it until the founder starts editing. Posters built from
  // the recipe onward still restore fully, so this only affects the older ones.
  const [showSaved, setShowSaved] = useState(
    () => !saved.photos?.length && !!currentPosterUrl,
  );
  const touchedOnce = useRef(false);

  // ---- Copy that goes on the poster ----
  // Both lines are SUGGESTED from the event above and keep following it as the
  // founder types — until he edits the line himself, after which his wording
  // wins and nothing overwrites it.
  // Sub-copy (detail): a deal seeds from its stored poster_subcopy, otherwise
  // from the description's first line. Follows the source until the founder edits.
  const [detail, setDetail] = useState(
    () => defaultSubcopy ?? saved.detail ?? suggestDetail(description),
  );
  const [detailTouched, setDetailTouched] = useState(false);
  // On/off switch for the line under the title. When off it's hidden even if
  // there's text in the field, so the founder can keep the wording but drop the
  // line without deleting it.
  const [showDetail, setShowDetail] = useState(true);
  const [price, setPrice] = useState(defaultPrice || saved.price || "");
  const [priceTouched, setPriceTouched] = useState(false);
  useEffect(() => {
    if (!detailTouched)
      setDetail(defaultSubcopy ?? saved.detail ?? suggestDetail(description));
  }, [description, defaultSubcopy, detailTouched]);
  useEffect(() => {
    if (!priceTouched) setPrice(defaultPrice || saved.price || "");
  }, [defaultPrice, priceTouched]);

  // ---- Deal-only fields: the free-text bottom line and the QR target ----
  const [footer, setFooter] = useState(defaultFooter || saved.footer || "");
  const [footerTouched, setFooterTouched] = useState(false);
  useEffect(() => {
    if (!footerTouched) setFooter(defaultFooter || "");
  }, [defaultFooter, footerTouched]);
  // QR is kept for non-deal use + round-tripping the stored value; deals no
  // longer show a QR, so there's no input for it.
  const [qr, setQr] = useState(defaultQrUrl || saved.qr || "");
  useEffect(() => {
    setQr(defaultQrUrl || "");
  }, [defaultQrUrl]);
  // ---- QR code on the A3 print (non-deal events) ----
  // A scannable code in the A3's top-right corner that opens the event's own
  // booking/ticket page. Founder rule (20 Nov 2026): it ALWAYS appears on the
  // print form — not an opt-in — so there's no switch. Deals never show one
  // (their price circle owns that corner).
  // Where the QR points. A hand-set QR override (deals / legacy poster_qr_url)
  // wins; otherwise it's the event's public link; failing both the engine uses
  // the calendar-day fallback. A bare path ("/comedybingo") is made absolute so
  // the code is a real scannable URL, not a relative string a phone can't open.
  const qrTarget = useMemo(() => {
    const raw = (qr.trim() || bookingUrl || "").trim();
    if (!raw) return "";
    if (/^https?:\/\//i.test(raw)) return raw;
    return `https://nodice.bar${raw.startsWith("/") ? raw : `/${raw}`}`;
  }, [qr, bookingUrl]);
  const [dayLabel, setDayLabel] = useState(
    defaultDayLabel || saved.dayLabel || "",
  );
  const [dayTouched, setDayTouched] = useState(false);
  useEffect(() => {
    if (!dayTouched) setDayLabel(defaultDayLabel || "");
  }, [defaultDayLabel, dayTouched]);

  // Drop out of "showing the saved poster" the moment the founder changes
  // anything real — a photo added/removed, the colour, the treatment, OR any of
  // the words (the info line, the price, the footer, the day label). Editing
  // only the copy used to leave showSaved stuck on, which hid the Save button so
  // typed changes couldn't be saved (founder, 23 Dec 2026). Skips the first run
  // so mounting isn't counted as an edit, and watches photo COUNT (not the
  // array) so an image finishing loading doesn't trip it.
  useEffect(() => {
    if (!touchedOnce.current) {
      touchedOnce.current = true;
      return;
    }
    setShowSaved(false);
  }, [
    colour,
    treatment,
    photos.length,
    detailTouched,
    priceTouched,
    footerTouched,
    dayTouched,
  ]);

  // ---- Chrome ----
  // Deals open on the page shape (what the zine cover uses); others on the post.
  const [previewSize, setPreviewSize] = useState<PosterSize>(saveSize);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const [fontOk, setFontOk] = useState<boolean | null>(null);
  const [tick, setTick] = useState(0);
  const bump = () => setTick((t) => t + 1);

  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const wellRef = useRef<HTMLCanvasElement | null>(null);
  const genRef = useRef(0);

  // The headline font has to be loaded before anything is measured, or every
  // line lays out against a fallback face and the whole poster is wrong. If it
  // never loads, exporting is blocked rather than silently producing junk.
  const [retryingFont, setRetryingFont] = useState(false);
  const tryFont = useCallback(async () => {
    setRetryingFont(true);
    const ok = await ensureFont();
    // Loaded AND actually usable for measuring — a face that loaded but isn't
    // registered yet would still lay the poster out at the wrong sizes.
    setFontOk(ok && fontReady());
    setRetryingFont(false);
    bump();
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      const ok = await ensureFont();
      if (!alive) return;
      setFontOk(ok && fontReady());
      bump();
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Load each picture (upload or library) once. Image data lives in state, so a
  // load completing re-renders the preview and the strip naturally.
  useEffect(() => {
    photos.forEach((p) => {
      if (p.img || loadingRef.current.has(p.id)) return;
      loadingRef.current.add(p.id);
      loadImage(p.url)
        .then((im) =>
          setPhotos((ps) =>
            ps.map((x) => (x.id === p.id ? { ...x, img: im } : x)),
          ),
        )
        .catch((e) => {
          // Drop the picture that wouldn't load so it can't wedge the grid, and
          // say why — same message the single-image flow used to show.
          setErr(describe(e, "Couldn't load that picture."));
          setPhotos((ps) => ps.filter((x) => x.id !== p.id));
          loadingRef.current.delete(p.id);
        });
    });
  }, [photos]);

  // Keep a valid photo selected as the list changes (add / remove / reorder).
  useEffect(() => {
    if (!photos.some((p) => p.id === selId) && photos[0]) setSelId(photos[0].id);
  }, [photos, selId]);

  const sel = photos.find((p) => p.id === selId) || photos[0] || null;
  const loaded = photos.filter((p) => p.img);
  const hasPic = loaded.length > 0;
  // In deal text-box mode there's no photo, so a poster can render/save without
  // a picture. Otherwise a picture is required, as before.
  const canRender = hasPic || (isDeal && textBox);

  const render = useCallback(
    (size: PosterSize, mode: "colour" | "negative") =>
      renderEventPoster({
        name,
        date,
        start,
        end,
        detail: showDetail ? detail : "",
        price,
        // Deals use the deal layout (price in a circle, no QR, full-width info)
        // and can replace the bottom line; other events keep the defaults.
        dealLayout: isDeal,
        textBox: isDeal && textBox,
        dayLabel: isDeal && dayLabel.trim() ? dayLabel.trim() : undefined,
        footer: isDeal || allowFooter ? footer : undefined,
        // QR on the A3 print. Founder rule (20 Nov 2026): a QR ALWAYS appears on
        // the print form of any event / special-event poster — it's never an
        // opt-in. Deals keep their own QR field (they draw no code, only
        // round-trip it); every other event passes the resolved booking link,
        // and an empty one falls through to the engine's calendar default.
        qrUrl: isDeal ? qr.trim() || undefined : qrTarget || undefined,
        colour,
        size,
        mode,
        treatment,
        titleScale,
        bodyScale,
        // One loaded photo → a single full-frame image (byte-identical to
        // before); several → the grid, in list order, each with its own
        // exposure + reposition.
        imgs: photos
          .filter((p) => p.img)
          .map((p) => ({
            img: p.img as HTMLImageElement,
            exposure: p.exposure,
            ox: p.ox,
            oy: p.oy,
            z: p.zoom,
            caption: p.caption,
          })),
      }),
    [
      name,
      date,
      start,
      end,
      detail,
      showDetail,
      price,
      isDeal,
      textBox,
      footer,
      qr,
      qrTarget,
      dayLabel,
      colour,
      treatment,
      titleScale,
      bodyScale,
      photos,
    ],
  );

  // Live preview. Renders at full poster resolution into the canvas and lets CSS
  // scale it down, so the preview stays sharp on a retina phone.
  useEffect(() => {
    if (!canRender) return;
    let cancelled = false;
    const my = ++genRef.current;
    (async () => {
      try {
        // The A3 is the print copy — preview it the way it prints: black ink on
        // white paper (negative), on a white backing so it isn't black-on-dark.
        // Every other size previews in colour, as before.
        const a3 = previewSize === "a3";
        const cv = await render(previewSize, a3 ? "negative" : "colour");
        if (cancelled || my !== genRef.current) return;
        const dst = previewRef.current;
        if (!dst) return;
        dst.width = cv.width;
        dst.height = cv.height;
        const dctx = dst.getContext("2d")!;
        if (a3) {
          dctx.fillStyle = "#fff";
          dctx.fillRect(0, 0, dst.width, dst.height);
        }
        dctx.drawImage(cv, 0, 0);
      } catch (e) {
        if (!cancelled) setErr(describe(e, "Couldn't draw the poster."));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [render, previewSize, hasPic, tick]);

  // The little crop well — exact crop, no halftone, so dragging feels direct. It
  // shows the SELECTED photo at the shape of the cell it will land in, so a 6-up
  // headshot is cropped to a near-square, not the tall single-photo frame.
  const wellAspect = frameCellAspect(
    previewSize,
    showDetail && !!detail.trim(),
    !!price.trim(),
    titleScale,
    Math.max(1, photos.length),
  );
  const WELL_W = 116;
  const WELL_H = Math.round(WELL_W / wellAspect);
  useEffect(() => {
    const c = wellRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, c.width, c.height);
    const img = sel?.img;
    if (!img) return;
    if (sel.zoom < 1) {
      // Zoomed out — show the whole picture with the edge-extended fill, so the
      // well matches the finished poster.
      const framed = edgeExtendFrame(img, c.width, c.height, sel.zoom, sel.ox, sel.oy);
      ctx.drawImage(framed, 0, 0);
      return;
    }
    const r = coverRect(
      img.width,
      img.height,
      c.width,
      c.height,
      sel.ox,
      sel.oy,
      sel.zoom,
    );
    ctx.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height);
  }, [sel, tick, WELL_H]);

  // Drag the picture inside the well to choose what's in frame (the selected
  // photo).
  function startReposition(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!sel) return;
    e.preventDefault();
    const id = sel.id;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX,
      sy = e.clientY;
    const base = { ox: sel.ox, oy: sel.oy };
    const cl = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - sx) / rect.width,
        dy = (ev.clientY - sy) / rect.height;
      // drag the picture → reveal the opposite side
      patchPhoto(id, { ox: cl(base.ox - dx), oy: cl(base.oy - dy) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // Take a photo off this poster (stays in the media library).
  function removePhoto(id: string) {
    loadingRef.current.delete(id);
    setPhotos((ps) => ps.filter((p) => p.id !== id));
  }

  // Reorder by dragging a strip thumbnail over its neighbours. Pointer-based so
  // it works on a phone as well as a mouse; a tap with no drag just selects.
  function startReorder(e: React.PointerEvent<HTMLElement>, id: string) {
    setSelId(id);
    const sx = e.clientX,
      sy = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 6)
        return;
      moved = true;
      setDragId(id);
      let overId = "";
      for (const [tid, el] of Object.entries(thumbRefs.current)) {
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (
          ev.clientX >= r.left &&
          ev.clientX <= r.right &&
          ev.clientY >= r.top &&
          ev.clientY <= r.bottom
        ) {
          overId = tid;
          break;
        }
      }
      if (overId && overId !== id) {
        setPhotos((ps) => {
          const from = ps.findIndex((p) => p.id === id);
          const to = ps.findIndex((p) => p.id === overId);
          if (from < 0 || to < 0 || from === to) return ps;
          const next = ps.slice();
          const [m] = next.splice(from, 1);
          next.splice(to, 0, m);
          return next;
        });
      }
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDragId("");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // Upload straight off the phone (one or several). Each poster renders from a
  // local copy right away (no waiting for the network), and the files are filed
  // into the media library in the background so they can be reused later.
  async function onUpload(files: FileList | null) {
    const chosen = files ? Array.from(files) : [];
    if (!chosen.length) return;
    setErr("");
    setDone("");
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      setErr(`You can put up to ${MAX_PHOTOS} pictures on a poster.`);
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    const take = chosen.slice(0, room);
    const added = take.map((f) => makePhoto(URL.createObjectURL(f), f.name, ""));
    setPhotos((ps) => [...ps, ...added]);
    setSelId(added[0].id);
    setBusy("upload");
    let anyFailed = false;
    try {
      // Keep each storage URL so a single-photo deal can persist its source
      // photo (poster_image_url) and be regenerated later.
      await Promise.all(
        take.map(async (f, i) => {
          try {
            const { public_url } = await uploadImage(f, "event-posters");
            patchPhoto(added[i].id, { sourceUrl: public_url });
          } catch {
            anyFailed = true;
          }
        }),
      );
    } finally {
      setBusy("");
      if (fileRef.current) fileRef.current.value = "";
    }
    if (anyFailed) {
      // Non-fatal: the posters still work off the local copies.
      setErr(
        "Some pictures couldn't be saved to the media library — the poster still works, they just won't be there to reuse later.",
      );
    } else if (chosen.length > room) {
      setErr(`Only the first ${room} fit — a poster holds up to ${MAX_PHOTOS} pictures.`);
    }
  }

  // A3 is black-on-paper for the halftone; a real photo can't print as black
  // ink, so Natural makes the A3 a full-colour poster instead. "Whites to
  // colour" stays on the negative — knocking the whites out is exactly how the
  // coloured paper is meant to show through.



  // Write the poster onto the event. Order matters: render, then upload, and
  // only then hand the URL over. If either step fails, nothing is written and
  // whatever artwork the event already had is untouched.
  async function saveToEvent() {
    if (!canRender || !onSave) return;
    if (
      currentPosterUrl &&
      !(await confirmDialog(
        `This event already has artwork on it. Saving this poster will replace it — the old picture stays in the media library, but the event will show this poster instead.\n\nGo ahead?`,
        { title: "Replace artwork?", confirmLabel: "Replace", danger: false },
      ))
    )
      return;
    setBusy("save");
    setErr("");
    setDone("");
    try {
      // 1) The colour poster — online artwork + the zine cover (inverted by CSS).
      const cv = await render(saveSize, "colour");
      const blob = await canvasToBlob(cv);
      const file = new File([blob], posterName(name, date, "poster"), {
        type: "image/png",
      });
      const { public_url } = await uploadImage(file, "event-posters");

      // Remember what the poster was MADE from, on every save and for every
      // kind of event — not just the ones that also export a print flyer.
      // Without this, reopening showed an empty maker and the poster had to be
      // built again from scratch. The recipe carries EVERY photo with its own
      // crop; poster_image_url only has room for the first one.
      const result: PosterSaveResult = {
        poster_url: public_url,
        poster_image_url: photos[0]?.sourceUrl || null,
        poster_subcopy: detail.trim() || null,
        poster_recipe: {
          colour,
          treatment,
          titleSize: titleScale,
          bodySize: bodyScale,
          detail: detail.trim(),
          price: price.trim(),
          photos: photos
            .filter((ph) => ph.sourceUrl)
            .map((ph) => ({
              sourceUrl: ph.sourceUrl,
              exposure: ph.exposure,
              ox: ph.ox,
              oy: ph.oy,
              zoom: ph.zoom,
              caption: ph.caption,
            })),
          ...(isDeal
            ? {
                textBox,
                footer: footer.trim(),
                dayLabel: dayLabel.trim(),
                qr: qr.trim(),
              }
            : {
                // Bake the resolved booking link, so re-downloading the print
                // reproduces the exact same QR without needing the event row.
                qr: qrTarget,
                ...(allowFooter ? { footer: footer.trim() } : {}),
              }),
        },
      };

      // 2) When this surface stores them, also render the print-ready flyer
      //    version (black on transparent, same A-page shape) and return the
      //    structured fields, so the team-hub Events flyer can drop in
      //    flyer_poster_url and the deal can be regenerated later.
      if (exportFlyer) {
        const negCv = await render(flyerSize, "negative");
        const negBlob = await canvasToBlob(negCv);
        const negFile = new File([negBlob], posterName(name, date, "flyer"), {
          type: "image/png",
        });
        const { public_url: flyerUrl } = await uploadImage(
          negFile,
          "event-posters",
        );
        result.flyer_poster_url = flyerUrl;
        // The rest are the DEAL's own cells — its bottom line, day label and
        // price. A special event has real ticket types and its own description,
        // so writing them from this form would overwrite event data with poster
        // wording. Only deals fill them in.
        if (isDeal) {
          result.poster_footer = footer.trim() || null;
          result.poster_qr_url = qr.trim() || null;
          result.poster_day_label = dayLabel.trim() || null;
          // The price lives in its own numeric cell, not the sub-copy line.
          result.ticket_price = parsePrice(price);
        }
      }

      await onSave(result);
      setDone(
        !exportFlyer
          ? "Saved — this poster is now the event's artwork on nodice.bar/events."
          : isDeal
            ? "Saved — the deal's poster is live on nodice.bar/events, the zine cover and the printed flyer."
            : "Saved — the poster is live on nodice.bar/events, and a print version was made for the zine (black ink on coloured paper).",
      );
    } catch (e) {
      setErr(
        `${describe(e, "Couldn't save the poster.")} The event's existing artwork hasn't been changed.`,
      );
    } finally {
      setBusy("");
    }
  }

  // Save the poster straight to the founder's computer, without touching the
  // event — downloads the colour poster exactly as it's being built here, so a
  // poster can be grabbed while editing without first saving it onto the event
  // and scrolling to the downloads panel (founder, 23 Dec 2026). The full set
  // of export sizes still lives below in PosterDownloads, on the saved poster.
  async function savePosterFile() {
    if (!canRender) return;
    setBusy("download");
    setErr("");
    setDone("");
    try {
      const ok = await ensureFont();
      if (!ok)
        throw new Error(
          "The poster typeface didn't load, so the download would come out in the wrong font. Reload the page and try again.",
        );
      const cv = await render(saveSize, "colour");
      await downloadCanvas(cv, posterName(name, date, "poster"));
      setDone("Poster saved — it's in your Downloads folder.");
    } catch (e) {
      setErr(describe(e, "Couldn't save the poster."));
    } finally {
      setBusy("");
    }
  }

  // The PRINT version: black artwork on a see-through background, A3 @ 300dpi.
  // Print it on coloured paper and the paper shows through where the poster is
  // see-through, so you get black ink on your chosen colour — no ink wasted on
  // a background (founder, 31 Dec 2026).
  async function savePrintFile() {
    if (!canRender) return;
    setBusy("print");
    setErr("");
    setDone("");
    try {
      const ok = await ensureFont();
      if (!ok)
        throw new Error(
          "The poster typeface didn't load, so the download would come out in the wrong font. Reload the page and try again.",
        );
      const cv = await render("a3", "negative");
      await downloadCanvas(cv, posterName(name, date, "print"));
      setDone(
        "Print version saved — black artwork on a see-through background. Print it on coloured paper.",
      );
    } catch (e) {
      setErr(describe(e, "Couldn't save the print version."));
    } finally {
      setBusy("");
    }
  }

  const disabled = !canRender || !!busy || fontOk === false;

  // True when the active colour is one of the quick-pick swatches. When it isn't,
  // it came from the RAL chart (or the custom picker), so the RAL pill shows that
  // colour and reads as "active" — the quick-pick row has nothing to highlight.
  const colourIsPalette = [
    ...dealSwatches,
    ...(isDeal ? [] : EVENT_PALETTE),
  ].some((p) => p.hex.toLowerCase() === colour.toLowerCase());

  return (
    <div className="space-y-4 rounded-xl border border-plonkTeal/25 bg-ink/30 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="font-display text-base">Poster maker</h4>
        <p className="text-[11px] text-cream/45">
          Same look as the DJ night posters
        </p>
      </div>

      {fontOk === false && (
        <Notice variant="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              The poster typeface didn&apos;t load, so the poster would come out
              in the wrong font.
            </span>
            <button
              type="button"
              onClick={tryFont}
              disabled={retryingFont}
              className="shrink-0 rounded-full border border-plonkYellow/50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-plonkYellow transition hover:bg-plonkYellow/10 disabled:opacity-50"
            >
              {retryingFont ? "Trying…" : "↻ Try again"}
            </button>
          </div>
        </Notice>
      )}
      {err && <Notice variant="error">{err}</Notice>}
      {done && <Notice variant="success">{done}</Notice>}

      <div className="flex flex-col gap-5 lg:flex-row">
        {/* ───── Preview ───── */}
        <div className="shrink-0 lg:w-[236px]">
          <div className="mb-2 inline-flex rounded-full border border-cream/15 p-0.5">
            {(
              isDeal
                ? ([
                    ["zine", "Deal page"],
                    ["ig", "Post"],
                    ["story", "Story"],
                  ] as [PosterSize, string][])
                : ([
                    ["ig", "Post"],
                    ["story", "Story"],
                  ] as [PosterSize, string][])
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPreviewSize(k)}
                className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                  previewSize === k
                    ? "bg-plonkPink text-white"
                    : "text-cream/60 hover:text-cream"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {showSaved && currentPosterUrl ? (
            <div className="w-full max-w-[236px]">
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={currentPosterUrl}
                  alt="The poster saved on this event"
                  className="block w-full rounded-md border border-cream/15 bg-black object-contain"
                  style={{ aspectRatio: PREVIEW_AR[previewSize] }}
                />
                <button
                  type="button"
                  onClick={() => setShowSaved(false)}
                  className="absolute inset-x-0 bottom-0 rounded-b-md bg-ink/80 py-2 text-[11px] font-bold uppercase tracking-wider text-cream backdrop-blur transition hover:bg-ink"
                >
                  ✎ Edit / replace
                </button>
              </div>
              <Hint>
                <p className="mt-2 text-[10px] leading-relaxed text-cream/45">
                  This is the poster already saved on this event. It was made
                  before the maker could remember its settings, so the controls
                  start fresh — your saved poster stays exactly as it is until you
                  build a new one and save over it.
                </p>
              </Hint>
            </div>
          ) : canRender ? (
            <div className="relative w-full max-w-[236px]">
              <canvas
                ref={previewRef}
                className="block w-full rounded-md border border-cream/15 bg-black"
                style={{ aspectRatio: PREVIEW_AR[previewSize] }}
              />
              {previewSize === "story" && (
                // Instagram's own UI sits over these bands. Guides only — they
                // are not drawn into the exported file.
                <>
                  <div
                    className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-center border-b border-dashed border-amber-400/70 bg-ink/40"
                    style={{ height: `${(250 / 1920) * 100}%` }}
                  >
                    <span className="mt-0.5 text-[8px] font-bold uppercase tracking-wider text-amber-300">
                      Instagram covers this
                    </span>
                  </div>
                  <div
                    className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-center border-t border-dashed border-amber-400/70 bg-ink/40"
                    style={{ height: `${(250 / 1920) * 100}%` }}
                  >
                    <span className="mb-0.5 text-[8px] font-bold uppercase tracking-wider text-amber-300">
                      Instagram covers this
                    </span>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div
              className="flex w-full max-w-[236px] items-center justify-center rounded-md border border-dashed border-cream/20 px-4 text-center text-xs leading-relaxed text-cream/55"
              style={{ aspectRatio: PREVIEW_AR[previewSize] }}
            >
              Pick a picture below and the poster appears here.
            </div>
          )}
          {/* The A3 print ALWAYS carries a scannable QR (founder 20 Nov 2026) —
              it's the copy that gets printed and put on a wall. The Instagram
              post and story never carry it. Deals use their price circle in that
              corner instead. */}
          {!isDeal && (
            <Hint>
              <p className="mt-3 w-full max-w-[236px] text-[10px] leading-relaxed text-cream/40">
                The A3 print has a QR in its top-right corner that opens{" "}
                <span className="break-all text-cream/60">
                  {(qrTarget || eventQrUrl(date)).replace(/^https:\/\//, "")}
                </span>{" "}
                when scanned. It's always on the print — the Instagram post and
                story don&apos;t carry it.
              </p>
            </Hint>
          )}
        </div>

        {/* ───── Controls ───── */}
        <div className="min-w-0 flex-1 space-y-5">
          {/* Pictures */}
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
              {photos.length > 1 ? "Pictures" : "Picture"}
            </p>
            <div className="flex gap-3">
              <div className="shrink-0">
                {sel?.img ? (
                  <div className="relative" style={{ width: WELL_W }}>
                    <canvas
                      ref={wellRef}
                      width={WELL_W * 2}
                      height={WELL_H * 2}
                      onPointerDown={startReposition}
                      title="Drag to move the picture inside the frame"
                      style={{ width: WELL_W, height: WELL_H }}
                      className="block cursor-grab touch-none select-none rounded border border-cream/15 bg-black"
                    />
                    <span className="pointer-events-none absolute inset-x-0 bottom-0.5 text-center text-[8px] font-bold text-white drop-shadow">
                      ⤢ drag
                    </span>
                  </div>
                ) : (
                  <div
                    className="rounded border border-dashed border-cream/25"
                    style={{ width: WELL_W, height: WELL_H }}
                  />
                )}
                {sel?.img && (
                  <label className="mt-1.5 block">
                    <span className="flex justify-between text-[9px] text-cream/45">
                      <span>Zoom</span>
                      <span>{sel.zoom.toFixed(1)}×</span>
                    </span>
                    <input
                      type="range"
                      min="0.3"
                      max="3"
                      step="0.05"
                      value={sel.zoom}
                      onChange={(e) =>
                        patchPhoto(sel.id, { zoom: Number(e.target.value) })
                      }
                      className="w-full touch-none accent-plonkPink"
                      style={{ width: WELL_W }}
                    />
                  </label>
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-2">
                {isDeal && (
                  <div className="inline-flex rounded-full border border-cream/15 p-0.5">
                    {(
                      [
                        ["image", "Image"],
                        ["text", "Text"],
                      ] as [string, string][]
                    ).map(([k, label]) => {
                      const active = (k === "text") === textBox;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setTextBox(k === "text")}
                          className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                            active
                              ? "bg-plonkPink text-white"
                              : "text-cream/60 hover:text-cream"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {textBox ? (
                  <Hint>
                    <p className="text-[10px] leading-relaxed text-cream/45">
                      Text poster — the info fills the space, no photo. Edit the
                      info in the fields above.
                    </p>
                  </Hint>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <label
                        className={`${PILL} cursor-pointer border-cream/20 text-cream/85 hover:bg-cream/5 ${
                          busy === "upload" ? "opacity-60" : ""
                        } ${photos.length >= MAX_PHOTOS ? "pointer-events-none opacity-40" : ""}`}
                      >
                        {busy === "upload"
                          ? "Uploading…"
                          : hasPic
                            ? "↻ Add more"
                            : "⬆ Upload"}
                        <input
                          ref={fileRef}
                          type="file"
                          accept="image/*"
                          multiple
                          hidden
                          onChange={(e) => onUpload(e.target.files)}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={photos.length >= MAX_PHOTOS}
                        onClick={() => setShowLibrary(true)}
                        className={`${PILL} border-cream/20 text-cream/85 hover:bg-cream/5 disabled:opacity-40`}
                      >
                        🗂 Library
                      </button>
                    </div>
                    <Hint>
                      <p className="text-[10px] leading-relaxed text-cream/40">
                        Add one picture, or several for a grid (up to {MAX_PHOTOS})
                        — a line-up, a b2b, a spread. One picture fills the frame as
                        before.
                      </p>
                    </Hint>
                  </>
                )}
                <label className="block">
                  <span className="flex justify-between text-[10px] text-cream/45">
                    <span>
                      Exposure
                      {photos.length > 1 ? " · this picture" : ""}
                    </span>
                    <span>
                      {(sel?.exposure ?? 1) < 0.92
                        ? "darker"
                        : (sel?.exposure ?? 1) > 1.08
                          ? "lighter"
                          : "auto"}
                    </span>
                  </span>
                  <input
                    type="range"
                    min="0.6"
                    max="1.5"
                    step="0.05"
                    value={sel?.exposure ?? 1}
                    disabled={!sel?.img}
                    onChange={(e) =>
                      sel && patchPhoto(sel.id, { exposure: Number(e.target.value) })
                    }
                    className="w-full touch-none py-1 accent-plonkPink disabled:opacity-40"
                  />
                </label>

                {/* Caption under THIS photo — words printed beneath the selected
                    picture (an act / DJ / dish name), in the sub-line font, ALL
                    CAPS, locked to the picture's width. Travels with the photo
                    through reorders. */}
                {!textBox && sel?.img && (
                  <label className="block">
                    <span className="mb-1 block text-[10px] text-cream/45">
                      Words under this picture (optional)
                      {photos.length > 1 ? " — labels each one" : ""}
                    </span>
                    <input
                      value={sel.caption}
                      onChange={(e) =>
                        patchPhoto(sel.id, { caption: e.target.value })
                      }
                      maxLength={40}
                      placeholder="e.g. GLITTER DAVE"
                      className="w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs uppercase text-cream placeholder:text-cream/35 placeholder:normal-case"
                    />
                  </label>
                )}

                {/* Reorder strip — all the photos on the poster, in render
                    order. Drag a thumbnail over its neighbours to reorder
                    (works on a phone too); tap one to fine-tune it in the well
                    above; ✕ takes it off this poster (it stays in the library). */}
                {!textBox && photos.length > 0 && (
                  <div className="pt-1">
                    <div className="mb-1.5 text-[10px] text-cream/45">
                      {photos.length === 1
                        ? "1 picture"
                        : `${photos.length} pictures · drag to reorder, tap to fine-tune`}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {photos.map((p, i) => (
                        <div key={p.id} className="flex w-16 flex-col gap-0.5">
                          <div
                            ref={(el) => {
                              thumbRefs.current[p.id] = el;
                            }}
                            onPointerDown={(e) => startReorder(e, p.id)}
                            title="Drag to reorder · tap to fine-tune"
                            className={`group relative h-16 w-16 shrink-0 cursor-grab touch-none select-none overflow-hidden rounded border bg-black ${
                              p.id === selId
                                ? "border-plonkPink ring-1 ring-plonkPink"
                                : "border-cream/20"
                            } ${dragId === p.id ? "opacity-50" : ""}`}
                          >
                            {p.img ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={p.url}
                                alt=""
                                draggable={false}
                                className="pointer-events-none h-full w-full object-cover"
                              />
                            ) : (
                              <span className="flex h-full w-full items-center justify-center text-[9px] text-cream/40">
                                …
                              </span>
                            )}
                            <span className="pointer-events-none absolute left-0.5 top-0.5 rounded bg-black/60 px-1 text-[8px] font-bold text-white">
                              {i + 1}
                            </span>
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={() => removePhoto(p.id)}
                              title="Remove this picture"
                              className="absolute right-0.5 top-0.5 rounded-full bg-black/70 px-1 text-[9px] font-bold text-red-300 hover:bg-red-500/40"
                            >
                              ✕
                            </button>
                          </div>
                          {p.caption.trim() && (
                            <span
                              title={p.caption}
                              className="w-16 truncate text-center text-[8px] uppercase text-cream/55"
                            >
                              {p.caption}
                            </span>
                          )}
                        </div>
                      ))}
                      {photos.length < MAX_PHOTOS && (
                        <label
                          title="Add another picture"
                          className="flex h-16 w-16 shrink-0 cursor-pointer items-center justify-center rounded border border-dashed border-cream/30 text-cream/50 hover:bg-cream/5"
                        >
                          <span className="text-lg leading-none">＋</span>
                          <input
                            type="file"
                            accept="image/*"
                            multiple
                            hidden
                            onChange={(e) => onUpload(e.target.files)}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["scatter", "Scatter", "The house grainy halftone look"],
                      ["natural", "Natural", "The real photo, not rasterised"],
                      [
                        "whites",
                        "Colour through",
                        "Greyscale photo — anything white in it turns the poster colour",
                      ],
                    ] as [PosterTreatment, string, string][]
                  ).map(([k, label, hint]) => (
                    <button
                      key={k}
                      type="button"
                      title={hint}
                      onClick={() => setTreatment(k)}
                      className={`${PILL} ${
                        treatment === k
                          ? "border-plonkPink bg-plonkPink/15 text-plonkPink"
                          : "border-cream/15 text-cream/85 hover:bg-cream/5"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <Hint>
                  <p className="text-[10px] leading-relaxed text-cream/40">
                    {treatment === "natural"
                      ? "The full photo in colour on the post and story. The A3 print desaturates it to black-and-white so it prints clean on paper."
                      : treatment === "whites"
                        ? "Greyscale photo — anything white turns the poster colour. The Exposure dial sets how much colour comes through. The A3 prints onto coloured paper."
                        : "Scatter halftone — the standard No Dice look. The A3 prints black on coloured paper."}
                  </p>
                </Hint>
              </div>
            </div>
          </div>

          {/* Colour */}
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
              Colour{" "}
              <span className="font-normal normal-case tracking-normal text-cream/40">
                · {ralLabel(colour)}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              {dealSwatches.map((p) => (
                <button
                  key={p.hex}
                  type="button"
                  title={p.name}
                  onClick={() => setColour(p.hex)}
                  style={{ background: p.hex }}
                  className={`h-7 w-7 rounded-full ${
                    colour.toLowerCase() === p.hex.toLowerCase()
                      ? "ring-2 ring-cream ring-offset-2 ring-offset-ink"
                      : "border border-cream/25"
                  }`}
                />
              ))}
              <label
                title="Any colour"
                className="relative inline-block h-7 w-7 overflow-hidden rounded-full border border-dashed border-cream/40"
              >
                <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-cream/70">
                  +
                </span>
                <input
                  type="color"
                  value={colour}
                  onChange={(e) => setColour(e.target.value)}
                  className="h-full w-full cursor-pointer opacity-0"
                />
              </label>
              {/* Event brand colours — the house blues (founder 19 Oct 2026),
                  offered alongside the bright picks. Deals keep their own set. */}
              {!isDeal && (
                <span className="mx-1 inline-block h-5 w-px shrink-0 bg-cream/15" />
              )}
              {!isDeal &&
                EVENT_PALETTE.map((p) => (
                  <button
                    key={p.hex}
                    type="button"
                    title={`${p.name} — No Dice event colour`}
                    onClick={() => setColour(p.hex)}
                    style={{ background: p.hex }}
                    className={`h-7 w-7 rounded-full ${
                      colour.toLowerCase() === p.hex.toLowerCase()
                        ? "ring-2 ring-cream ring-offset-2 ring-offset-ink"
                        : "border border-cream/25"
                    }`}
                  />
                ))}
              <button
                type="button"
                onClick={() => setShowRal((o) => !o)}
                className={`${PILL} inline-flex items-center gap-1.5 ${
                  showRal
                    ? "border-plonkPink bg-plonkPink/15 text-plonkPink"
                    : !colourIsPalette
                      ? "border-cream/60 text-cream"
                      : "border-cream/20 text-cream/85 hover:bg-cream/5"
                }`}
              >
                {/* Reflects the active colour, so a RAL pick shows on the pill. */}
                <span
                  className="h-3.5 w-3.5 shrink-0 rounded-full border border-cream/30"
                  style={{ background: colour }}
                />
                {showRal
                  ? "Hide RAL"
                  : !colourIsPalette
                    ? ralLabel(colour)
                    : `RAL chart (${RAL.length})`}
              </button>
            </div>
            {showRal && (
              <div className="mt-2 rounded-lg border border-cream/12 p-2">
                <input
                  value={ralQ}
                  onChange={(e) => setRalQ(e.target.value)}
                  placeholder="Search a RAL code or name…"
                  className="mb-2 w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs text-cream placeholder:text-cream/35"
                />
                <div
                  className="grid max-h-48 gap-1 overflow-y-auto"
                  style={{
                    gridTemplateColumns: "repeat(auto-fill, minmax(26px, 1fr))",
                  }}
                >
                  {ralSearch(ralQ).map((r) => (
                    <button
                      key={r.c}
                      type="button"
                      title={`RAL ${r.c} · ${r.n}`}
                      // Picking a colour saves it and closes the chart. (The
                      // chart deliberately does NOT close on an outside click, so
                      // selecting is the way out.)
                      onClick={() => {
                        setColour(r.hex);
                        setShowRal(false);
                      }}
                      style={{ background: r.hex }}
                      className={`h-6 rounded ${
                        colour.toLowerCase() === r.hex.toLowerCase()
                          ? "ring-2 ring-cream"
                          : "border border-cream/20"
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Title size */}
          <div>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
              Title size
            </p>
            <label className="block">
              <span className="flex justify-between text-[10px] text-cream/45">
                <span>The event name on the poster</span>
                <span>{Math.round(titleScale * 100)}%</span>
              </span>
              <input
                type="range"
                min="0.7"
                max="1.4"
                step="0.05"
                value={titleScale}
                onChange={(e) => setTitleScale(Number(e.target.value))}
                className="w-full touch-none py-1 accent-plonkPink"
              />
            </label>
            <Hint>
              <p className="text-[10px] leading-relaxed text-cream/40">
                Bigger title, smaller picture — and the other way round.
              </p>
            </Hint>
          </div>

          {/* Info size — deals only (the deal layout is the one that draws a
              full-width block of info text under the headline). */}
          {isDeal && (
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
                Info size
              </p>
              <label className="block">
                <span className="flex justify-between text-[10px] text-cream/45">
                  <span>The deal wording on the poster</span>
                  <span>{Math.round(bodyScale * 100)}%</span>
                </span>
                <input
                  type="range"
                  min="0.7"
                  max="1.4"
                  step="0.05"
                  value={bodyScale}
                  onChange={(e) => setBodyScale(Number(e.target.value))}
                  className="w-full touch-none py-1 accent-plonkPink"
                />
              </label>
              <Hint>
                <p className="text-[10px] leading-relaxed text-cream/40">
                  Bigger info text, smaller picture — and the other way round.
                </p>
              </Hint>
            </div>
          )}

          {/* Words on the poster */}
          <div className={hideCopyInputs ? "hidden" : ""}>
            <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
              Words on the poster
            </p>
            <Hint>
              <p className="mb-2 text-[10px] leading-relaxed text-cream/40">
                The name, date and time come from the event above. These two are
                optional — leave them blank and the poster is just the name, the
                picture and the date.
              </p>
            </Hint>
            <div className="space-y-2">
              <label className="block">
                <span className="mb-1 flex items-center justify-between gap-2 text-[10px] text-cream/45">
                  <span>Information (optional)</span>
                  <button
                    type="button"
                    onClick={() => setShowDetail((v) => !v)}
                    title="Show or hide the line under the title"
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider transition ${
                      showDetail
                        ? "border-plonkTeal/60 bg-plonkTeal/15 text-plonkTeal"
                        : "border-cream/20 text-cream/50 hover:bg-cream/5"
                    }`}
                  >
                    {showDetail ? "● On" : "Off"}
                  </button>
                </span>
                <textarea
                  value={detail}
                  disabled={!showDetail}
                  onChange={(e) => {
                    setDetailTouched(true);
                    setDetail(e.target.value);
                  }}
                  rows={4}
                  maxLength={300}
                  placeholder={
                    "Type as much as you like — it wraps onto the poster.\nPress Return for a new line, or leave a blank line for a gap."
                  }
                  className={`w-full resize-y rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs leading-relaxed text-cream placeholder:text-cream/35 ${
                    showDetail ? "" : "opacity-40"
                  }`}
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-[10px] text-cream/45">
                  Price (optional)
                </span>
                <input
                  value={price}
                  onChange={(e) => {
                    setPriceTouched(true);
                    setPrice(e.target.value);
                  }}
                  maxLength={60}
                  placeholder="e.g. £6 per team · £5 on the door · Free entry"
                  className="w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs text-cream placeholder:text-cream/35"
                />
              </label>
            </div>
            {(isDeal || allowFooter) && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-[10px] text-cream/45">
                    Bottom line (optional)
                  </span>
                  {allowFooter ? (
                    // A booking invitation carries the venue address here, over
                    // as many lines as you type — each line is sized to fill the
                    // width, so two short lines read bigger than one long one.
                    <textarea
                      value={footer}
                      onChange={(e) => {
                        setFooterTouched(true);
                        setFooter(e.target.value);
                      }}
                      rows={2}
                      maxLength={80}
                      placeholder={"407 MENTMORE TERRACE\nLONDON FIELDS · E8 3PH"}
                      className="w-full resize-none rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs leading-snug text-cream placeholder:text-cream/35"
                    />
                  ) : (
                    <input
                      value={footer}
                      onChange={(e) => {
                        setFooterTouched(true);
                        setFooter(e.target.value);
                      }}
                      maxLength={40}
                      placeholder="e.g. £10 / FREE ENTRY / DEAL OF THE DAY"
                      className="w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs text-cream placeholder:text-cream/35"
                    />
                  )}
                  <span className="mt-1 block text-[9px] leading-relaxed text-cream/35">
                    {allowFooter
                      ? "The lines along the very bottom — e.g. the venue address. Put it on two lines (press Return) and it reads bigger. Leave blank to keep the usual “NO DICE · date” line."
                      : "Replaces the “NO DICE · date” line at the foot — on the poster, the zine cover and the printed flyer. Leave blank to keep the usual line."}
                  </span>
                </label>
                {isDeal && (
                  <label className="block">
                    <span className="mb-1 block text-[10px] text-cream/45">
                      Day shown (optional)
                    </span>
                    <input
                      value={dayLabel}
                      onChange={(e) => {
                        setDayTouched(true);
                        setDayLabel(e.target.value);
                      }}
                      maxLength={40}
                      placeholder="e.g. TUESDAYS / MON-THURS"
                      className="w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs text-cream placeholder:text-cream/35"
                    />
                    <span className="mt-1 block text-[9px] leading-relaxed text-cream/35">
                      The day on the bottom line (a deal repeats, so a single date
                      would be wrong). Blank shows the event date.
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Export + save */}
          <div className="space-y-2 border-t border-cream/10 pt-4">
            {isDeal && (
              <Hint>
                <p className="mb-1 rounded-lg border border-plonkYellow/25 bg-plonkYellow/5 p-2 text-[10px] leading-relaxed text-cream/60">
                  This is a <strong className="text-plonkYellow">deal</strong>, so
                  its poster is built page-shaped. Saving it puts it on
                  nodice.bar/events and makes it the front cover of the printed
                  drinks zine — where it&apos;s flipped to black ink on the
                  coloured paper, so a light colour here reads cleanest.
                </p>
              </Hint>
            )}
            {onSave && (
              <>
                {currentPosterUrl && !showSaved && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-cream/12 bg-ink/50 p-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={currentPosterUrl}
                      alt=""
                      className="h-12 w-10 shrink-0 rounded border border-cream/15 object-cover"
                    />
                    <p className="text-[10px] leading-relaxed text-cream/55">
                      This event already has this artwork. Saving the poster
                      replaces it (you&apos;ll be asked first).
                    </p>
                  </div>
                )}
                {showSaved ? (
                  <Hint>
                    <p className="rounded-lg border border-cream/12 bg-ink/40 px-3 py-2 text-[10px] leading-relaxed text-cream/55">
                      Showing the poster already saved on this event. Press{" "}
                      <span className="font-bold text-cream">✎ Edit / replace</span>{" "}
                      on the poster above to change it — nothing is saved over until
                      you do.
                    </p>
                  </Hint>
                ) : (
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={saveToEvent}
                      className="w-full rounded-full bg-plonkTeal px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
                    >
                      {busy === "save" ? "Saving…" : `✓ ${saveLabel}`}
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={savePosterFile}
                      className="w-full rounded-full border border-cream/25 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-cream/90 transition hover:bg-cream/5 disabled:opacity-40"
                    >
                      {busy === "download"
                        ? "Saving…"
                        : "⬇ Save poster to your computer"}
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={savePrintFile}
                      className="w-full rounded-full border border-cream/25 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-cream/90 transition hover:bg-cream/5 disabled:opacity-40"
                    >
                      {busy === "print"
                        ? "Saving…"
                        : "⬇ Save print version · black on coloured paper"}
                    </button>
                  </div>
                )}
                {saveHint && (
                  <Hint>
                    <p className="text-[10px] leading-relaxed text-cream/45">
                      {saveHint}
                    </p>
                  </Hint>
                )}
              </>
            )}
            {/* The maker now also has a single "Save poster to your computer"
                button (next to Save onto this event) that downloads the colour
                poster as it's being built, so a poster can be grabbed mid-edit
                (founder, 23 Dec 2026). The FULL set of export sizes — story, the
                prints — still lives in the event form (PosterDownloads), working
                on the saved poster, per the founder's 26 Oct rule that the sized
                exports stay outside the maker. */}
          </div>
        </div>
      </div>

      {/* Library picker — handles its own full-screen portal. */}
      {showLibrary && (
        <MediaPicker
          onClose={() => setShowLibrary(false)}
          onPick={(value) => {
            setShowLibrary(false);
            setDone("");
            if (photos.length >= MAX_PHOTOS) {
              setErr(`You can put up to ${MAX_PHOTOS} pictures on a poster.`);
              return;
            }
            const url = typeof value === "string" ? value : value.src;
            // A library image already has a storage URL — it doubles as the
            // persisted source photo.
            const p = makePhoto(url, url.split("/").pop() || "", url);
            setPhotos((ps) => [...ps, p]);
            setSelId(p.id);
            setErr("");
          }}
        />
      )}
    </div>
  );
}
