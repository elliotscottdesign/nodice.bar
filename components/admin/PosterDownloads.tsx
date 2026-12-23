"use client";

// =============================================================
// PosterDownloads — download an event's poster, outside the maker
// =============================================================
// Founder rule (26 Oct): "all download option must live outside of poster
// maker - poster maker only has option to save to event". Downloading belongs
// to the event, not to an edit in progress — so these buttons sit in the event
// form and work on the poster that's ALREADY there, with nothing to remake
// first. In the maker they were disabled until a picture was loaded, which is
// why opening an event and grabbing its poster was impossible.
//
// Two routes, and it picks whichever it can:
//   • the event has a saved recipe → re-make any size on demand from the same
//     settings and the same photos, so post, story and A3 all match each other
//     and match what's live.
//   • it doesn't (an older event, or artwork uploaded by hand) → offer the
//     actual files on the event instead, so there's always something to click.
// =============================================================

import { useEffect, useRef, useState } from "react";
import Notice from "@/components/Notice";
import { parseRecipe, type PosterRecipe } from "@/components/admin/posterRecipe";
import {
  downloadCanvas,
  ensureFont,
  loadImage,
  posterName,
  renderEventPoster,
  type PosterMode,
  type PosterSize,
} from "@/lib/poster/engine";

import { Hint } from "@/components/admin/InfoMode";
function describe(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

// Save a file the event already has, as-is. No re-rendering, so what lands in
// Downloads is exactly what's live on the site.
async function downloadExisting(url: string, filename: string): Promise<void> {
  const res = await fetch(url, { mode: "cors" });
  if (!res.ok) throw new Error(`Couldn't fetch that file (${res.status}).`);
  const blob = await res.blob();
  const u = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = u;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1500);
}

const BTN =
  "w-full rounded-full px-4 py-2.5 text-xs font-bold uppercase tracking-wider transition disabled:opacity-40";

