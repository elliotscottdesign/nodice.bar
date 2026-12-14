"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import MediaPicker from "@/components/admin/MediaPicker";
import { uploadImage } from "@/lib/db/media";
import type { ImageDisplay } from "@/lib/content";
import {
  DEAL_PALETTE,
  EVENT_PALETTE,
  SIZE_LABEL,
  ensureFont,
  loadImage,
  renderEventPoster,
  downloadCanvas,
  posterName,
  type PosterSize,
  type PosterTreatment,
} from "@/lib/poster/engine";
import { renderInfoSignLandscape } from "@/lib/poster/infoSignLandscape";
import { renderQrSign } from "@/lib/poster/qrSign";

// Formats: the three portrait options use the shared poster engine; landscape
// (text left, art right) and the square QR sign use standalone renderers.
type SignFormat = PosterSize | "landscape" | "square";

// /admin/info-signs — a poster maker JUST for info signs (founder, 14 Dec 2026).
// Works like the Deals poster maker and draws from the same media library and
// brand engine, but it never saves to a deal or event — it only makes a
// downloadable artwork. Use it for notices, scorers, "how to play" cards, QR
// signs, etc.
//
// NOTE: this reuses the shared poster engine's deal layout untouched (title,
// a full-width text block, an optional photo, a bottom line, no QR), so the
// output matches the deal maker exactly. A true landscape layout (text left,
// art right) needs a new engine layout and is the next step — flagged to the
// founder.

type Pic = {
  url: string;
  img: HTMLImageElement | null;
  ox: number;
  oy: number;
  zoom: number;
};

const FORMATS: { key: SignFormat; label: string }[] = [
  { key: "ig", label: SIZE_LABEL.ig },
  { key: "story", label: SIZE_LABEL.story },
  { key: "a3", label: SIZE_LABEL.a3 },
  { key: "landscape", label: "Landscape · A4 (text left, art right)" },
  { key: "square", label: "Square QR sign · 1:1 (scan here)" },
];
const TREATMENTS: { key: PosterTreatment; label: string }[] = [
  { key: "scatter", label: "Halftone" },
  { key: "natural", label: "Photo" },
  { key: "whites", label: "Colour through" },
];
const PALETTE = [...DEAL_PALETTE, ...EVENT_PALETTE];