export default function PosterDownloads({
  name,
  date,
  start,
  end,
  posterUrl,
  flyerPosterUrl,
  recipe,
  isDeal,
  sourcePhotoUrl,
  subcopy,
  footer,
  qrUrl,
}: {
  name: string;
  date: string;
  start?: string | null;
  end?: string | null;
  /** The artwork currently on the event. */
  posterUrl?: string | null;
  /** The black-on-transparent print version, when the event has one. */
  flyerPosterUrl?: string | null;
  /** How the poster was built — carries every photo with its own crop. */
  recipe?: PosterRecipe | Record<string, unknown> | null;
  isDeal?: boolean;
  /** The single source photo (poster_image_url) an older poster was built from,
   *  before full recipes were saved. With it we can still render the proper
   *  black-on-paper print (lettering inverted, photo kept as a clean B&W) even
   *  with no recipe — the poster colour doesn't matter for that print. */
  sourcePhotoUrl?: string | null;
  subcopy?: string | null;
  footer?: string | null;
  qrUrl?: string | null;
}) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const [ready, setReady] = useState(false);
  const imgsRef = useRef<HTMLImageElement[]>([]);

  const r = parseRecipe(recipe as Record<string, unknown> | null);
  // Re-making a size needs the photos it was built from.
  const canRemake = !!r.photos?.length;
  const photoKey = (r.photos ?? []).map((p) => p.sourceUrl).join("|");
  // No full recipe, but the single source photo survives → we can still render
  // the proper black-on-paper print (the poster colour is irrelevant for it).
  const canRebuildNegative = !canRemake && !!sourcePhotoUrl;

  useEffect(() => {
    let alive = true;
    setReady(false);
    imgsRef.current = [];
    const list = r.photos ?? [];
    if (!list.length) return;
    ensureFont();
    Promise.all(list.map((p) => loadImage(p.sourceUrl)))
      .then((imgs) => {
        if (!alive) return;
        imgsRef.current = imgs;
        setReady(true);
      })
      .catch(() => {
        // Not fatal — the "file on the event" buttons still work.
        if (alive) setReady(false);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoKey]);

  async function remake(size: PosterSize, mode: PosterMode, tag: string) {
    const imgs = imgsRef.current;
    const list = r.photos ?? [];
    if (!imgs.length) return;
    setBusy(tag);
    setErr("");
    setDone("");
    try {
      const ok = await ensureFont();
      if (!ok)
        throw new Error(
          "The poster typeface didn't load, so the download would come out in the wrong font. Reload the page and try again.",
        );
      // Two print copies share the A3 size (3508×4961): 'colour' is the full-
      // colour poster (colour art on black), 'negative' is BLACK INK ON PAPER —
      // inverted, with a 'natural' poster's photos desaturated to a real B&W
      // photo at draw time. The post and story are always colour.
      const cv = await renderEventPoster({
        name,
        date,
        start,
        end,
        detail: r.detail,
        price: r.price,
        colour: r.colour || "#FF006A",
        size,
        mode,
        treatment: r.treatment ?? "scatter",
        dealLayout: isDeal,
        textBox: isDeal ? r.textBox : undefined,
        titleScale: r.titleSize,
        bodyScale: r.bodySize,
        // Pass the stored foot line whenever the recipe has one — a booking
        // invitation keeps the venue address here, not just a deal's bottom
        // line. Without this the post / story / A3 downloads fell back to the
        // default "NO DICE · date" and dropped the address.
        footer: r.footer || undefined,
        dayLabel: isDeal ? r.dayLabel : undefined,
        // A3 QR: deals carry none (price circle owns that corner). Every other
        // event ALWAYS gets one on the print (founder 20 Nov 2026). r.qr is the
        // booking link baked in at save; undefined lets the engine fall back to
        // the event's calendar day, so a QR is drawn either way.
        qrUrl: r.qr || undefined,
        imgs: imgs.map((img, i) => ({
          img,
          exposure: list[i]?.exposure ?? 1,
          ox: list[i]?.ox ?? 0.5,
          oy: list[i]?.oy ?? 0.5,
          z: list[i]?.zoom ?? 1,
          caption: list[i]?.caption,
        })),
      });
      await downloadCanvas(cv, posterName(name, date, tag));
      setDone("Downloaded — it's in your Downloads folder.");
    } catch (e) {
      setErr(describe(e, "Couldn't make that download."));
    } finally {
      setBusy("");
    }
  }

  async function grab(url: string, tag: string, label: string) {
    setBusy(tag);
    setErr("");
    setDone("");
    try {
      await downloadExisting(url, posterName(name, date, label));
      setDone("Downloaded — it's in your Downloads folder.");
    } catch (e) {
      setErr(describe(e, "Couldn't download that file."));
    } finally {
      setBusy("");
    }
  }

  // Fallback for posters with no saved recipe (older or hand-uploaded artwork,
  // e.g. anything from before the maker remembered how it was built): we can't
  // re-lay-it-out, so we transform the finished poster image on a canvas. Post
  // is the file as-is; story pads it onto 9:16; the colour print upscales it to
  // A3 width. There's deliberately no inverted-print here — inverting a flat
  // baked image turns the photo into a negative; the proper black-on-paper
  // print (lettering only) is offered when the poster has a recipe.
  async function fromFlat(kind: "post" | "story" | "print", tag: string) {
    if (!posterUrl) return;
    setBusy(tag);
    setErr("");
    setDone("");
    try {
      if (kind === "post") {
        await downloadExisting(posterUrl, posterName(name, date, "IG-post"));
        setDone("Downloaded — it's in your Downloads folder.");
        return;
      }
      const img = await loadImage(posterUrl);
      const iw = img.naturalWidth || img.width;
      const ih = img.naturalHeight || img.height;
      if (!iw || !ih) throw new Error("Couldn't read that poster image.");
      const cv = document.createElement("canvas");
      let ctx: CanvasRenderingContext2D | null = null;
      if (kind === "story") {
        cv.width = 1080;
        cv.height = 1920;
        ctx = cv.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable.");
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, 1080, 1920);
        const w = 1080;
        const h = (w * ih) / iw;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, (1920 - h) / 2, w, h);
      } else {
        // print: upscale to A3 width (3508px @ 300dpi), keeping the poster's
        // own aspect so it stays the full artwork — in colour — at print res.
        const w = 3508;
        const h = Math.round((w * ih) / iw);
        cv.width = w;
        cv.height = h;
        ctx = cv.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable.");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, w, h);
      }
      await downloadCanvas(cv, posterName(name, date, tag));
      setDone("Downloaded — it's in your Downloads folder.");
    } catch (e) {
      setErr(describe(e, "Couldn't make that download."));
    } finally {
      setBusy("");
    }
  }

  // Proper black-on-paper print for an older poster with no recipe: re-render it
  // from the stored SOURCE photo + its words, in the engine's negative mode, so
  // the lettering inverts to black ink and the photo stays a clean B&W (never a
  // negative). The poster colour is unknown but doesn't matter here — negative
  // mode draws the lettering black whatever the colour.
  async function rebuildNegative() {
    if (!sourcePhotoUrl) return;
    setBusy("A3-print");
    setErr("");
    setDone("");
    try {
      const ok = await ensureFont();
      if (!ok)
        throw new Error(
          "The poster typeface didn't load, so the download would come out in the wrong font. Reload the page and try again.",
        );
      const img = await loadImage(sourcePhotoUrl);
      const cv = await renderEventPoster({
        name,
        date,
        start,
        end,
        detail: subcopy || "",
        price: "",
        colour: "#ffffff", // ignored in negative mode
        size: "a3",
        mode: "negative",
        treatment: "natural",
        dealLayout: isDeal,
        footer: footer || undefined,
        qrUrl: qrUrl || undefined,
        imgs: [{ img, exposure: 1, ox: 0.5, oy: 0.5, z: 1 }],
      });
      await downloadCanvas(cv, posterName(name, date, "A3-print"));
      setDone("Downloaded — it's in your Downloads folder.");
    } catch (e) {
      setErr(describe(e, "Couldn't make that download."));
    } finally {
      setBusy("");
    }
  }

  if (!posterUrl && !canRemake) {
    return (
      <p className="text-[11px] leading-relaxed text-cream/45">
        No poster on this event yet — make one in the poster maker above and the
        downloads appear here.
      </p>
    );
  }

  // The four core exports work on every poster: a recipe re-renders each size
  // properly; without one we transform the finished poster image on a canvas.
  const coreDisabled = !!busy || (canRemake && !ready);

  return (
    <div className="space-y-2">
      {err && <Notice variant="error">{err}</Notice>}
      {done && <Notice variant="success">{done}</Notice>}

      <div className="flex items-start gap-3">
        {posterUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={posterUrl}
            alt=""
            className="h-20 w-16 shrink-0 rounded border border-cream/15 object-cover"
          />
        )}
        <Hint>
          <p className="text-[11px] leading-relaxed text-cream/50">
            {canRemake
              ? "These are made from the poster that's on this event — you don't have to build it again."
              : "Made from the poster that's on this event — no need to rebuild it."}
          </p>
        </Hint>
      </div>

      {canRemake && isDeal && (
        <button
          type="button"
          disabled={coreDisabled}
          onClick={() => remake("zine", "colour", "Deal-page")}
          className={`${BTN} border border-plonkYellow/40 text-plonkYellow hover:bg-plonkYellow/10`}
        >
          {busy === "Deal-page" ? "Building…" : "⬇ Deal poster · page shape"}
        </button>
      )}
      <button
        type="button"
        disabled={coreDisabled}
        onClick={() =>
          canRemake
            ? remake("ig", "colour", "IG-post")
            : fromFlat("post", "IG-post")
        }
        className={`${BTN} bg-plonkPink text-white hover:brightness-110`}
      >
        {busy === "IG-post" ? "Building…" : "⬇ Instagram post · 1080×1350"}
      </button>
      <button
        type="button"
        disabled={coreDisabled}
        onClick={() =>
          canRemake
            ? remake("story", "colour", "IG-story")
            : fromFlat("story", "IG-story")
        }
        className={`${BTN} border border-cream/25 text-cream/90 hover:bg-cream/5`}
      >
        {busy === "IG-story" ? "Building…" : "⬇ Instagram story · 1080×1920"}
      </button>
      <button
        type="button"
        disabled={coreDisabled}
        onClick={() =>
          canRemake
            ? remake("a3", "colour", "A3-colour")
            : fromFlat("print", "A3-colour")
        }
        className={`${BTN} border border-cream/25 text-cream/90 hover:bg-cream/5`}
      >
        {busy === "A3-colour"
          ? "Building…"
          : `⬇ Print · full colour (A3${canRemake ? ", with QR" : ""})`}
      </button>
      {/* The black-on-paper print inverts the LETTERING only and keeps the photo
          as a clean B&W — that needs the poster's layers. With a recipe the
          engine does it from every layer; with no recipe but a surviving source
          photo we rebuild it from that photo. Only a flat image with no source
          photo at all can't do it (inverting the flat baked image would turn the
          photo into a negative), so the button is hidden only then. */}
      {(canRemake || canRebuildNegative) && (
        <button
          type="button"
          disabled={coreDisabled}
          onClick={() =>
            canRemake ? remake("a3", "negative", "A3-print") : rebuildNegative()
          }
          className={`${BTN} border border-cream/25 text-cream/90 hover:bg-cream/5`}
        >
          {busy === "A3-print"
            ? "Building…"
            : "⬇ Print · black on paper (A3, inverted, with QR)"}
        </button>
      )}
      {canRemake && !ready && (
        <p className="text-[10px] text-cream/40">Loading the picture…</p>
      )}

      {flyerPosterUrl && (
        <button
          type="button"
          disabled={!!busy}
          onClick={() => grab(flyerPosterUrl, "flyerfile", "print-flyer")}
          className={`${BTN} border border-cream/25 text-cream/90 hover:bg-cream/5`}
        >
          {busy === "flyerfile"
            ? "Downloading…"
            : "⬇ Print flyer · the file in the zine"}
        </button>
      )}
    </div>
  );
}