export default function InfoSignsClient() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [footer, setFooter] = useState("");
  const [colour, setColour] = useState(DEAL_PALETTE[0].hex);
  const [size, setSize] = useState<SignFormat>("ig");
  const [qrUrl, setQrUrl] = useState("https://nodice.bar/boardgames");
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  const [treatment, setTreatment] = useState<PosterTreatment>("scatter");
  const [textOnly, setTextOnly] = useState(false);
  const [pic, setPic] = useState<Pic | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const previewRef = useRef<HTMLCanvasElement>(null);
  const genRef = useRef(0);

  useEffect(() => {
    ensureFont();
    // The No Dice wordmark for the square QR sign (drawn solid black).
    loadImage("/nodice-wordmark.png")
      .then(setLogoImg)
      .catch(() => setLogoImg(null));
  }, []);

  // Load the picked image once.
  useEffect(() => {
    if (!pic || pic.img) return;
    let alive = true;
    loadImage(pic.url)
      .then((im) => alive && setPic((p) => (p ? { ...p, img: im } : p)))
      .catch(() => {
        if (alive) {
          setErr("Couldn't load that picture — try another.");
          setPic(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [pic]);

  const showPhoto = !textOnly && !!pic?.img;

  // One canvas maker for every format. Landscape uses the standalone renderer;
  // the rest use the shared poster engine. A3 prints as black ink (negative).
  const makeCanvas = useCallback(
    async (fmt: SignFormat): Promise<HTMLCanvasElement> => {
      if (fmt === "square") {
        return renderQrSign({
          title,
          caption: body,
          footer,
          qrUrl,
          logo: logoImg,
        });
      }
      if (fmt === "landscape") {
        return renderInfoSignLandscape({
          title,
          body,
          footer,
          colour,
          img: showPhoto ? (pic!.img as HTMLImageElement) : null,
          treatment: treatment === "natural" ? "natural" : "colour",
        });
      }
      return renderEventPoster({
        name: title || "Info",
        date: new Date().toISOString().slice(0, 10),
        detail: body || "",
        // Deal layout = title + full-width text block + optional photo + a
        // bottom line, and NO QR. Exactly the deal-maker look.
        dealLayout: true,
        textBox: !showPhoto, // no photo → the text fills the artwork area
        footer: footer.trim() ? footer.trim() : " ", // blank-ish = no NO DICE date line
        qrUrl: "", // never a QR on an info sign
        colour,
        size: fmt,
        mode: fmt === "a3" ? "negative" : "colour",
        treatment,
        imgs: showPhoto
          ? [
              {
                img: pic!.img as HTMLImageElement,
                exposure: 1,
                ox: pic!.ox,
                oy: pic!.oy,
                z: pic!.zoom,
              },
            ]
          : null,
      });
    },
    [title, body, footer, colour, treatment, showPhoto, pic, qrUrl, logoImg],
  );

  // Live preview — full-res into the canvas, CSS scales it down so it stays sharp.
  useEffect(() => {
    let cancelled = false;
    const my = ++genRef.current;
    (async () => {
      try {
        const a3 = size === "a3";
        const cv = await makeCanvas(size);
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
        setErr("");
      } catch (e) {
        if (!cancelled)
          setErr(e instanceof Error ? e.message : "Couldn't draw the sign.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [makeCanvas, size]);

  async function download() {
    setBusy(true);
    setErr("");
    try {
      const a3 = size === "a3";
      const cv = await makeCanvas(size);
      if (a3) {
        // A3 is black ink on paper — give it a white backing so it prints right.
        const white = document.createElement("canvas");
        white.width = cv.width;
        white.height = cv.height;
        const wc = white.getContext("2d")!;
        wc.fillStyle = "#fff";
        wc.fillRect(0, 0, cv.width, cv.height);
        wc.drawImage(cv, 0, 0);
        await downloadCanvas(white, posterName(title || "info-sign", "", `info-${size}`));
      } else {
        await downloadCanvas(cv, posterName(title || "info-sign", "", `info-${size}`));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't make the download.");
    } finally {
      setBusy(false);
    }
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setBusy(true);
    try {
      const { public_url } = await uploadImage(f, "info-signs");
      setPic({ url: public_url, img: null, ox: 50, oy: 50, zoom: 1 });
      setTextOnly(false);
    } catch (er) {
      setErr(er instanceof Error ? er.message : "Upload failed.");
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  return (
    <div>
      <h1 className="font-display text-3xl">Info signs</h1>
      <p className="mt-2 max-w-2xl text-sm text-cream/70">
        Make a downloadable info sign — notices, scorers, how-to-play cards, QR
        signs. Same look and picture library as the deals poster maker, but it
        only makes artwork to download (it never touches the website).
      </p>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr,minmax(280px,420px)]">
        {/* ---- Controls ---- */}
        <div className="space-y-6">
          <div className="rounded-lg border border-teal/40 bg-teal/5 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-cream/55">
              Quick start
            </p>
            <button
              type="button"
              onClick={() => {
                setTitle("Board games");
                setBody(
                  "Scan here for a full list of games and our Online Rules Helper",
                );
                setFooter("");
                setQrUrl("https://nodice.bar/boardgames");
                setSize("square");
                setTextOnly(true);
              }}
              className="rounded-full border border-teal px-4 py-1.5 text-sm font-semibold text-cream hover:bg-teal/15"
            >
              🎲 Board games QR sign
            </button>
          </div>

          <Field label="Title">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. DARTS SCORER"
              className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2.5 text-base text-cream focus:border-teal focus:outline-none"
            />
          </Field>

          <Field label="Text">
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={5}
              placeholder="The main text. Write it how you want it to read."
              className="w-full resize-y rounded-lg border border-cream/20 bg-ink px-3 py-2.5 text-base text-cream focus:border-teal focus:outline-none"
            />
          </Field>

          <Field label="Bottom line (optional)">
            <input
              value={footer}
              onChange={(e) => setFooter(e.target.value)}
              placeholder="e.g. ASK AT THE BAR"
              className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2.5 text-base text-cream focus:border-teal focus:outline-none"
            />
          </Field>

          {size !== "square" && (
          <Field label="Picture">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                className="rounded-lg border border-cream/25 px-4 py-2 text-sm font-semibold hover:border-teal"
              >
                {pic ? "Change picture" : "Choose from library"}
              </button>
              <label className="cursor-pointer rounded-lg border border-cream/25 px-4 py-2 text-sm font-semibold hover:border-teal">
                Upload
                <input type="file" accept="image/*" onChange={onUpload} className="hidden" />
              </label>
              {pic && (
                <button
                  type="button"
                  onClick={() => setPic(null)}
                  className="text-sm text-cream/60 underline hover:text-cream"
                >
                  Remove
                </button>
              )}
              <label className="ml-auto flex items-center gap-2 text-sm text-cream/70">
                <input
                  type="checkbox"
                  checked={textOnly}
                  onChange={(e) => setTextOnly(e.target.checked)}
                  className="h-4 w-4 accent-teal"
                />
                Text only (no picture)
              </label>
            </div>
          </Field>
          )}

          {showPhoto && (
            <Field label="Picture style">
              <div className="flex flex-wrap gap-2">
                {TREATMENTS.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTreatment(t.key)}
                    className={`rounded-full border px-4 py-1.5 text-sm ${
                      treatment === t.key
                        ? "border-teal bg-teal/15 text-cream"
                        : "border-cream/20 text-cream/70 hover:border-cream/40"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </Field>
          )}

          {size !== "square" && (
          <Field label="Colour">
            <div className="flex flex-wrap gap-2">
              {PALETTE.map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.name}
                  onClick={() => setColour(c.hex)}
                  className={`h-8 w-8 rounded-full border-2 ${
                    colour === c.hex ? "border-cream" : "border-transparent"
                  }`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </Field>
          )}

          <Field label="Format">
            <div className="flex flex-wrap gap-2">
              {FORMATS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setSize(f.key)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs ${
                    size === f.key
                      ? "border-teal bg-teal/15 text-cream"
                      : "border-cream/20 text-cream/70 hover:border-cream/40"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </Field>

          {size === "square" && (
            <Field label="QR links to">
              <input
                value={qrUrl}
                onChange={(e) => setQrUrl(e.target.value)}
                placeholder="https://nodice.bar/boardgames"
                className="w-full rounded-lg border border-cream/20 bg-ink px-3 py-2.5 text-base text-cream focus:border-teal focus:outline-none"
              />
              <p className="mt-1.5 text-xs text-cream/50">
                Black-and-white square label for a sticker / label printer: the
                No Dice logo, your title, the text, then a big scannable QR to
                this address. Colour and picture aren&apos;t used.
              </p>
            </Field>
          )}

          {err && <p className="text-sm text-red-300">{err}</p>}

          <button
            type="button"
            onClick={download}
            disabled={busy}
            className="rounded-full bg-teal px-8 py-3 font-display text-lg uppercase tracking-wide text-ink transition hover:brightness-110 disabled:opacity-60"
          >
            {busy ? "Working…" : "⤓ Download sign"}
          </button>
        </div>

        {/* ---- Preview ---- */}
        <div>
          <div className="sticky top-6">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-cream/45">
              Preview
            </p>
            <div className="overflow-hidden rounded-xl border border-cream/15 bg-black">
              <canvas ref={previewRef} className="block h-auto w-full" />
            </div>
          </div>
        </div>
      </div>

      {pickerOpen && (
        <MediaPicker
          aspect="4/5"
          onClose={() => setPickerOpen(false)}
          onPick={(value: string | ImageDisplay) => {
            const v =
              typeof value === "string"
                ? { src: value, x: 50, y: 50, zoom: 1 }
                : value;
            setPic({ url: v.src, img: null, ox: v.x, oy: v.y, zoom: v.zoom });
            setTextOnly(false);
            setPickerOpen(false);
          }}
        />
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-cream/55">
        {label}
      </label>
      {children}
    </div>
  );
}
