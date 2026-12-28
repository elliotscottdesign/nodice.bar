"use client";

// =============================================================
// EnquiriesClient — the CRM pipeline board (spine, slice 1)
// =============================================================
// New → Pencilled → Confirmed → Lost. Office + bar staff raise an enquiry here
// (the "quick enquiry maker"); it moves across the board; a detail drawer holds
// the contact, notes and a comms thread. Confirming is where it will tie into a
// real event/booking + the fulfilment actions (payment link, food form, brief) —
// those land in the next slice. Reads the `enquiries` table (migration
// 20261020000001); if that isn't live yet it shows a gentle "not switched on"
// note instead of crashing.
// =============================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { confirmDialog } from "@/lib/dialog";
import Notice from "@/components/Notice";
import DatePickerInput from "@/components/admin/DatePickerInput";
import { createEvent } from "@/lib/db/eventsPlatform";

// Build a real calendar event from a confirmed enquiry and return its id. The
// event is created HIDDEN (not on the public calendar / bar page) with no
// bookings — the founder opens it in the Events admin to add artwork, tickets
// and flip it live. Category defaults to special_event (a party/one-off).
async function createEventFromEnquiry(e: Enquiry): Promise<string> {
  const ev = await createEvent({
    name: (e.event_type || e.contact_name || "Event").slice(0, 120),
    description: e.notes || null,
    external_link: null,
    poster_url: null,
    category: "special_event",
    subcategory: null,
    event_date: e.requested_date as string,
    start_time: null,
    end_time: null,
    recurrence_type: "none",
    recurrence_parent_id: null,
    recurrence_nth: null,
    recurrence_weekday: null,
    show_on_pool_schedule: false,
    show_on_events_calendar: false,
    show_on_bar_page: false,
    requires_ticket: false,
    bookable: false,
    max_attendees: e.party_size,
    registration_open: false,
    blocks_table_bookings: false,
  });
  return ev.id;
}
import {
  loadEnquiries,
  loadScannerHeartbeat,
  loadEnquiryActivity,
  loadEnquiryById,
  archiveEnquiry,
  unarchiveEnquiry,
  saveEnquiryForLater,
  unsaveEnquiry,
  setEnquiryStar,
  setEnquiryFollowup,
  clearEnquiryFollowup,
  setEnquiryPoster,
  clearEnquiryPoster,
  type Shelf,
  tidyEnquiryGmail,
  trashEnquiryGmail,
  type EnquiryActivity,
  createEnquiry,
  setEnquiryStatus,
  updateEnquiry,
  deleteEnquiry,
  loadEnquiryMessages,
  addEnquiryMessage,
  checkDateAvailability,
  type DayAvailability,
  createEnquiryPaymentLink,
  type PayLineItem,
  loadPartyBuilderSections,
  type PartyOption,
  type PartySections,
  createEnquiryBooking,
  emailPoolConfirmation,
  loadPoolPriceWindows,
  loadAddonRates,
  estimatePoolPence,
  type PoolPriceWindow,
  type NewBooking,
  sendEnquiryEmail,
  sendEnquiryReply,
  draftEnquiryReply,
  loadAiKnowledge,
  saveAiKnowledge,
  loadMySignature,
  loadSignatureConfig,
  saveSignatureConfig,
  buildSignature,
  currentUserEmail,
  type SignatureConfig,
  loadQuickLinks,
  saveQuickLinks,
  type QuickLink,
  markEnquiryPaid,
  SOURCE_LABEL,
  STATUS_LABEL,
  STATUS_ORDER,
  type Enquiry,
  type EnquiryStatus,
  type EnquirySource,
  type EnquiryMessage,
  type LeadBucket,
  type EnquiryType,
  ENQUIRY_TYPE_LABEL,
  CARD_CATEGORIES,
} from "@/lib/db/enquiries";
import {
  setBarReservationStatus,
  loadBarReservationById,
  updateBarReservation,
  setBarReservationBases,
  type DbBarReservation,
} from "@/lib/db/barReservations";
import { lockBookingOrder } from "@/lib/db/bookingOrders";
import BookingPreorder from "@/components/admin/BookingPreorder";
import EventPosterStudio from "@/components/admin/EventPosterStudio";
import PosterDownloads from "@/components/admin/PosterDownloads";
import { Hint } from "@/components/admin/InfoMode";

function describe(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback;
}

// ---- Board helpers: timing, response-state, sorting, notes ----

// When the customer last contacted us (their latest inbound, or if we have no
// messages logged, when the enquiry first landed). This is "how long it's been
// sitting with us".
function arrivalOf(e: Enquiry, act?: EnquiryActivity): Date {
  const t = act?.lastIn || e.created_at;
  return new Date(t);
}

type Flags = {
  arrival: Date;
  responded: boolean; // we've replied since their last message
  owed: boolean; // open + their ball in our court → we owe a reply
  overdue: boolean; // owed + waiting > 24h → red clock
  today: boolean; // their latest contact (or arrival) was today
};

function flagsFor(e: Enquiry, act: EnquiryActivity | undefined, now: number): Flags {
  const lastIn = act?.lastIn ? new Date(act.lastIn).getTime() : null;
  const lastOut = act?.lastOut ? new Date(act.lastOut).getTime() : null;
  const arrival = arrivalOf(e, act);
  const responded = lastOut != null && (lastIn == null || lastOut >= lastIn);
  const open = e.status === "new" || e.status === "pencilled";
  const owed = open && !responded;
  const hrs = (now - arrival.getTime()) / 3_600_000;
  const overdue = owed && hrs >= 24;
  const today = sameDay(arrival.getTime(), now);
  return { arrival, responded, owed, overdue, today };
}

// A requested date that's already gone (strictly before today).
function isPastDate(dateIso: string | null): boolean {
  if (!dateIso) return false;
  return new Date(dateIso + "T23:59:59").getTime() < Date.now();
}

function sameDay(a: number, b: number): boolean {
  const x = new Date(a);
  const y = new Date(b);
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  );
}

// Pull a number out of a free-text budget ("£1,500", "1k", "around 800") for
// sorting. Unknown → -1 so it sorts to the bottom.
function parseBudget(s: string): number {
  if (!s) return -1;
  const m = s.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*([kK])?/);
  if (!m) return -1;
  let n = parseFloat(m[1]);
  if (m[2]) n *= 1000;
  return isFinite(n) ? n : -1;
}

type SortKey = "newest" | "oldest" | "budget" | "size";
const SORT_LABEL: Record<SortKey, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  budget: "Biggest budget",
  size: "Biggest group",
};

// Suggested-genre chip styling (advisory "Could be…" tag on a card). "enquiries"
// has no chip — it's the expected default.
const GENRE_CHIP: Record<string, { label: string; cls: string }> = {
  operations: { label: "Operations", cls: "border-sky-500/40 text-sky-300" },
  partnerships: { label: "Partnership", cls: "border-fuchsia-500/40 text-fuchsia-300" },
  advertising: { label: "Advertising", cls: "border-amber-400/40 text-amber-300" },
  spam: { label: "Spam", cls: "border-red-500/50 text-red-300" },
};

function sortEnquiries(
  arr: Enquiry[],
  key: SortKey,
  act: Record<string, EnquiryActivity>,
): Enquiry[] {
  const copy = [...arr];
  copy.sort((a, b) => {
    switch (key) {
      case "oldest":
        return arrivalOf(a, act[a.id]).getTime() - arrivalOf(b, act[b.id]).getTime();
      case "budget":
        return parseBudget(b.budget) - parseBudget(a.budget);
      case "size":
        return (b.party_size ?? -1) - (a.party_size ?? -1);
      case "newest":
      default:
        return arrivalOf(b, act[b.id]).getTime() - arrivalOf(a, act[a.id]).getTime();
    }
  });
  return copy;
}

// Notes → bullet points. Split on newlines; if it's one long blob, split on
// sentence ends too. Strip any existing "- "/"• " markers.
function toBullets(text: string): string[] {
  const raw = (text || "").trim();
  if (!raw) return [];
  let parts = raw.split(/\r?\n+/).map((l) => l.trim()).filter(Boolean);
  if (parts.length === 1) {
    parts = parts[0].split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map((s) => s.trim()).filter(Boolean);
  }
  return parts.map((p) => p.replace(/^[-•*]\s*/, "")).filter(Boolean);
}

// Trim a message down to just the new, relevant text: drop the quoted
// reply-chain ("On <date> … wrote:" + >-prefixed lines) and the trailing
// signature block (after a "-- " delimiter). Returns both the clean text and
// the raw, so the UI can offer "show full email". Never returns empty when the
// raw had content — if the whole thing was quote/signature, hadMore is true and
// clean is "" so the UI shows a tidy placeholder.
function trimMessageBody(raw: string): { clean: string; hadMore: boolean } {
  const full = (raw || "").replace(/\r\n/g, "\n");
  if (!full.trim()) return { clean: "", hadMore: false };
  let lines = full.split("\n");

  const cutAt = (test: (l: string) => boolean) => {
    for (let i = 0; i < lines.length; i++) {
      if (test(lines[i])) {
        lines = lines.slice(0, i);
        return true;
      }
    }
    return false;
  };

  // Quoted-reply header: "On <date> … wrote:" (Gmail / Apple Mail).
  cutAt((l) => /^\s*On\b.*\bwrote:\s*$/i.test(l));
  // First run of quoted (">") lines onward.
  cutAt((l) => /^\s*>/.test(l));
  // "-----Original Message-----" / "From: … Sent: …" Outlook-style headers.
  cutAt((l) => /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i.test(l));
  // Signature delimiter "-- " (standard) — only cut if it's a lone marker line.
  cutAt((l) => /^--\s?$/.test(l));

  const clean = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const hadMore = clean.length < full.trim().length;
  return { clean, hadMore };
}

// A single conversation message body — shows just the new text by default,
// with a tap to reveal the full raw email (quotes + signature).
function MessageBody({ body }: { body: string }) {
  const [full, setFull] = useState(false);
  const { clean, hadMore } = trimMessageBody(body);
  const shown = full ? (body || "").replace(/\r\n/g, "\n").trim() : clean;
  return (
    <div>
      {shown ? (
        <div className="whitespace-pre-wrap text-cream/85">{shown}</div>
      ) : (
        <div className="text-[11px] italic text-cream/35">
          (No new text — just the quoted email below.)
        </div>
      )}
      {hadMore && (
        <button
          type="button"
          onClick={() => setFull((v) => !v)}
          className="mt-1 text-[9px] font-bold uppercase tracking-wider text-cream/35 hover:text-cream/60"
        >
          {full ? "Hide quoted / signature" : "Show full email"}
        </button>
      )}
    </div>
  );
}

// Inline tag picker on a board card — tap the tag to re-file the enquiry
// without opening it. Stops the click from opening the drawer.
function CardTagPicker({
  value,
  onPick,
  segment,
}: {
  value: EnquiryType | null | undefined;
  onPick: (ty: EnquiryType) => void;
  // "segment" renders as a filling part of a segmented control (used in the
  // open drawer, next to Chase) instead of a small inline pill (the card).
  segment?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      if (ref.current && !ref.current.contains(ev.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);
  const cur = value || "other";
  const isSet = !!value && value !== "other";
  // Current label — a card category if it is one, else the legacy type label.
  const curLabel =
    CARD_CATEGORIES.find((c) => c.value === cur)?.label ??
    ENQUIRY_TYPE_LABEL[cur as EnquiryType];
  return (
    <div
      ref={ref}
      className={segment ? "relative flex-1" : "relative inline-block"}
    >
      <button
        type="button"
        onClick={(ev) => {
          ev.stopPropagation();
          setOpen((v) => !v);
        }}
        title="Tap to change the category"
        className={
          segment
            ? `w-full rounded-r-full px-2 py-2 font-bold uppercase tracking-wider transition ${
                isSet
                  ? "bg-violet-500/25 text-violet-200 hover:bg-violet-500/35"
                  : "bg-violet-500/15 text-violet-300 hover:bg-violet-500/30"
              }`
            : `rounded border px-1.5 py-0.5 font-bold transition ${
                isSet
                  ? "border-cream/25 text-cream/75 hover:border-plonkTeal/60 hover:text-plonkTeal"
                  : "border-dashed border-cream/20 text-cream/35 hover:border-plonkTeal/50 hover:text-plonkTeal/80"
              }`
        }
      >
        {isSet ? curLabel : "+ Tag"}
        <span className="ml-0.5 opacity-50">▾</span>
      </button>
      {open && (
        <div
          onClick={(ev) => ev.stopPropagation()}
          className={`absolute top-full z-50 mt-1 flex max-h-72 w-44 flex-col overflow-auto rounded-lg border border-cream/15 bg-ink p-1 shadow-xl ${
            segment ? "right-0" : "left-0"
          }`}
        >
          {CARD_CATEGORIES.map((c) => (
            <button
              key={c.value}
              type="button"
              onClick={(ev) => {
                ev.stopPropagation();
                if (c.value !== cur) onPick(c.value);
                setOpen(false);
              }}
              className={`flex items-center justify-between whitespace-nowrap rounded px-2.5 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider transition ${
                c.value === cur
                  ? "bg-plonkTeal/15 text-plonkTeal"
                  : "text-cream/70 hover:bg-cream/10 hover:text-cream"
              }`}
            >
              {c.label}
              {c.value === cur && <span className="text-plonkTeal">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// A compact click-to-open dropdown menu, used for the enquiry Stage + Actions
// controls pinned to the top-left of the drawer (replacing the two full-width
// coloured button bars). Closes on outside click or Escape.
function MenuDropdown({
  label,
  btnClassName,
  align = "left",
  width = "w-52",
  children,
}: {
  label: ReactNode;
  btnClassName: string;
  align?: "left" | "right";
  width?: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (ev: MouseEvent) => {
      if (ref.current && !ref.current.contains(ev.target as Node)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={btnClassName}
      >
        {label}
        <span
          className={`ml-1.5 inline-block text-[9px] opacity-70 transition-transform ${open ? "rotate-180" : ""}`}
        >
          ▾
        </span>
      </button>
      {open && (
        <div
          className={`absolute top-full z-50 mt-1 flex max-h-80 ${width} flex-col overflow-auto rounded-lg border border-cream/15 bg-ink p-1 shadow-xl ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  onClick,
  active,
  className = "",
  children,
}: {
  onClick: () => void;
  active?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center justify-between gap-3 whitespace-nowrap rounded px-2.5 py-1.5 text-left text-[11px] font-bold uppercase tracking-wider transition ${
        active
          ? "bg-plonkTeal/15 text-plonkTeal"
          : `text-cream/75 hover:bg-cream/10 hover:text-cream ${className}`
      }`}
    >
      <span className="flex items-center gap-2">{children}</span>
      {active && <span className="text-plonkTeal">✓</span>}
    </button>
  );
}

function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <div className="px-2.5 pb-1 pt-2 text-[9px] font-bold uppercase tracking-[0.2em] text-cream/35">
      {children}
    </div>
  );
}

function MenuDivider() {
  return <div className="my-1 h-px bg-cream/10" />;
}

function escapeText(s: string): string {
  return (s || "").replace(/[&<>]/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;",
  );
}

// Plain text → simple paragraph HTML (for seeding the editor from an AI draft).
function textToParas(t: string): string {
  return (t || "")
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeText(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

const STAGE_CAPTION: Record<EnquiryStatus, string> = {
  new: "Just in — not actioned",
  pencilled: "Replied / provisionally held",
  confirmed: "Booked — becoming an event",
  lost: "Didn't go ahead",
};

// Small inline icons (no icon-lib dependency). currentColor so they tint.
function ClockIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
function MailIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}
function CheckIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}
function BookmarkIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}
function StarIcon({ filled = false, className = "" }: { filled?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L2.6 9.3l6.5-.9z" />
    </svg>
  );
}
function ArchiveIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" />
      <path d="M10 12h4" />
    </svg>
  );
}
function TrashIcon({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M6 6v14a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}
// Short arrival date, e.g. "2 Nov".
function shortDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
// How an outbound reply was sent: green "CRM" pill, or a green envelope for a
// reply typed straight into Gmail.
function ReplyVia({ via }: { via?: "crm" | "email" | null }) {
  if (via === "crm")
    return (
      <span
        title="Replied from the CRM"
        className="rounded bg-plonkTeal/20 px-1 py-0.5 text-[8px] font-bold text-plonkTeal"
      >
        CRM
      </span>
    );
  if (via === "email")
    return (
      <span
        title="Replied directly in Gmail"
        className="inline-flex items-center gap-0.5 rounded bg-plonkTeal/20 px-1 py-0.5 text-[8px] font-bold text-plonkTeal"
      >
        <MailIcon /> Email
      </span>
    );
  return null;
}

// A kitchen + bar pre-event brief, generated from what we know about the
// enquiry. Pure text so the office can read it, copy it to a staff WhatsApp,
// or print it. Lines we don't have yet (menu, allergens) are flagged as TO
// CONFIRM so nobody assumes they're sorted — the hub slice fills them in.
function buildBrief(e: Enquiry): string {
  const dateLine = e.requested_date
    ? new Date(e.requested_date + "T00:00:00").toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : e.date_flex || "TO CONFIRM";
  const head = e.party_size ? `${e.party_size} guests` : "TO CONFIRM";
  const L = (label: string, val: string) => `${label}: ${val || "—"}`;
  return [
    `NO DICE — PRE-EVENT BRIEF`,
    `${(e.event_type || "Private event").toUpperCase()}`,
    ``,
    L("Date", dateLine),
    L("Head count", head),
    L("Occasion", e.event_type),
    L("Lead contact", [e.contact_name, e.contact_phone].filter(Boolean).join(" · ")),
    L("Email", e.contact_email),
    L("Budget guide", e.budget),
    ``,
    `— KITCHEN —`,
    `Food order: TO CONFIRM (send the food-order form / attach the menu)`,
    `Allergens / dietary: TO CONFIRM`,
    `Service time: TO CONFIRM`,
    ``,
    `— BAR —`,
    `Drinks package / tab: TO CONFIRM`,
    `Arrival / setup: TO CONFIRM`,
    ``,
    `— NOTES —`,
    e.notes?.trim() || "(none)",
  ].join("\n");
}

// Status colour scheme (founder, 10 Dec): New = blue, Pencilled = yellow,
// Confirmed = green, Lost/cancelled = red. Used for card borders, the column
// headers and the drawer stage pills so the whole CRM reads by status at a
// glance.
const STATUS_STYLE: Record<EnquiryStatus, string> = {
  new: "border-sky-500/60 text-sky-300",
  pencilled: "border-amber-400/60 text-amber-300",
  confirmed: "border-emerald-500/60 text-emerald-400",
  lost: "border-red-500/55 text-red-400",
};

const STATUS_HEAD: Record<EnquiryStatus, { text: string; dot: string }> = {
  new: { text: "text-sky-300", dot: "bg-sky-400" },
  pencilled: { text: "text-amber-300", dot: "bg-amber-400" },
  confirmed: { text: "text-emerald-400", dot: "bg-emerald-400" },
  lost: { text: "text-red-400", dot: "bg-red-500" },
};

// Active-pill styling for the drawer stage mover, matching STATUS_HEAD.
const STATUS_PILL_ACTIVE: Record<EnquiryStatus, string> = {
  new: "border-sky-400 bg-sky-500/15 text-sky-300",
  pencilled: "border-amber-400 bg-amber-400/15 text-amber-300",
  confirmed: "border-emerald-400 bg-emerald-500/15 text-emerald-400",
  lost: "border-red-500 bg-red-500/15 text-red-400",
};

// Translucent colour-coded fills for the segmented stage control. Every stage
// shows its colour at all times as a soft tint (BASE); the enquiry's CURRENT
// stage is a stronger tint + an inset ring (ON). Matches the action bar below.
const STATUS_SEG_BASE: Record<EnquiryStatus, string> = {
  new: "bg-sky-500/20 text-sky-300 hover:bg-sky-500/30",
  pencilled: "bg-amber-400/20 text-amber-300 hover:bg-amber-400/30",
  confirmed: "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30",
  lost: "bg-red-500/20 text-red-300 hover:bg-red-500/30",
};
const STATUS_SEG_ON: Record<EnquiryStatus, string> = {
  new: "bg-sky-500/35 text-sky-200 ring-1 ring-inset ring-sky-400/60",
  pencilled: "bg-amber-400/35 text-amber-200 ring-1 ring-inset ring-amber-300/60",
  confirmed: "bg-emerald-500/35 text-emerald-200 ring-1 ring-inset ring-emerald-400/60",
  lost: "bg-red-500/35 text-red-200 ring-1 ring-inset ring-red-400/60",
};

const SOURCES: EnquirySource[] = [
  "bar_staff",
  "party_form",
  "email",
  "phone",
  "instagram",
  "facebook",
  "other",
];

const EMPTY = {
  contact_name: "",
  contact_email: "",
  contact_phone: "",
  event_type: "",
  party_size: "",
  requested_date: "",
  date_flex: "",
  budget: "",
  notes: "",
  source: "bar_staff" as EnquirySource,
};

function syncAgo(ms: number): string {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

// Live "is the Gmail→CRM scanner alive?" light. Polls the scanner heartbeat
// (every run stamps it) every 60s; green when it ran recently, amber if it's
// gone quiet > 15 min (the scanner pings every ~5 min) or has never pinged.
function SyncStatusChip() {
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    const load = () =>
      loadScannerHeartbeat()
        .then((v) => {
          if (alive) {
            setLastRun(v);
            setLoaded(true);
          }
        })
        .catch(() => {});
    load();
    const poll = setInterval(load, 60_000);
    const tick = setInterval(() => {
      if (alive) setNow(Date.now());
    }, 30_000);
    return () => {
      alive = false;
      clearInterval(poll);
      clearInterval(tick);
    };
  }, []);

  if (!loaded) return null;
  const ms = lastRun ? now - new Date(lastRun).getTime() : null;
  const stale = ms === null || ms > 15 * 60 * 1000;
  const label =
    ms === null ? "Email sync — awaiting first run" : `Email synced ${syncAgo(ms)}`;
  return (
    <span
      title={
        lastRun
          ? `Gmail scanner last ran ${new Date(lastRun).toLocaleString("en-GB")}`
          : "The Gmail scanner hasn't pinged yet — paste + run the updated script to light this up."
      }
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
        stale
          ? "border-amber-400/50 text-amber-300"
          : "border-emerald-500/50 text-emerald-400"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${stale ? "bg-amber-400" : "bg-emerald-400"}`}
      />
      {label}
    </span>
  );
}

export default function EnquiriesClient() {
  const [enquiries, setEnquiries] = useState<Enquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState({ ...EMPTY });
  const [openId, setOpenIdRaw] = useState<string | null>(null);
  // Which enquiries have been opened, and when (epoch ms). Persisted locally so
  // "unopened" survives refreshes. An enquiry counts as unopened if it's never
  // been opened, or a newer customer reply has landed since it last was — so a
  // green letter nags you to deal with it in the Saved / Follow-up piles.
  const [openedMap, setOpenedMap] = useState<Record<string, number>>({});
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem("ndb_crm_opened_v1");
      if (raw) setOpenedMap(JSON.parse(raw));
    } catch {}
  }, []);
  const markOpened = useCallback((id: string) => {
    setOpenedMap((prev) => {
      const next = { ...prev, [id]: Date.now() };
      try {
        window.localStorage.setItem("ndb_crm_opened_v1", JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);
  // Opening the drawer marks it read.
  const setOpenId = useCallback(
    (id: string | null) => {
      if (id) markOpened(id);
      setOpenIdRaw(id);
    },
    [markOpened],
  );
  const [bucket, setBucket] = useState<LeadBucket>("venue");
  const [typeFilter, setTypeFilter] = useState<EnquiryType | "all">("all");
  // Genre filter. The genre the brain assigns is only a SUGGESTION ("could
  // be…") — the human sorts/deletes. So the board shows EVERYTHING by default
  // (nothing auto-hidden); flip this to focus on one genre. null genre = not
  // yet classified.
  const [genreFilter, setGenreFilter] = useState<string>("all");
  // Name / email search box (the only board that lacked one). Client-side,
  // case-insensitive substring — matches the golf/table/pool pages.
  const [search, setSearch] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [sigOpen, setSigOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [activity, setActivity] = useState<Record<string, EnquiryActivity>>({});
  const [sortBy, setSortBy] = useState<SortKey>("newest");
  // Float starred enquiries to the top of each column. On by default; the
  // toggle (persisted) turns the forced order off so cards sit in plain sort
  // order. Starring a card still works with it off — it just doesn't jump.
  const [starTop, setStarTop] = useState(true);
  useEffect(() => {
    if (typeof window === "undefined") return;
    setStarTop(window.localStorage.getItem("ndb_enq_star_top") !== "0");
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    window.localStorage.setItem("ndb_enq_star_top", starTop ? "1" : "0");
  }, [starTop]);
  const [onlyOwed, setOnlyOwed] = useState(false);
  const [shelf, setShelf] = useState<Shelf>("active");
  const showArchived = shelf !== "active"; // in a side view (archived/saved)
  const [undo, setUndo] = useState<{ id: string; name: string; kind: "archived" | "saved" } | null>(null);
  // Re-evaluate "today / overdue" against a clock that ticks each minute.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setErr("");
    try {
      const [list, act] = await Promise.all([
        loadEnquiries({ shelf }),
        loadEnquiryActivity().catch(() => ({})),
      ]);
      setEnquiries(list);
      setActivity(act);
    } catch (e) {
      setErr(describe(e, "Couldn't load enquiries."));
    } finally {
      setLoading(false);
    }
  }, [shelf]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Deep link: /admin/enquiries?open=<id> opens that enquiry's detail drawer
  // (used by the "View enquiry" link on the booking pages). Read it once on
  // mount, then strip it from the URL so closing the drawer / refreshing
  // doesn't force it back open.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("open");
    if (!id) return;
    setOpenId(id);
    params.delete("open");
    const qs = params.toString();
    window.history.replaceState(
      null,
      "",
      window.location.pathname + (qs ? `?${qs}` : ""),
    );
  }, []);

  // If the deep-linked enquiry isn't in the current board list (e.g. it was
  // archived), fetch that one row directly so the drawer can still open it.
  const [extraOpen, setExtraOpen] = useState<Enquiry | null>(null);
  useEffect(() => {
    if (!openId || enquiries.some((e) => e.id === openId)) {
      setExtraOpen(null);
      return;
    }
    let cancelled = false;
    loadEnquiryById(openId)
      .then((e) => {
        if (!cancelled) setExtraOpen(e);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [openId, enquiries]);

  // Reload when switching between active / archived / saved views.
  useEffect(() => {
    reload();
  }, [shelf, reload]);

  const bucketCounts = useMemo(() => {
    let venue = 0;
    let wacky = 0;
    for (const e of enquiries) {
      if ((e.lead_bucket || "venue") === "wacky_works") wacky++;
      else venue++;
    }
    return { venue, wacky };
  }, [enquiries]);

  const byStatus = useMemo(() => {
    const m: Record<EnquiryStatus, Enquiry[]> = {
      new: [],
      pencilled: [],
      confirmed: [],
      lost: [],
    };
    const term = search.trim().toLowerCase();
    for (const e of enquiries) {
      if ((e.lead_bucket || "venue") !== bucket) continue;
      if (genreFilter !== "all" && (e.genre || "enquiries") !== genreFilter)
        continue;
      if (typeFilter !== "all" && (e.enquiry_type || "other") !== typeFilter)
        continue;
      if (onlyOwed && !flagsFor(e, activity[e.id], nowMs).owed) continue;
      if (
        term &&
        !`${e.contact_name} ${e.contact_email}`.toLowerCase().includes(term)
      )
        continue;
      m[e.status].push(e);
    }
    // Newest-first by default; "Must respond" surfaces the longest-waiting first.
    const key: SortKey = onlyOwed ? "oldest" : sortBy;
    for (const st of STATUS_ORDER) {
      m[st] = sortEnquiries(m[st], key, activity);
      // In the Follow up view, order by the chase date so overdue chases sit
      // at the top of each column.
      if (shelf === "followup") {
        m[st].sort(
          (a, b) =>
            (a.followup_at ? new Date(a.followup_at).getTime() : Infinity) -
            (b.followup_at ? new Date(b.followup_at).getTime() : Infinity),
        );
      }
      // Float starred cards to the top of the column, keeping the order within
      // the starred / unstarred groups (stable partition). Toggle off = plain
      // order. "Must respond" always leads with the longest-waiting, so leave
      // that untouched.
      if (starTop && !onlyOwed) {
        m[st] = [
          ...m[st].filter((e) => e.starred_at),
          ...m[st].filter((e) => !e.starred_at),
        ];
      }
    }
    return m;
  }, [enquiries, bucket, genreFilter, typeFilter, onlyOwed, sortBy, starTop, activity, nowMs, shelf, search]);

  // How many open enquiries we owe a reply on, in this bucket (the badge count).
  const owedCount = useMemo(() => {
    let n = 0;
    for (const e of enquiries) {
      if ((e.lead_bucket || "venue") !== bucket) continue;
      if (flagsFor(e, activity[e.id], nowMs).owed) n++;
    }
    return n;
  }, [enquiries, bucket, activity, nowMs]);

  // Pencilled enquiries whose date has already passed — stale holds to tidy away.
  const pastPencilled = useMemo(
    () =>
      enquiries.filter(
        (e) =>
          (e.lead_bucket || "venue") === bucket &&
          e.status === "pencilled" &&
          isPastDate(e.requested_date),
      ),
    [enquiries, bucket],
  );

  const nameOf = (e: Enquiry) => e.contact_name || e.event_type || "enquiry";
  // Archive = not relevant → hide + tidy out of the Gmail inbox.
  async function archiveOne(e: Enquiry) {
    setEnquiries((prev) => prev.filter((x) => x.id !== e.id)); // optimistic
    setUndo({ id: e.id, name: nameOf(e), kind: "archived" });
    try {
      await archiveEnquiry(e.id);
      tidyEnquiryGmail(e.id).catch(() => {}); // clear from Gmail inbox too
    } catch (err) {
      setErr(describe(err, "Couldn't archive."));
      await reload();
    }
  }
  // Delete = stronger than archive. Takes it off the board AND moves its email
  // to the Gmail bin (recoverable there for 30 days). Confirmed, not undo-toast,
  // because binning the email is harder to reverse. The enquiry row itself is
  // archived (restorable from the Archived view), so any linked booking is kept.
  async function deleteOne(e: Enquiry) {
    if (
      !(await confirmDialog(
        `Delete “${nameOf(e)}”?\n\nThis takes it off the board and moves its email to the Gmail bin (you can still get it back from the bin for 30 days).`,
      ))
    )
      return;
    setEnquiries((prev) => prev.filter((x) => x.id !== e.id)); // optimistic
    try {
      await archiveEnquiry(e.id);
      trashEnquiryGmail(e.id).catch(() => {}); // bin the email too
    } catch (err) {
      setErr(describe(err, "Couldn't delete."));
      await reload();
    }
  }
  // Star / unstar — flips the gold star and floats the card to the top of its
  // column (while "Star on top" is on). Optimistic; the row stays on its shelf.
  async function toggleStarOne(e: Enquiry) {
    const now = e.starred_at ? null : new Date().toISOString();
    setEnquiries((prev) =>
      prev.map((x) => (x.id === e.id ? { ...x, starred_at: now } : x)),
    );
    try {
      await setEnquiryStar(e.id, !e.starred_at);
    } catch (err) {
      setErr(describe(err, "Couldn't star that."));
      await reload();
    }
  }
  // Save for later = clear from the list but LEAVE the email in Gmail.
  async function saveOne(e: Enquiry) {
    setEnquiries((prev) => prev.filter((x) => x.id !== e.id)); // optimistic
    setUndo({ id: e.id, name: nameOf(e), kind: "saved" });
    try {
      await saveEnquiryForLater(e.id);
    } catch (err) {
      setErr(describe(err, "Couldn't save."));
      await reload();
    }
  }

  // Follow up = chase on a date. Default 7 days out; moves it to the Follow up
  // section. Passing a date changes it.
  async function followupOne(e: Enquiry, dateIso?: string) {
    try {
      await setEnquiryFollowup(e.id, dateIso);
      await reload();
    } catch (err) {
      setErr(describe(err, "Couldn't set a follow-up."));
    }
  }
  // Done with the follow-up → back onto the active board.
  async function clearFollowupOne(id: string) {
    try {
      await clearEnquiryFollowup(id);
      await reload();
    } catch (err) {
      setErr(describe(err, "Couldn't clear the follow-up."));
    }
  }

  // Bulk-archive every pencilled enquiry whose date has passed.
  async function archivePastPencilled() {
    const list = pastPencilled;
    if (!list.length) return;
    if (
      !(await confirmDialog(
        `Archive ${list.length} pencilled enquir${list.length === 1 ? "y" : "ies"} whose date has already passed? You can restore them from the Archived view.`,
      ))
    )
      return;
    const ids = new Set(list.map((e) => e.id));
    setEnquiries((prev) => prev.filter((x) => !ids.has(x.id))); // optimistic
    try {
      for (const e of list) {
        await archiveEnquiry(e.id);
        tidyEnquiryGmail(e.id).catch(() => {});
      }
    } catch (err) {
      setErr(describe(err, "Couldn't archive some of them."));
    }
    await reload();
  }
  async function restoreOne(id: string, from: "archived" | "saved") {
    try {
      if (from === "saved") await unsaveEnquiry(id);
      else await unarchiveEnquiry(id);
      setUndo(null);
      await reload();
    } catch (err) {
      setErr(describe(err, "Couldn't restore."));
    }
  }

  // Type counts within the current bucket, for the filter chips.
  const typeCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of enquiries) {
      if ((e.lead_bucket || "venue") !== bucket) continue;
      const k = e.enquiry_type || "other";
      c[k] = (c[k] || 0) + 1;
    }
    return c;
  }, [enquiries, bucket]);

  // Genre counts within the current bucket (null = enquiries), for the filter.
  const genreCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const e of enquiries) {
      if ((e.lead_bucket || "venue") !== bucket) continue;
      const k = e.genre || "enquiries";
      c[k] = (c[k] || 0) + 1;
    }
    return c;
  }, [enquiries, bucket]);

  async function saveNew() {
    if (!draft.contact_name.trim() && !draft.event_type.trim()) {
      setErr("Give the enquiry at least a name or an event type.");
      return;
    }
    setBusy(true);
    setErr("");
    try {
      await createEnquiry({
        ...draft,
        party_size: draft.party_size ? Number(draft.party_size) : null,
        requested_date: draft.requested_date || null,
        status: "new",
      });
      setDraft({ ...EMPTY });
      setCreating(false);
      await reload();
    } catch (e) {
      setErr(describe(e, "Couldn't save the enquiry."));
    } finally {
      setBusy(false);
    }
  }

  async function move(id: string, status: EnquiryStatus) {
    setBusy(true);
    setErr("");
    try {
      const enq = enquiries.find((e) => e.id === id);
      // Confirming with a date + no event yet → auto-create the linked event
      // (founder: enquiries should flow into confirmed events automatically).
      if (
        status === "confirmed" &&
        enq &&
        enq.linked_kind !== "event" &&
        enq.requested_date
      ) {
        const eventId = await createEventFromEnquiry(enq);
        await updateEnquiry(id, {
          status,
          linked_kind: "event",
          linked_id: eventId,
        });
      } else {
        await setEnquiryStatus(id, status);
        if (status === "confirmed" && enq && !enq.requested_date) {
          setErr(
            "Confirmed — add a date in the enquiry to auto-create its event.",
          );
        }
      }
      await reload();
    } catch (e) {
      setErr(describe(e, "Couldn't update the enquiry."));
    } finally {
      setBusy(false);
    }
  }

  // Re-tag an enquiry straight from its card (no need to open the drawer).
  async function setType(id: string, ty: EnquiryType) {
    setEnquiries((prev) =>
      prev.map((e) => (e.id === id ? { ...e, enquiry_type: ty } : e)),
    ); // optimistic — chip flips instantly
    try {
      await updateEnquiry(id, { enquiry_type: ty });
    } catch (e) {
      setErr(describe(e, "Couldn't change the tag."));
      await reload();
    }
  }

  const open =
    enquiries.find((e) => e.id === openId) ||
    (extraOpen && extraOpen.id === openId ? extraOpen : null);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-3xl">Enquiries</h1>
            <SyncStatusChip />
          </div>
          <Hint>
            <p className="mt-1 max-w-2xl text-xs text-cream/55">
              Every lead in one place. <b className="text-cream/75">New</b> = just
              in, not actioned · <b className="text-cream/75">Pencilled</b> =
              replied / holding a date · <b className="text-cream/75">Confirmed</b>{" "}
              = booked (becomes a real event) · <b className="text-cream/75">Lost</b>{" "}
              = didn’t go ahead. The red <ClockIcon className="inline" /> clock
              means it’s been waiting over 24h for a reply.
            </p>
          </Hint>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAiOpen((v) => !v)}
            className="rounded-full border border-cream/25 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/70 transition hover:border-cream/50"
          >
            {aiOpen ? "Close" : "✨ AI knowledge"}
          </button>
          <button
            type="button"
            onClick={() => setSigOpen((v) => !v)}
            className="rounded-full border border-cream/25 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/70 transition hover:border-cream/50"
          >
            {sigOpen ? "Close" : "✍ Signature"}
          </button>
          <button
            type="button"
            onClick={() => setLinksOpen((v) => !v)}
            className="rounded-full border border-cream/25 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/70 transition hover:border-cream/50"
          >
            {linksOpen ? "Close" : "🔗 Links"}
          </button>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="rounded-full bg-plonkTeal px-4 py-2 text-xs font-bold uppercase tracking-wider text-ink transition hover:brightness-110"
          >
            {creating ? "Close" : "+ New enquiry"}
          </button>
        </div>
      </div>

      {aiOpen && <AiKnowledgeEditor />}
      {sigOpen && <SignatureEditor />}
      {linksOpen && <QuickLinksEditor />}

      {/* Pipeline switch: normal venue enquiries vs Wacky Works course-builds */}
      <div className="flex items-center gap-2">
        {(
          [
            ["venue", "Venue enquiries", bucketCounts.venue],
            ["wacky_works", "Wacky Works (course builds)", bucketCounts.wacky],
          ] as [LeadBucket, string, number][]
        ).map(([b, label, count]) => (
          <button
            key={b}
            type="button"
            onClick={() => setBucket(b)}
            className={`rounded-full border px-4 py-1.5 text-xs font-bold uppercase tracking-wider transition ${
              bucket === b
                ? "border-plonkTeal bg-plonkTeal/15 text-plonkTeal"
                : "border-cream/15 text-cream/55 hover:border-cream/40"
            }`}
          >
            {label}{" "}
            <span className="ml-1 opacity-60">{count}</span>
          </button>
        ))}
      </div>

      {/* Search by name / email (client-side substring) */}
      <div className="flex flex-wrap gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or email…"
          className="min-w-[220px] flex-1 rounded-full border border-cream/15 bg-ink/40 px-4 py-1.5 text-xs text-cream placeholder:text-cream/40 focus:border-plonkPink focus:outline-none"
        />
      </div>

      {/* Genre filter — show only real enquiries by default; the rest
          (operations / partnerships / advertising / spam) are kept but hidden. */}
      <div className="flex items-center gap-2">
        <label className="text-[10px] font-bold uppercase tracking-wider text-cream/50">
          Show
        </label>
        <select
          value={genreFilter}
          onChange={(e) => setGenreFilter(e.target.value)}
          className="rounded-full border border-cream/20 bg-ink px-3 py-1.5 text-xs font-semibold text-cream focus:border-plonkPink focus:outline-none"
        >
          {([
            ["enquiries", "Enquiries"],
            ["operations", "Operations"],
            ["partnerships", "Partnerships"],
            ["advertising", "Advertising"],
            ["spam", "Spam"],
          ] as [string, string][]).map(([g, label]) => (
            <option key={g} value={g}>
              {label} ({genreCounts[g] || 0})
            </option>
          ))}
          <option value="all">
            Everything ({Object.values(genreCounts).reduce((a, b) => a + b, 0)})
          </option>
        </select>
      </div>

      {/* Type filter — dropdown of the types present in this bucket */}
      <div className="flex items-center gap-2">
        <label className="text-[10px] font-bold uppercase tracking-wider text-cream/50">
          Type
        </label>
        <select
          value={typeFilter}
          onChange={(e) =>
            setTypeFilter(e.target.value as EnquiryType | "all")
          }
          className="rounded-full border border-cream/20 bg-ink px-3 py-1.5 text-xs font-semibold text-cream focus:border-plonkPink focus:outline-none"
        >
          <option value="all">
            All types ({Object.values(typeCounts).reduce((a, b) => a + b, 0)})
          </option>
          {(Object.keys(ENQUIRY_TYPE_LABEL) as EnquiryType[])
            .filter((ty) => (typeCounts[ty] || 0) > 0)
            .map((ty) => (
              <option key={ty} value={ty}>
                {ENQUIRY_TYPE_LABEL[ty]} ({typeCounts[ty]})
              </option>
            ))}
        </select>
      </div>

      {/* Controls: must-respond, sort, and Active / Saved / Archived views */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setOnlyOwed((v) => !v);
            setShelf("active");
          }}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
            onlyOwed
              ? "border-red-500 bg-red-500/15 text-red-400"
              : "border-cream/15 text-cream/55 hover:border-cream/40"
          }`}
          title="Only enquiries waiting on a reply from us"
        >
          <ClockIcon /> Must respond
          <span className={onlyOwed ? "text-red-300" : "text-cream/40"}>
            {owedCount}
          </span>
        </button>

        <label className="inline-flex items-center gap-1.5 rounded-full border border-cream/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/55">
          <span className="opacity-60">Sort</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            disabled={onlyOwed}
            className="bg-transparent text-cream outline-none disabled:opacity-40"
          >
            {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
              <option key={k} value={k} className="bg-ink text-cream">
                {SORT_LABEL[k]}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          onClick={() => setStarTop((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider transition ${
            starTop
              ? "border-plonkYellow/60 text-plonkYellow"
              : "border-cream/15 text-cream/55 hover:border-cream/40"
          }`}
          title={starTop ? "Starred enquiries sit at the top — click to turn that off" : "Let starred enquiries float to the top of each column"}
        >
          <StarIcon filled={starTop} /> Star on top
        </button>

        {/* view switch */}
        <div className="inline-flex overflow-hidden rounded-full border border-cream/15">
          {(
            [
              ["active", "Active"],
              ["followup", "Follow up"],
              ["saved", "Saved"],
              ["archived", "Archived"],
            ] as [Shelf, string][]
          ).map(([s, lbl]) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setShelf(s);
                setOnlyOwed(false);
              }}
              className={`px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
                shelf === s
                  ? "bg-plonkTeal/20 text-plonkTeal"
                  : "text-cream/55 hover:bg-cream/5"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {shelf === "followup" && (
          <span className="text-[10px] uppercase tracking-wider text-cream/40">
            Chasing on a date · due ones turn amber and rise to the top · ✓ on a card when done
          </span>
        )}
        {shelf === "saved" && (
          <span className="text-[10px] uppercase tracking-wider text-cream/40">
            Set aside for later — still in Gmail · ↩ on a card to bring back
          </span>
        )}
        {shelf === "archived" && (
          <span className="text-[10px] uppercase tracking-wider text-cream/40">
            Not-relevant / tidied from Gmail · ↩ on a card to restore
          </span>
        )}

        {shelf === "active" && pastPencilled.length > 0 && (
          <button
            type="button"
            onClick={archivePastPencilled}
            className="rounded-full border border-plonkYellow/50 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-plonkYellow transition hover:bg-plonkYellow/10"
            title="Archive pencilled enquiries whose date has already passed"
          >
            Tidy past-dated pencilled
            <span className="ml-1 opacity-70">{pastPencilled.length}</span>
          </button>
        )}
      </div>

      {undo && shelf === "active" && (
        <div className="flex items-center justify-between rounded-lg border border-cream/15 bg-ink/50 px-3 py-2 text-xs text-cream/70">
          <span>{undo.kind === "saved" ? "Saved" : "Archived"} “{undo.name}”.</span>
          <button
            type="button"
            onClick={() => restoreOne(undo.id, undo.kind)}
            className="font-bold uppercase tracking-wider text-plonkTeal hover:underline"
          >
            Undo
          </button>
        </div>
      )}

      {err && <Notice variant="error">{err}</Notice>}

      {/* Quick enquiry maker */}
      {creating && (
        <div className="rounded-xl border border-plonkTeal/25 bg-ink/40 p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Contact name">
              <input
                value={draft.contact_name}
                onChange={(e) =>
                  setDraft({ ...draft, contact_name: e.target.value })
                }
                className={inputCls}
                placeholder="Who's asking"
              />
            </Field>
            <Field label="Email">
              <input
                value={draft.contact_email}
                onChange={(e) =>
                  setDraft({ ...draft, contact_email: e.target.value })
                }
                className={inputCls}
                placeholder="name@email.com"
              />
            </Field>
            <Field label="Phone">
              <input
                value={draft.contact_phone}
                onChange={(e) =>
                  setDraft({ ...draft, contact_phone: e.target.value })
                }
                className={inputCls}
                placeholder="07…"
              />
            </Field>
            <Field label="What they want">
              <input
                value={draft.event_type}
                onChange={(e) =>
                  setDraft({ ...draft, event_type: e.target.value })
                }
                className={inputCls}
                placeholder="Birthday · corporate · pool comp…"
              />
            </Field>
            <Field label="Party size">
              <input
                value={draft.party_size}
                onChange={(e) =>
                  setDraft({ ...draft, party_size: e.target.value })
                }
                inputMode="numeric"
                className={inputCls}
                placeholder="e.g. 12"
              />
            </Field>
            <Field label="Date (or leave blank)">
              <DatePickerInput
                value={draft.requested_date}
                onChange={(iso) => setDraft({ ...draft, requested_date: iso })}
              />
            </Field>
            <Field label="Flexible dates">
              <input
                value={draft.date_flex}
                onChange={(e) =>
                  setDraft({ ...draft, date_flex: e.target.value })
                }
                className={inputCls}
                placeholder="any Fri in Nov…"
              />
            </Field>
            <Field label="Budget">
              <input
                value={draft.budget}
                onChange={(e) => setDraft({ ...draft, budget: e.target.value })}
                className={inputCls}
                placeholder="£…"
              />
            </Field>
            <Field label="Source">
              <select
                value={draft.source}
                onChange={(e) =>
                  setDraft({ ...draft, source: e.target.value as EnquirySource })
                }
                className={inputCls}
              >
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABEL[s]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Notes" className="sm:col-span-2 lg:col-span-3">
              <textarea
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                rows={2}
                className={inputCls}
                placeholder="Anything they said…"
              />
            </Field>
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              onClick={saveNew}
              disabled={busy}
              className="rounded-full bg-plonkTeal px-5 py-2 text-xs font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
            >
              {busy ? "Saving…" : "Save enquiry"}
            </button>
          </div>
        </div>
      )}

      {/* Pipeline board */}
      {loading ? (
        <p className="text-sm text-cream/50">Loading…</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-4">
          {STATUS_ORDER.map((st) => (
            <div
              key={st}
              className="rounded-xl border border-cream/10 bg-ink/30 p-2"
            >
              <div className="mb-2 px-1">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <span
                      className={`h-2 w-2 rounded-full ${STATUS_HEAD[st].dot}`}
                    />
                    <span
                      className={`text-[11px] font-bold uppercase tracking-widest ${STATUS_HEAD[st].text}`}
                    >
                      {STATUS_LABEL[st]}
                    </span>
                  </span>
                  <span className="text-[11px] text-cream/40">
                    {byStatus[st].length}
                  </span>
                </div>
                <p className="mt-0.5 text-[9px] uppercase tracking-wider text-cream/30">
                  {STAGE_CAPTION[st]}
                </p>
              </div>
              <div className="space-y-2">
                {byStatus[st].map((e) => {
                  const f = flagsFor(e, activity[e.id], nowMs);
                  const followupDue =
                    !!e.followup_at &&
                    new Date(e.followup_at).getTime() <= nowMs;
                  // "Needs opening" nag for the later piles (Saved / Follow-up):
                  // never opened, or a newer reply has landed since we last did.
                  const lastSeen = openedMap[e.id];
                  const lastIn = activity[e.id]?.lastIn;
                  const unopened =
                    !lastSeen ||
                    (!!lastIn && new Date(lastIn).getTime() > lastSeen);
                  const showUnopened =
                    unopened && (shelf === "saved" || shelf === "followup");
                  return (
                    <div
                      key={e.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setOpenId(e.id)}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          setOpenId(e.id);
                        }
                      }}
                      className={`group relative block w-full cursor-pointer rounded-lg border bg-ink/50 p-2.5 text-left transition hover:border-cream/40 ${
                        STATUS_STYLE[e.status]
                      } ${followupDue ? "bg-amber-400/5" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-sm font-bold text-cream">
                            {showUnopened && (
                              <span
                                title="Not opened yet — needs dealing with"
                                className="shrink-0 text-teal-400"
                              >
                                <MailIcon />
                              </span>
                            )}
                            <span className="truncate">
                              {e.contact_name || e.event_type || "Untitled enquiry"}
                            </span>
                          </div>
                          {e.event_type && e.contact_name && (
                            <div className="truncate text-[11px] text-cream/60">
                              {e.event_type}
                            </div>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {/* Star — floats this card to the top of the column */}
                          <button
                            type="button"
                            title={e.starred_at ? "Starred — sits at the top. Click to unstar." : "Star — float to the top of this column"}
                            aria-pressed={!!e.starred_at}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              toggleStarOne(e);
                            }}
                            className={`rounded border p-1 transition ${
                              e.starred_at
                                ? "border-plonkYellow/60 text-plonkYellow"
                                : "border-cream/20 text-cream/40 hover:border-plonkYellow/60 hover:text-plonkYellow"
                            }`}
                          >
                            <StarIcon filled={!!e.starred_at} />
                          </button>
                          {/* >24h with no reply from us */}
                          {f.overdue && (
                            <span title="Waiting over 24h — needs a reply" className="text-red-500">
                              <ClockIcon />
                            </span>
                          )}
                          {/* we've replied */}
                          {f.responded && !f.overdue && (
                            <span title="We've replied" className="text-plonkTeal/70">
                              <CheckIcon />
                            </span>
                          )}
                          {/* follow up done (followup view) · restore (saved/archived) · save+archive+followup (active) */}
                          {shelf === "followup" ? (
                            <button
                              type="button"
                              title="Done — move back to the active board"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                clearFollowupOne(e.id);
                              }}
                              className="rounded border border-cream/20 px-1.5 py-0.5 text-[10px] font-bold text-plonkTeal transition hover:bg-plonkTeal/10"
                            >
                              ✓ Done
                            </button>
                          ) : shelf !== "active" ? (
                            <>
                              <button
                                type="button"
                                title="Bring back to the board"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  restoreOne(e.id, shelf === "saved" ? "saved" : "archived");
                                }}
                                className="rounded border border-cream/20 px-1.5 py-0.5 text-[10px] font-bold text-cream/70 transition hover:bg-cream/10"
                              >
                                ↩ Restore
                              </button>
                              <button
                                type="button"
                                title="Delete — move its email to the Gmail bin"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  deleteOne(e);
                                }}
                                className="rounded border border-cream/20 p-1 text-cream/50 transition hover:border-red-500/60 hover:text-red-400"
                              >
                                <TrashIcon />
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                title="Follow up — chase in 7 days (change the date in the enquiry)"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  followupOne(e);
                                }}
                                className="rounded border border-cream/20 p-1 text-cream/50 transition hover:border-amber-400/60 hover:text-amber-300"
                              >
                                <ClockIcon />
                              </button>
                              <button
                                type="button"
                                title="Save for later — keeps the email in Gmail, clears it from this list"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  saveOne(e);
                                }}
                                className="rounded border border-cream/20 p-1 text-cream/50 transition hover:border-plonkTeal/60 hover:text-plonkTeal"
                              >
                                <BookmarkIcon />
                              </button>
                              <button
                                type="button"
                                title="Archive — hide as not relevant and clear it out of the Gmail inbox"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  archiveOne(e);
                                }}
                                className="rounded border border-cream/20 p-1 text-cream/50 transition hover:border-red-500/60 hover:text-red-400"
                              >
                                <ArchiveIcon />
                              </button>
                              <button
                                type="button"
                                title="Delete — take it off the board and move its email to the Gmail bin"
                                onClick={(ev) => {
                                  ev.stopPropagation();
                                  deleteOne(e);
                                }}
                                className="rounded border border-cream/20 p-1 text-cream/50 transition hover:border-red-500/60 hover:text-red-400"
                              >
                                <TrashIcon />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-wider text-cream/45">
                        {/* when it came in — on every card */}
                        <span
                          className={f.today ? "font-bold text-plonkTeal" : "text-cream/55"}
                          title={`Came in ${f.arrival.toLocaleString("en-GB")}`}
                        >
                          {f.today ? "Today" : shortDate(f.arrival)}
                        </span>
                        {e.followup_at && (
                          <span
                            className={
                              followupDue
                                ? "font-bold text-amber-300"
                                : "text-amber-300/70"
                            }
                            title={`Follow up ${new Date(e.followup_at).toLocaleString("en-GB")}`}
                          >
                            ⏰ {followupDue ? "due " : ""}
                            {shortDate(new Date(e.followup_at))}
                          </span>
                        )}
                        <CardTagPicker
                          value={e.enquiry_type}
                          onPick={(ty) => setType(e.id, ty)}
                        />
                        {/* Suggested genre — advisory only ("could be…"); the
                            human confirms by keeping, archiving or deleting. */}
                        {e.genre && e.genre !== "enquiries" && GENRE_CHIP[e.genre] && (
                          <span
                            className={`rounded border px-1.5 py-0.5 font-bold ${GENRE_CHIP[e.genre].cls}`}
                            title="Auto-sorter's guess — check and keep, archive or delete"
                          >
                            Could be {GENRE_CHIP[e.genre].label}
                          </span>
                        )}
                        {e.requested_date && (
                          <span
                            className={
                              e.status === "pencilled" && isPastDate(e.requested_date)
                                ? "font-bold text-plonkYellow"
                                : ""
                            }
                          >
                            for {e.requested_date}
                            {e.status === "pencilled" && isPastDate(e.requested_date)
                              ? " · past"
                              : ""}
                          </span>
                        )}
                        {e.party_size ? <span>· {e.party_size}p</span> : null}
                        {e.budget ? <span>· {e.budget}</span> : null}
                        <span>· {SOURCE_LABEL[e.source]}</span>
                      </div>
                      {/* response state line */}
                      {!showArchived && (e.status === "new" || e.status === "pencilled") && (
                        <div className="mt-1 text-[9px] font-bold uppercase tracking-wider">
                          {f.overdue ? (
                            <span className="text-red-400">● Needs a reply</span>
                          ) : f.owed ? (
                            <span className="text-plonkYellow">● Awaiting our reply</span>
                          ) : (
                            <span className="text-plonkTeal/70">● Replied</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {byStatus[st].length === 0 && (
                  <p className="px-1 py-2 text-[11px] text-cream/30">—</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {open && (
        <EnquiryDrawer
          enquiry={open}
          onClose={() => setOpenId(null)}
          onMove={move}
          onReload={reload}
          onSavedField={async (patch) => {
            try {
              await updateEnquiry(open.id, patch);
              await reload();
            } catch (e) {
              setErr(describe(e, "Couldn't save."));
            }
          }}
          onDelete={async () => {
            const hasBooking =
              open.linked_kind === "booking" && !!open.linked_id;
            if (
              !(await confirmDialog(
                `Delete this enquiry? It's removed from the CRM and its email is archived out of the Gmail inbox (not binned).${hasBooking ? " Its linked booking is also cancelled (removed from reservations)." : ""} This can't be undone.`,
              ))
            )
              return;
            try {
              // If it became a real booking, cancel that too so it drops off
              // the reservations / arrivals view.
              if (hasBooking) {
                await setBarReservationStatus(open.linked_id, "cancelled").catch(
                  () => {},
                );
              }
              // Clear it out of the Gmail inbox first (while we still have its
              // id), then remove the enquiry from the CRM.
              await tidyEnquiryGmail(open.id).catch(() => {});
              await deleteEnquiry(open.id);
              setOpenId(null);
              await reload();
            } catch (e) {
              setErr(describe(e, "Couldn't delete."));
            }
          }}
          onArchive={() => {
            archiveOne(open);
            setOpenId(null);
          }}
          onSave={() => {
            saveOne(open);
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}

// The knowledge the "Draft with AI" button reads — venue facts, prices, golf
// FAQs, house style. Editable here so the office keeps the AI accurate.
function AiKnowledgeEditor() {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    loadAiKnowledge()
      .then((v) => setText(v))
      .catch(() => setText(""))
      .finally(() => setLoaded(true));
  }, []);

  async function save() {
    setBusy(true);
    setMsg("");
    try {
      await saveAiKnowledge(text);
      setMsg("Saved — the AI will use this from now on.");
    } catch (e) {
      setMsg(describe(e, "Couldn't save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-cream/15 bg-ink/40 p-4">
      <p className="text-[11px] font-bold uppercase tracking-widest text-cream/70">
        AI knowledge
      </p>
      <Hint>
        <p className="mt-1 max-w-2xl text-xs text-cream/55">
          What the <span className="text-plonkTeal">✨ Draft with AI</span> button
          knows when it writes a reply — venue facts, prices, golf FAQs, house
          style. Keep it accurate; the AI never invents prices or dates it isn’t
          given here (it leaves a [bracket] for you instead).
        </p>
      </Hint>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={14}
        disabled={!loaded}
        placeholder={loaded ? "" : "Loading…"}
        className={`${inputCls} mt-3 font-mono text-xs leading-relaxed`}
      />
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy || !loaded}
          className="rounded-full bg-plonkTeal px-5 py-2 text-xs font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save knowledge"}
        </button>
        {msg && <span className="text-[10px] text-cream/50">{msg}</span>}
      </div>
    </div>
  );
}

// A Gmail-style compose window: a big formatting editor on the left, the
// conversation on the right for reference. Sends rich HTML via enquiry-reply.
function ComposeModal({
  enquiry,
  messages,
  onClose,
  onSent,
}: {
  enquiry: Enquiry;
  messages: EnquiryMessage[];
  onClose: () => void;
  onSent: () => void;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [subject, setSubject] = useState(
    `Re: ${enquiry.event_type || "your No Dice enquiry"}`.slice(0, 180),
  );
  const [sig, setSig] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [imgOpen, setImgOpen] = useState(false);
  const [imgUrl, setImgUrl] = useState("");
  const [quickLinks, setQuickLinks] = useState<QuickLink[]>([]);

  useEffect(() => {
    loadQuickLinks().then(setQuickLinks).catch(() => setQuickLinks([]));
  }, []);

  // Seed the editor: greeting + blank line + signature (like Gmail). Caret
  // lands on the blank line, ready to type.
  useEffect(() => {
    let on = true;
    loadMySignature()
      .then((s) => {
        if (!on) return;
        setSig(s);
        const first = escapeText((enquiry.contact_name || "there").split(" ")[0]);
        if (editorRef.current) {
          editorRef.current.innerHTML =
            `<p>Hi ${first},</p><p><br></p>` + (s ? `<p><br></p>${s}` : "");
          placeCaret();
        }
      })
      .catch(() => {
        if (on && editorRef.current)
          editorRef.current.innerHTML = `<p>Hi there,</p><p><br></p>`;
      });
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enquiry.id]);

  function placeCaret() {
    try {
      const ed = editorRef.current;
      if (!ed) return;
      ed.focus();
      const ps = ed.querySelectorAll("p");
      const target = ps[1] || ps[0];
      if (target) {
        const r = document.createRange();
        r.selectNodeContents(target);
        r.collapse(true);
        const s = window.getSelection();
        s?.removeAllRanges();
        s?.addRange(r);
      }
    } catch {
      /* caret nicety only */
    }
  }

  function exec(cmd: string, val?: string) {
    editorRef.current?.focus();
    document.execCommand(cmd, false, val);
  }
  function saveSel() {
    const s = window.getSelection();
    if (s && s.rangeCount) savedRange.current = s.getRangeAt(0).cloneRange();
  }
  function restoreSel() {
    const s = window.getSelection();
    if (s && savedRange.current) {
      s.removeAllRanges();
      s.addRange(savedRange.current);
    }
  }
  function openLink() {
    saveSel();
    setImgOpen(false);
    setLinkUrl("");
    setLinkOpen(true);
  }
  function addLink() {
    let u = linkUrl.trim();
    if (!u) {
      setLinkOpen(false);
      return;
    }
    if (!/^(https?:|mailto:)/i.test(u)) u = "https://" + u;
    editorRef.current?.focus();
    restoreSel();
    const sel = window.getSelection();
    if (sel && sel.toString())
      document.execCommand("createLink", false, u);
    else
      document.execCommand("insertHTML", false, `<a href="${u}">${escapeText(u)}</a>`);
    setLinkOpen(false);
  }
  function openImg() {
    saveSel();
    setLinkOpen(false);
    setImgUrl("");
    setImgOpen(true);
  }
  function addImg() {
    const u = imgUrl.trim();
    if (!u) {
      setImgOpen(false);
      return;
    }
    editorRef.current?.focus();
    restoreSel();
    document.execCommand(
      "insertHTML",
      false,
      `<img src="${u.replace(/"/g, "")}" style="max-width:100%;height:auto;" />`,
    );
    setImgOpen(false);
  }
  function insertSig() {
    if (!sig) return;
    editorRef.current?.focus();
    document.execCommand("insertHTML", false, `<p><br></p>${sig}`);
  }
  // One-tap: drop a ready-made hyperlink (label → url) at the caret.
  function insertQuickLink(l: QuickLink) {
    editorRef.current?.focus();
    const url = l.url.trim().replace(/"/g, "");
    document.execCommand(
      "insertHTML",
      false,
      `<a href="${url}">${escapeText(l.label)}</a>&nbsp;`,
    );
  }

  async function draftAi() {
    setAiBusy(true);
    setMsg("");
    try {
      const r = await draftEnquiryReply(enquiry.id);
      if (editorRef.current)
        editorRef.current.innerHTML =
          textToParas(r.draft) + (sig ? `<p><br></p>${sig}` : "");
      setMsg("AI draft ready — edit, then send.");
    } catch (e) {
      setMsg(describe(e, "Couldn't draft a reply."));
    } finally {
      setAiBusy(false);
    }
  }

  async function send() {
    const ed = editorRef.current;
    if (!ed) return;
    const html = ed.innerHTML;
    const text = (ed.innerText || "").trim();
    if (!text) {
      setMsg("Write something first.");
      return;
    }
    setBusy(true);
    setMsg("");
    try {
      const r = await sendEnquiryReply(
        enquiry.id,
        text,
        subject.trim() || undefined,
        html,
      );
      setMsg(`Sent to ${r.sent_to}`);
      onSent();
      setTimeout(onClose, 700);
    } catch (e) {
      setMsg(describe(e, "Couldn't send the reply."));
    } finally {
      setBusy(false);
    }
  }

  const TBtn = ({
    label,
    title,
    onClick,
    active = false,
  }: {
    label: ReactNode;
    title: string;
    onClick: () => void;
    active?: boolean;
  }) => (
    <button
      type="button"
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={`rounded px-2 py-1 text-xs font-bold text-cream/70 transition hover:bg-cream/10 hover:text-cream ${
        active ? "bg-cream/10" : ""
      }`}
    >
      {label}
    </button>
  );

  // Never close on an accidental click-off — only via the cross/Discard, and
  // then only after confirming (so a half-written reply is never lost).
  async function requestClose() {
    const hasText = !!(editorRef.current?.innerText || "").trim();
    if (hasText && !busy) {
      const ok = await confirmDialog(
        "Close this message? Your reply will be lost unless you've sent it.",
      );
      if (!ok) return;
    }
    onClose();
  }

  // Esc closes the compose window (same guard as the ✕) — Leonie's request.
  // A ref keeps the listener pointed at the latest requestClose closure.
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        void requestCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-2 sm:p-6">
      <div className="flex h-full max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-cream/15 bg-ink shadow-2xl">
        {/* header */}
        <div className="flex items-center justify-between border-b border-cream/10 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
              New message · from info@nodice.bar
            </p>
            <p className="truncate text-sm font-bold text-cream">
              To: {enquiry.contact_name ? `${enquiry.contact_name} · ` : ""}
              {enquiry.contact_email}
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            className="shrink-0 rounded-full border border-cream/20 px-3 py-1 text-xs font-bold uppercase tracking-widest text-cream/70 hover:border-cream/40"
          >
            Close
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          {/* compose column */}
          <div className="flex min-w-0 flex-1 flex-col">
            {/* subject */}
            <div className="border-b border-cream/10 px-4 py-2">
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Subject"
                className="w-full bg-transparent text-sm font-bold text-cream outline-none placeholder:text-cream/30"
              />
            </div>
            {/* toolbar */}
            <div className="flex flex-wrap items-center gap-0.5 border-b border-cream/10 px-3 py-1.5">
              <TBtn label={<b>B</b>} title="Bold (⌘B)" onClick={() => exec("bold")} />
              <TBtn label={<i>I</i>} title="Italic (⌘I)" onClick={() => exec("italic")} />
              <TBtn label={<u>U</u>} title="Underline (⌘U)" onClick={() => exec("underline")} />
              <span className="mx-1 h-4 w-px bg-cream/15" />
              <TBtn label="• List" title="Bulleted list" onClick={() => exec("insertUnorderedList")} />
              <TBtn label="1. List" title="Numbered list" onClick={() => exec("insertOrderedList")} />
              <span className="mx-1 h-4 w-px bg-cream/15" />
              <TBtn label="🔗 Link" title="Insert link" onClick={openLink} />
              <TBtn label="🖼 Image" title="Insert image by URL" onClick={openImg} />
              <TBtn label="✍ Signature" title="Insert signature" onClick={insertSig} />
              <span className="mx-1 h-4 w-px bg-cream/15" />
              <TBtn label="Clear" title="Clear formatting" onClick={() => exec("removeFormat")} />
            </div>
            {/* quick links — one tap drops a ready-made hyperlink */}
            {quickLinks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-cream/10 px-3 py-2">
                <span className="mr-0.5 text-[9px] font-bold uppercase tracking-widest text-cream/35">
                  Add link
                </span>
                {quickLinks.map((l, i) => (
                  <button
                    key={i}
                    type="button"
                    title={l.url}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => insertQuickLink(l)}
                    className="rounded-full border border-plonkTeal/40 bg-plonkTeal/5 px-2.5 py-1 text-[11px] font-bold text-plonkTeal transition hover:bg-plonkTeal/15"
                  >
                    + {l.label}
                  </button>
                ))}
              </div>
            )}
            {/* link / image inline inputs */}
            {(linkOpen || imgOpen) && (
              <div className="flex items-center gap-2 border-b border-cream/10 bg-ink/60 px-3 py-2">
                <input
                  autoFocus
                  value={linkOpen ? linkUrl : imgUrl}
                  onChange={(e) =>
                    linkOpen ? setLinkUrl(e.target.value) : setImgUrl(e.target.value)
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") (linkOpen ? addLink : addImg)();
                    if (e.key === "Escape") {
                      setLinkOpen(false);
                      setImgOpen(false);
                    }
                  }}
                  placeholder={linkOpen ? "Paste a link (https://…)" : "Paste an image URL (https://…)"}
                  className="flex-1 rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-xs text-cream outline-none"
                />
                <button
                  type="button"
                  onClick={linkOpen ? addLink : addImg}
                  className="rounded-full bg-plonkTeal px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink"
                >
                  Add
                </button>
              </div>
            )}
            {/* editor */}
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              role="textbox"
              aria-multiline
              className="compose-editor min-h-[220px] flex-1 overflow-y-auto px-4 py-3 text-sm leading-relaxed text-cream/90 outline-none"
            />
            {/* footer */}
            <div className="flex flex-wrap items-center gap-2 border-t border-cream/10 px-4 py-3">
              <button
                type="button"
                onClick={send}
                disabled={busy || aiBusy}
                className="rounded-full bg-plonkTeal px-5 py-2 text-xs font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
              >
                {busy ? "Sending…" : "Send"}
              </button>
              <button
                type="button"
                onClick={draftAi}
                disabled={aiBusy || busy}
                className="rounded-full border border-plonkTeal/50 px-4 py-2 text-xs font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/10 disabled:opacity-40"
              >
                {aiBusy ? "Drafting…" : "✨ Draft with AI"}
              </button>
              <button
                type="button"
                onClick={requestClose}
                className="rounded-full border border-cream/20 px-4 py-2 text-xs font-bold uppercase tracking-wider text-cream/60 hover:border-cream/40"
              >
                Discard
              </button>
              {msg && <span className="text-[11px] text-cream/55">{msg}</span>}
            </div>
          </div>

          {/* thread column (review) */}
          <div className="hidden w-72 shrink-0 flex-col border-l border-cream/10 bg-ink/40 md:flex">
            <p className="border-b border-cream/10 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-cream/45">
              Conversation
            </p>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
              {messages.length === 0 && (
                <p className="text-[11px] text-cream/30">No messages yet.</p>
              )}
              {[...messages].reverse().map((m) => (
                <div
                  key={m.id}
                  className="rounded-lg border border-cream/10 bg-ink/50 p-2 text-[11px]"
                >
                  <div className="mb-0.5 flex flex-wrap items-center gap-1 text-[9px] uppercase tracking-wider">
                    <span
                      className={
                        m.direction === "out"
                          ? "text-plonkTeal/80"
                          : m.direction === "in"
                            ? "text-plonkYellow"
                            : "text-cream/50"
                      }
                    >
                      {m.direction === "out" ? "No Dice" : m.direction === "in" ? "Customer" : "Note"}
                    </span>
                    {m.direction === "out" && <ReplyVia via={m.via} />}
                    <span>· {new Date(m.created_at).toLocaleDateString("en-GB")}</span>
                  </div>
                  <div className="whitespace-pre-wrap text-cream/80">{m.body}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <style>{`
        .compose-editor a { color: #1ec8b8; text-decoration: underline; }
        .compose-editor ul { list-style: disc; padding-left: 1.3em; margin: 0 0 10px; }
        .compose-editor ol { list-style: decimal; padding-left: 1.3em; margin: 0 0 10px; }
        .compose-editor p { margin: 0 0 10px; }
        .compose-editor img { max-width: 100%; height: auto; border-radius: 6px; }
      `}</style>
    </div>
  );
}

// Edit the email signature (HTML) used by the compose window.
function SignatureEditor() {
  const [cfg, setCfg] = useState<SignatureConfig | null>(null);
  const [rows, setRows] = useState<{ email: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [myEmail, setMyEmail] = useState("");

  useEffect(() => {
    Promise.all([loadSignatureConfig(), currentUserEmail()])
      .then(([c, email]) => {
        setCfg(c);
        setMyEmail(email);
        setRows(Object.entries(c.names).map(([email, name]) => ({ email, name })));
      })
      .catch(() => setCfg({ footer: "", title: "Bookings Manager", names: {} }));
  }, []);

  function setRow(i: number, patch: Partial<{ email: string; name: string }>) {
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  async function save() {
    if (!cfg) return;
    setBusy(true);
    setMsg("");
    try {
      const names: Record<string, string> = {};
      for (const r of rows) {
        const e = r.email.trim().toLowerCase();
        const n = r.name.trim();
        if (e && n) names[e] = n;
      }
      const next = { ...cfg, names };
      await saveSignatureConfig(next);
      setCfg(next);
      setMsg("Saved — each person signs with their own name now.");
    } catch (e) {
      setMsg(describe(e, "Couldn't save."));
    } finally {
      setBusy(false);
    }
  }

  if (!cfg) return <div className="rounded-xl border border-cream/15 bg-ink/40 p-4 text-xs text-cream/50">Loading…</div>;

  const previewName =
    cfg.names[myEmail] ||
    rows.find((r) => r.email.trim().toLowerCase() === myEmail)?.name ||
    rows[0]?.name ||
    "The No Dice Team";

  return (
    <div className="rounded-xl border border-cream/15 bg-ink/40 p-4">
      <p className="text-[11px] font-bold uppercase tracking-widest text-cream/70">
        Email signature
      </p>
      <Hint>
        <p className="mt-1 max-w-2xl text-xs text-cream/55">
          Replies sign off with <b className="text-cream/75">whoever is logged in</b> —
          the name below for their login, the shared title, then the footer. Add a
          row for each staff member (their login email → full name).
        </p>
      </Hint>

      {/* who signs — per login */}
      <div className="mt-3">
        <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-cream/45">
          Who signs ({myEmail ? `you're ${myEmail}` : "not signed in"})
        </p>
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <input
                value={r.email}
                onChange={(e) => setRow(i, { email: e.target.value })}
                placeholder="login email (e.g. leoniesands5@gmail.com)"
                className="w-64 shrink-0 rounded-md border border-cream/20 bg-ink px-2 py-1 text-xs text-cream outline-none"
              />
              <input
                value={r.name}
                onChange={(e) => setRow(i, { name: e.target.value })}
                placeholder="Full name (e.g. Leonie Sands)"
                className="flex-1 rounded-md border border-cream/20 bg-ink px-2 py-1 text-xs text-cream outline-none"
              />
              <button
                type="button"
                onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
                className="shrink-0 rounded px-2 py-1 text-xs text-red-400/70 hover:bg-red-500/10"
                title="Remove"
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => setRows((prev) => [...prev, { email: "", name: "" }])}
            className="rounded-full border border-cream/25 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-cream/70 hover:border-cream/50"
          >
            + Add person
          </button>
        </div>
      </div>

      {/* shared title + footer + live preview */}
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <div className="space-y-2">
          <label className="block text-[10px] font-bold uppercase tracking-widest text-cream/45">
            Title (same for everyone)
            <input
              value={cfg.title}
              onChange={(e) => setCfg({ ...cfg, title: e.target.value })}
              className={`${inputCls} mt-1`}
            />
          </label>
          <label className="block text-[10px] font-bold uppercase tracking-widest text-cream/45">
            Shared footer (address, links, logo — basic HTML)
            <textarea
              value={cfg.footer}
              onChange={(e) => setCfg({ ...cfg, footer: e.target.value })}
              rows={6}
              className={`${inputCls} mt-1 font-mono text-xs leading-relaxed`}
            />
          </label>
        </div>
        <div className="rounded-lg border border-cream/10 bg-ink/60 p-3">
          <p className="mb-1 text-[9px] uppercase tracking-widest text-cream/35">
            Preview (as {previewName})
          </p>
          <div
            className="text-sm text-cream/85 [&_a]:text-plonkTeal [&_a]:underline [&_p]:mb-2"
            dangerouslySetInnerHTML={{
              __html: buildSignature(myEmail, { ...cfg, names: Object.fromEntries(rows.map((r) => [r.email.trim().toLowerCase(), r.name.trim()])) }),
            }}
          />
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={save}
          disabled={busy}
          className="rounded-full bg-plonkTeal px-5 py-2 text-xs font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save signature"}
        </button>
        {msg && <span className="text-[10px] text-cream/50">{msg}</span>}
      </div>
    </div>
  );
}

// Manage the one-tap quick links shown in the compose window. Add / edit /
// remove, and drag to reorder (like the On A Roll menu).
function QuickLinksEditor() {
  const [links, setLinks] = useState<QuickLink[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const dragIndex = useRef<number | null>(null);

  useEffect(() => {
    loadQuickLinks()
      .then((l) => setLinks(l))
      .catch(() => setLinks([]))
      .finally(() => setLoaded(true));
  }, []);

  function setRow(i: number, patch: Partial<QuickLink>) {
    setLinks((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }
  function addRow() {
    setLinks((prev) => [...prev, { label: "", url: "" }]);
  }
  function removeRow(i: number) {
    setLinks((prev) => prev.filter((_, j) => j !== i));
  }
  function onDrop(to: number) {
    const from = dragIndex.current;
    dragIndex.current = null;
    if (from == null || from === to) return;
    setLinks((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  }

  async function save() {
    setBusy(true);
    setMsg("");
    try {
      const clean = links
        .map((l) => ({ label: l.label.trim(), url: l.url.trim() }))
        .filter((l) => l.label && l.url);
      await saveQuickLinks(clean);
      setLinks(clean);
      setMsg("Saved — these show in the compose window.");
    } catch (e) {
      setMsg(describe(e, "Couldn't save."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-cream/15 bg-ink/40 p-4">
      <p className="text-[11px] font-bold uppercase tracking-widest text-cream/70">
        Quick links
      </p>
      <Hint>
        <p className="mt-1 max-w-2xl text-xs text-cream/55">
          One-tap “+” buttons in the reply window — drop a ready-made hyperlink
          (the label is what the customer sees). Drag the ⠿ handle to reorder.
        </p>
      </Hint>
      <div className="mt-3 space-y-2">
        {links.map((l, i) => (
          <div
            key={i}
            draggable
            onDragStart={() => (dragIndex.current = i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => onDrop(i)}
            className="flex items-center gap-2 rounded-lg border border-cream/10 bg-ink/50 p-1.5"
          >
            <span className="cursor-grab select-none px-1 text-cream/30" title="Drag to reorder">
              ⠿
            </span>
            <input
              value={l.label}
              onChange={(e) => setRow(i, { label: e.target.value })}
              placeholder="Label (e.g. Book a table)"
              className="w-40 shrink-0 rounded-md border border-cream/20 bg-ink px-2 py-1 text-xs text-cream outline-none"
            />
            <input
              value={l.url}
              onChange={(e) => setRow(i, { url: e.target.value })}
              placeholder="https://nodice.bar/…"
              className="flex-1 rounded-md border border-cream/20 bg-ink px-2 py-1 text-xs text-cream outline-none"
            />
            <button
              type="button"
              onClick={() => removeRow(i)}
              className="shrink-0 rounded px-2 py-1 text-xs text-red-400/70 hover:bg-red-500/10"
              title="Remove"
            >
              ✕
            </button>
          </div>
        ))}
        {loaded && links.length === 0 && (
          <p className="text-[11px] text-cream/35">No quick links yet.</p>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={addRow}
          className="rounded-full border border-cream/25 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/70 hover:border-cream/50"
        >
          + Add link
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || !loaded}
          className="rounded-full bg-plonkTeal px-5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
        >
          {busy ? "Saving…" : "Save links"}
        </button>
        {msg && <span className="text-[10px] text-cream/50">{msg}</span>}
      </div>
    </div>
  );
}

// A coloured break line between the drawer's major sections — a dot, a label
// and a tinted rule, so the panel reads as distinct blocks instead of one wall
// of text. Tones are written as full literal class names so Tailwind keeps them.
const SECTION_TONES = {
  teal: { dot: "bg-plonkTeal", text: "text-plonkTeal", line: "bg-plonkTeal/25" },
  yellow: { dot: "bg-plonkYellow", text: "text-plonkYellow", line: "bg-plonkYellow/25" },
  pink: { dot: "bg-plonkPink", text: "text-plonkPink", line: "bg-plonkPink/25" },
  amber: { dot: "bg-amber-400", text: "text-amber-300", line: "bg-amber-400/25" },
  cream: { dot: "bg-cream/50", text: "text-cream/55", line: "bg-cream/15" },
} as const;

function SectionDivider({
  label,
  tone = "cream",
}: {
  label: string;
  tone?: keyof typeof SECTION_TONES;
}) {
  const t = SECTION_TONES[tone];
  return (
    <div className="mb-3 mt-7 flex items-center gap-2">
      <span className={`h-2 w-2 rounded-full ${t.dot}`} />
      <span className={`text-[11px] font-bold uppercase tracking-widest ${t.text}`}>
        {label}
      </span>
      <span className={`h-px flex-1 ${t.line}`} />
    </div>
  );
}

// Inline booking editor — when an enquiry is linked to a real table booking
// (linked_kind='booking'), load that bar_reservations row and let the office
// edit it right here: date, time, length, party size, contact + notes, and
// flip its status. Writes straight to bar_reservations via updateBarReservation
// / setBarReservationStatus, so changes show everywhere the booking appears
// (calendar, bookings list, till). No more "notes/comms only" — the CRM can
// actually change the booking.
function BookingEditSection({
  enquiry,
  onReload,
}: {
  enquiry: Enquiry;
  onReload: () => Promise<void>;
}) {
  const linked = enquiry.linked_kind === "booking" && !!enquiry.linked_id;
  const [row, setRow] = useState<DbBarReservation | null>(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [form, setForm] = useState<{
    date: string;
    time: string;
    dur: string;
    party: string;
    name: string;
    email: string;
    phone: string;
    notes: string;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    if (!linked) {
      setRow(null);
      return;
    }
    loadBarReservationById(enquiry.linked_id)
      .then((r) => {
        if (alive) setRow(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [linked, enquiry.linked_id]);

  if (!linked) return null;
  if (!row)
    return (
      <div className="rounded-lg border border-cream/10 bg-ink/40 px-3 py-2 text-xs text-cream/40">
        Loading the linked booking…
      </div>
    );

  const prettyDate = (() => {
    try {
      return new Date(`${row.reservation_date}T${row.start_time}`).toLocaleDateString(
        "en-GB",
        { weekday: "short", day: "numeric", month: "short" },
      );
    } catch {
      return row.reservation_date;
    }
  })();
  const statusTone =
    row.status === "paid" || row.status === "confirmed"
      ? "text-plonkTeal"
      : row.status === "cancelled" || row.status === "refunded"
        ? "text-red-400"
        : "text-plonkYellow";

  function startEdit() {
    if (!row) return;
    setForm({
      date: row.reservation_date,
      time: row.start_time.slice(0, 5),
      dur: String(row.duration_minutes),
      party: String(row.party_size),
      name: row.name || "",
      email: row.email || "",
      phone: row.phone || "",
      notes: row.notes || "",
    });
    setMsg(null);
    setOpen(true);
  }

  async function save() {
    if (!form || !row) return;
    setSaving(true);
    setMsg(null);
    try {
      await updateBarReservation(row.id, {
        reservation_date: form.date,
        start_time: form.time,
        duration_minutes: parseInt(form.dur, 10) || 60,
        party_size: parseInt(form.party, 10) || 2,
        name: form.name,
        email: form.email,
        phone: form.phone,
        notes: form.notes,
      });
      const fresh = await loadBarReservationById(row.id);
      if (fresh) setRow(fresh);
      setOpen(false);
      setMsg("Saved ✓ — updated everywhere this booking shows.");
      await onReload();
    } catch (e) {
      setMsg(describe(e, "Couldn't save the booking."));
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(s: DbBarReservation["status"]) {
    if (!row) return;
    setSaving(true);
    setMsg(null);
    try {
      await setBarReservationStatus(row.id, s);
      const fresh = await loadBarReservationById(row.id);
      if (fresh) setRow(fresh);
      await onReload();
    } catch (e) {
      setMsg(describe(e, "Couldn't change the status."));
    } finally {
      setSaving(false);
    }
  }

  const pillCls =
    "rounded-full border border-cream/25 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/70 transition hover:border-plonkTeal/60 hover:text-plonkTeal disabled:opacity-40";

  return (
    <div className="rounded-xl border border-plonkTeal/30 bg-plonkTeal/5 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-bold text-cream/90">
            🎟 {prettyDate} · {row.start_time.slice(0, 5)}
          </div>
          <div className="mt-0.5 text-xs text-cream/60">
            {row.party_size} {row.party_size === 1 ? "guest" : "guests"} ·{" "}
            {row.duration_minutes} min · {row.kind}
          </div>
        </div>
        <span
          className={`shrink-0 text-[10px] font-bold uppercase tracking-wider ${statusTone}`}
        >
          {row.status}
        </span>
      </div>

      {!open ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <button type="button" onClick={startEdit} className={pillCls}>
            ✏️ Edit booking
          </button>
          {row.status !== "confirmed" && (
            <button
              type="button"
              disabled={saving}
              onClick={() => changeStatus("confirmed")}
              className={pillCls}
            >
              ✓ Confirm
            </button>
          )}
          {row.status !== "cancelled" && (
            <button
              type="button"
              disabled={saving}
              onClick={() => changeStatus("cancelled")}
              className="rounded-full border border-cream/25 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/70 transition hover:border-red-500/60 hover:text-red-400 disabled:opacity-40"
            >
              Cancel booking
            </button>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {/* Big Save at the TOP-right so it's always one tap away */}
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-widest text-plonkTeal">
              Edit booking
            </span>
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className="rounded-full bg-plonkTeal px-6 py-2.5 text-sm font-bold uppercase tracking-wider text-ink shadow-lg transition hover:brightness-110 disabled:opacity-40"
            >
              {saving ? "Saving…" : "💾 Save booking"}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-cream/45">
                Date
              </span>
              <DatePickerInput
                value={form!.date}
                onChange={(iso: string) =>
                  setForm((f) => (f ? { ...f, date: iso } : f))
                }
                className="mt-0.5 w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream focus:border-plonkTeal focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-cream/45">
                Time
              </span>
              <input
                type="time"
                value={form!.time}
                onChange={(e) =>
                  setForm((f) => (f ? { ...f, time: e.target.value } : f))
                }
                className="mt-0.5 w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-cream/45">
                Length (min)
              </span>
              <input
                type="number"
                min={30}
                step={30}
                value={form!.dur}
                onChange={(e) =>
                  setForm((f) => (f ? { ...f, dur: e.target.value } : f))
                }
                className="mt-0.5 w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream"
              />
            </label>
            <label className="block">
              <span className="text-[10px] font-bold uppercase tracking-wider text-cream/45">
                Party size
              </span>
              <input
                type="number"
                min={1}
                value={form!.party}
                onChange={(e) =>
                  setForm((f) => (f ? { ...f, party: e.target.value } : f))
                }
                className="mt-0.5 w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream"
              />
            </label>
          </div>
          <input
            value={form!.name}
            onChange={(e) =>
              setForm((f) => (f ? { ...f, name: e.target.value } : f))
            }
            placeholder="Name"
            className={inputCls}
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              value={form!.email}
              onChange={(e) =>
                setForm((f) => (f ? { ...f, email: e.target.value } : f))
              }
              placeholder="Email"
              className={inputCls}
            />
            <input
              value={form!.phone}
              onChange={(e) =>
                setForm((f) => (f ? { ...f, phone: e.target.value } : f))
              }
              placeholder="Phone"
              className={inputCls}
            />
          </div>
          <textarea
            value={form!.notes}
            onChange={(e) =>
              setForm((f) => (f ? { ...f, notes: e.target.value } : f))
            }
            rows={2}
            placeholder="Booking notes…"
            className={inputCls}
          />
          {/* Big Save at the BOTTOM-right too — Cancel sits on the left */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={() => setOpen(false)}
              className="rounded-full border border-cream/20 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-cream/60 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className="rounded-full bg-plonkTeal px-6 py-2.5 text-sm font-bold uppercase tracking-wider text-ink shadow-lg transition hover:brightness-110 disabled:opacity-40"
            >
              {saving ? "Saving…" : "💾 Save booking"}
            </button>
          </div>
        </div>
      )}
      {msg && <p className="mt-2 text-[11px] text-cream/65">{msg}</p>}
    </div>
  );
}

function EnquiryDrawer({
  enquiry,
  onClose,
  onMove,
  onReload,
  onSavedField,
  onDelete,
  onArchive,
  onSave,
}: {
  enquiry: Enquiry;
  onClose: () => void;
  onMove: (id: string, status: EnquiryStatus) => void;
  onReload: () => Promise<void>;
  onSavedField: (patch: Record<string, unknown>) => Promise<void>;
  onDelete: () => void;
  onArchive: () => void;
  onSave: () => void;
}) {
  const [messages, setMessages] = useState<EnquiryMessage[]>([]);
  const [note, setNote] = useState("");
  const [notes, setNotes] = useState(enquiry.notes);
  const [editNotes, setEditNotes] = useState(false);
  const [chaseOpen, setChaseOpen] = useState(false);
  const [fulfilOpen, setFulfilOpen] = useState(false);
  // Which bottom-bar panel is expanded (notes / add-note / invitation maker).
  const [bottomPanel, setBottomPanel] = useState<
    "notes" | "note" | "invite" | null
  >(null);
  const [sending, setSending] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [showEarlier, setShowEarlier] = useState(false);
  const [avail, setAvail] = useState<DayAvailability | null>(null);
  const [availOpen, setAvailOpen] = useState(false);
  const [fuDate, setFuDate] = useState(
    enquiry.followup_at ? enquiry.followup_at.slice(0, 10) : "",
  );
  useEffect(() => {
    setFuDate(enquiry.followup_at ? enquiry.followup_at.slice(0, 10) : "");
  }, [enquiry.id, enquiry.followup_at]);

  // Esc closes the drawer (same as the Close button) — but not while the
  // compose window is on top, which handles its own Esc.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && !composeOpen) {
        ev.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composeOpen, onClose]);

  useEffect(() => {
    setAvail(null);
    const iso = enquiry.requested_date;
    if (!iso) return;
    let live = true;
    checkDateAvailability(iso)
      .then((a) => live && setAvail(a))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enquiry.requested_date]);
  const canReply = /\S+@\S+\.\S+/.test(enquiry.contact_email || "");

  async function refreshThread() {
    setMessages(await loadEnquiryMessages(enquiry.id).catch(() => []));
  }

  useEffect(() => {
    setNotes(enquiry.notes);
    setEditNotes(false);
    setChaseOpen(false);
    setFulfilOpen(false);
    setBottomPanel(null);
    loadEnquiryMessages(enquiry.id)
      .then(setMessages)
      .catch(() => setMessages([]));
  }, [enquiry.id, enquiry.notes]);

  async function addNote() {
    if (!note.trim()) return;
    setSending(true);
    try {
      await addEnquiryMessage({
        enquiry_id: enquiry.id,
        direction: "note",
        channel: "note",
        subject: "",
        body: note.trim(),
      });
      setNote("");
      setMessages(await loadEnquiryMessages(enquiry.id));
    } catch {
      /* no-op: shown empty */
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-black/70 sm:p-6">
      <div className="h-full w-full max-w-4xl overflow-y-auto border-x border-cream/15 bg-ink p-5 sm:rounded-2xl sm:border sm:shadow-2xl">
        <div className="mb-3 flex items-start justify-between gap-2">
          <h2 className="font-display text-2xl">
            {enquiry.contact_name || enquiry.event_type || "Enquiry"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-cream/20 px-3 py-1 text-xs font-bold uppercase tracking-widest text-cream/70"
          >
            Close
          </button>
        </div>

        {/* Stage + Actions — two compact dropdowns pinned to the top-left
            (founder, 28 Dec), replacing the two full-width coloured button bars.
            The Stage button shows the current stage colour-coded; its menu sets
            the stage, opens Chase, or re-files the tag. Actions holds the notes /
            invite panels and Save / Archive / Delete. */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <MenuDropdown
            width="w-52"
            label={<span>{STATUS_LABEL[enquiry.status]}</span>}
            btnClassName={`flex items-center rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider transition ${STATUS_SEG_ON[enquiry.status]}`}
          >
            {(close) => (
              <>
                <MenuLabel>Stage</MenuLabel>
                {STATUS_ORDER.map((st) => (
                  <MenuItem
                    key={st}
                    active={enquiry.status === st}
                    onClick={() => {
                      if (enquiry.status !== st) onMove(enquiry.id, st);
                      close();
                    }}
                  >
                    {STATUS_LABEL[st]}
                  </MenuItem>
                ))}
                <MenuDivider />
                <MenuItem
                  active={!!enquiry.followup_at}
                  onClick={() => {
                    setChaseOpen(true);
                    close();
                  }}
                >
                  <span className="text-orange-300">⚑</span>
                  {enquiry.followup_at ? "Chase (set)" : "Chase / follow-up"}
                </MenuItem>
                <MenuDivider />
                <MenuLabel>Tag</MenuLabel>
                {CARD_CATEGORIES.map((c) => (
                  <MenuItem
                    key={c.value}
                    active={(enquiry.enquiry_type || "other") === c.value}
                    onClick={() => {
                      onSavedField({ enquiry_type: c.value });
                      close();
                    }}
                  >
                    {c.label}
                  </MenuItem>
                ))}
              </>
            )}
          </MenuDropdown>

          <MenuDropdown
            width="w-48"
            label={<span>Actions</span>}
            btnClassName="flex items-center rounded-full border border-cream/20 bg-cream/5 px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/80 transition hover:bg-cream/10"
          >
            {(close) => {
              const n = toBullets(notes).length;
              return (
                <>
                  <MenuItem
                    active={bottomPanel === "notes"}
                    onClick={() => {
                      setBottomPanel((p) => (p === "notes" ? null : "notes"));
                      close();
                    }}
                  >
                    📝 {n ? `Notes · ${n}` : "Notes"}
                  </MenuItem>
                  <MenuItem
                    active={bottomPanel === "note"}
                    onClick={() => {
                      setBottomPanel("note");
                      close();
                    }}
                  >
                    ➕ Add note
                  </MenuItem>
                  <MenuItem
                    active={bottomPanel === "invite"}
                    onClick={() => {
                      setBottomPanel("invite");
                      close();
                    }}
                  >
                    ✉️ Invite
                  </MenuItem>
                  <MenuDivider />
                  <MenuItem
                    onClick={() => {
                      onSave();
                      close();
                    }}
                  >
                    <span className="text-emerald-300">🔖 Save for later</span>
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onArchive();
                      close();
                    }}
                  >
                    <span className="text-amber-300">🗄 Archive</span>
                  </MenuItem>
                  <MenuItem
                    onClick={() => {
                      onDelete();
                      close();
                    }}
                  >
                    <span className="text-red-300">🗑 Delete</span>
                  </MenuItem>
                </>
              );
            }}
          </MenuDropdown>
        </div>

        {bottomPanel === "notes" && (
          <div className="mt-2 rounded-lg border border-cream/10 bg-ink/40 p-2.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
                Booking notes
              </span>
              <button
                type="button"
                onClick={() => {
                  if (editNotes && notes !== enquiry.notes)
                    onSavedField({ notes });
                  setEditNotes((v) => !v);
                }}
                className="text-[10px] font-bold uppercase tracking-wider text-plonkTeal/80 hover:underline"
              >
                {editNotes ? "Done" : "Edit"}
              </button>
            </div>
            {editNotes ? (
              <>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={() => {
                    if (notes !== enquiry.notes) onSavedField({ notes });
                  }}
                  rows={4}
                  placeholder="One point per line…"
                  className={inputCls}
                />
                <p className="mt-1 text-[9px] text-cream/35">
                  One point per line — they show as bullets.
                </p>
              </>
            ) : toBullets(notes).length ? (
              <ul className="space-y-1">
                {toBullets(notes).map((b, i) => (
                  <li key={i} className="flex gap-1.5 text-sm text-cream/85">
                    <span className="text-plonkTeal/70">•</span>
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-cream/35">
                No notes yet — tap Edit to add.
              </p>
            )}
          </div>
        )}

        {bottomPanel === "note" && (
          <div className="mt-2 flex gap-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addNote();
              }}
              placeholder="Add an internal note (team only)…"
              className={inputCls}
            />
            <button
              type="button"
              onClick={addNote}
              disabled={sending}
              className="shrink-0 rounded-full border border-cream/25 px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-cream/70 disabled:opacity-40"
            >
              Add
            </button>
          </div>
        )}

        {bottomPanel === "invite" && (
          <div className="mt-2">
            <PosterSection enquiry={enquiry} onReload={onReload} defaultOpen />
          </div>
        )}

        {chaseOpen && (
          <>
        <SectionDivider label="Chase & routing" tone="amber" />

        {/* Follow up — chase this customer on a date (default 7 days). Moves it
            to the Follow up section; when the date passes it turns amber and
            rises to the top. */}
        <div className="mb-4 rounded-lg border border-cream/10 bg-ink/40 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
              Follow up
            </span>
            {enquiry.followup_at && (
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                set · {new Date(enquiry.followup_at).toLocaleDateString("en-GB")}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <div className="min-w-[150px]">
              <DatePickerInput
                value={fuDate}
                onChange={async (iso: string) => {
                  setFuDate(iso);
                  if (iso) {
                    await setEnquiryFollowup(enquiry.id, iso);
                    await onReload();
                  }
                }}
                className="w-full rounded-lg border border-cream/15 bg-ink/40 px-3 py-2 text-sm text-cream focus:border-plonkTeal focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={async () => {
                await setEnquiryFollowup(enquiry.id); // default +7 days
                await onReload();
              }}
              className="rounded-full border border-amber-400/40 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300 transition hover:bg-amber-400/10"
            >
              In 7 days
            </button>
            {enquiry.followup_at && (
              <button
                type="button"
                onClick={async () => {
                  await clearEnquiryFollowup(enquiry.id);
                  await onReload();
                }}
                className="rounded-full border border-cream/20 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cream/60 transition hover:bg-cream/5"
              >
                ✓ Done
              </button>
            )}
          </div>
        </div>

        {/* Pipeline bucket — venue vs Wacky Works course-build. Lets staff
            fix a mis-routed lead. */}
        <div className="mb-4 flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
            Pipeline
          </span>
          {(
            [
              ["venue", "Venue"],
              ["wacky_works", "Wacky Works"],
            ] as [LeadBucket, string][]
          ).map(([b, label]) => (
            <button
              key={b}
              type="button"
              onClick={() => {
                if ((enquiry.lead_bucket || "venue") !== b)
                  onSavedField({ lead_bucket: b });
              }}
              className={`rounded-full border px-3 py-1 text-[11px] font-bold uppercase tracking-wider transition ${
                (enquiry.lead_bucket || "venue") === b
                  ? "border-plonkYellow bg-plonkYellow/15 text-plonkYellow"
                  : "border-cream/15 text-cream/55 hover:border-cream/40"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Type tag — auto-set, overridable */}
        <div className="mb-4 flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
            Type
          </span>
          <select
            value={enquiry.enquiry_type || "other"}
            onChange={(e) => onSavedField({ enquiry_type: e.target.value })}
            className="rounded-md border border-cream/20 bg-ink px-2 py-1 text-xs text-cream"
          >
            {(Object.keys(ENQUIRY_TYPE_LABEL) as EnquiryType[]).map((ty) => (
              <option key={ty} value={ty}>
                {ENQUIRY_TYPE_LABEL[ty]}
              </option>
            ))}
          </select>
        </div>

        {enquiry.linked_kind === "event" && enquiry.linked_id && (
          <a
            href="/admin/events"
            className="mb-4 flex items-center justify-between rounded-lg border border-plonkTeal/40 bg-plonkTeal/10 px-3 py-2 text-xs font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/20"
          >
            <span>✓ Linked event created</span>
            <span>Open in Events →</span>
          </a>
        )}
          </>
        )}

        <SectionDivider label="Conversation" tone="pink" />

        <div>
          {messages.length > 1 && (
            <button
              type="button"
              onClick={() => setShowEarlier((v) => !v)}
              className="mb-2 text-[10px] font-bold uppercase tracking-wider text-plonkPink/80 hover:underline"
            >
              {showEarlier
                ? "▴ Hide earlier messages"
                : `▾ Show the ${messages.length - 1} earlier message${messages.length - 1 === 1 ? "" : "s"}`}
            </button>
          )}
          <div className="space-y-2">
            {(showEarlier ? [...messages].reverse() : messages.slice(-1)).map((m) => (
              <div
                key={m.id}
                className="rounded-lg border border-cream/10 bg-ink/40 p-2 text-xs"
              >
                <div className="mb-0.5 flex flex-wrap items-center gap-1.5 text-[10px] uppercase tracking-wider text-cream/40">
                  <span
                    className={
                      m.direction === "out"
                        ? "text-plonkTeal/80"
                        : m.direction === "in"
                          ? "text-plonkYellow"
                          : "text-cream/50"
                    }
                  >
                    {m.direction === "out"
                      ? "No Dice"
                      : m.direction === "in"
                        ? "Customer"
                        : "Note"}
                  </span>
                  {m.direction === "out" && <ReplyVia via={m.via} />}
                  <span>· {new Date(m.created_at).toLocaleString("en-GB")}</span>
                </div>
                <MessageBody body={m.body} />
              </div>
            ))}
            {messages.length === 0 && (
              <p className="text-[11px] text-cream/30">No notes yet.</p>
            )}
          </div>
          {/* Reply to the client — opens the full Gmail-style compose window */}
          <div className="mt-3">
            {canReply ? (
              <button
                type="button"
                onClick={() => setComposeOpen(true)}
                className="w-full rounded-lg border border-plonkTeal/40 bg-plonkTeal/5 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/15"
              >
                ✉️ Write a reply…
              </button>
            ) : (
              <p className="text-[10px] text-cream/40">
                No email on this enquiry to reply to.
              </p>
            )}
          </div>
        </div>

        {/* Booking & fulfilment — the heavy stuff (create booking, pool time,
            payment, package builder, kitchen brief). Collapsed by default and
            parked below the email thread so the drawer opens on the message. */}
        <div className="mb-3 mt-7">
          <button
            type="button"
            onClick={() => setFulfilOpen((v) => !v)}
            className="flex w-full items-center gap-2 rounded-lg border border-plonkTeal/40 bg-plonkTeal/5 px-4 py-2.5 text-plonkTeal transition hover:bg-plonkTeal/15"
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-plonkTeal" />
            <span className="text-[11px] font-bold uppercase tracking-widest text-plonkTeal">
              Booking & fulfilment
            </span>
            <span className="flex-1" />
            <span className="text-[10px] font-bold uppercase tracking-wider text-plonkTeal/70">
              {fulfilOpen ? "Hide" : "Open"}
            </span>
            <span
              className={`text-plonkTeal/70 transition-transform ${fulfilOpen ? "rotate-90" : ""}`}
            >
              ▸
            </span>
          </button>
        </div>

        {fulfilOpen && (
          <>
            {/* Calendar availability for the requested date */}
            {enquiry.requested_date && avail && (
              <div
                className={`mb-3 rounded-lg border text-xs ${
                  avail.busy
                    ? "border-plonkYellow/40 bg-plonkYellow/10"
                    : "border-plonkTeal/40 bg-plonkTeal/10"
                }`}
              >
                <button
                  type="button"
                  onClick={() => setAvailOpen((o) => !o)}
                  aria-expanded={availOpen}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-bold uppercase tracking-wider">
                      {avail.busy
                        ? "⚠ That date's getting busy"
                        : "✓ That date looks free"}
                    </span>
                    <span className="mt-1 block text-cream/70">
                      {avail.tableCount
                        ? `${avail.tableCount} table booking${avail.tableCount > 1 ? "s" : ""} (${avail.tableCovers} covers)`
                        : "No table bookings"}
                      {avail.poolCount ? ` · ${avail.poolCount} pool` : ""}
                      {avail.events.length
                        ? ` · On: ${avail.events.slice(0, 3).join(", ")}`
                        : ""}
                    </span>
                  </span>
                  {(avail.bookings.length > 0 || avail.events.length > 0) && (
                    <span className="shrink-0 pt-0.5 text-[10px] font-bold uppercase tracking-wider text-cream/50">
                      {availOpen ? "Hide ▾" : "View ▸"}
                    </span>
                  )}
                </button>
                {availOpen &&
                  (avail.bookings.length > 0 || avail.events.length > 0) && (
                    <div className="border-t border-cream/10 px-3 py-2">
                      <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-cream/50">
                        Everything on{" "}
                        {new Date(
                          enquiry.requested_date + "T00:00:00",
                        ).toLocaleDateString("en-GB", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                        })}
                      </p>
                      {avail.events.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-1">
                          {avail.events.map((e, i) => (
                            <span
                              key={i}
                              className="rounded-full bg-cream/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cream/70"
                            >
                              {e}
                            </span>
                          ))}
                        </div>
                      )}
                      {avail.bookings.length > 0 ? (
                        <ul className="space-y-1">
                          {avail.bookings.map((b) => (
                            <li
                              key={b.id}
                              className="flex items-baseline gap-2 text-[11px] text-cream/80"
                            >
                              <span className="w-10 shrink-0 tabular-nums text-cream/50">
                                {b.start_time ? b.start_time.slice(0, 5) : "—"}
                              </span>
                              <span className="min-w-0 flex-1 truncate">
                                {b.name}
                              </span>
                              <span className="shrink-0 text-cream/55">
                                {b.kind === "pool"
                                  ? "Pool"
                                  : `${b.party_size} cover${b.party_size === 1 ? "" : "s"}`}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-cream/50">
                          No table or pool bookings yet.
                        </p>
                      )}
                    </div>
                  )}
              </div>
            )}

            <FulfilmentSection enquiry={enquiry} onReload={onReload} />

            {enquiry.linked_kind === "booking" && enquiry.linked_id && (
              <div className="mt-3">
                <BookingEditSection enquiry={enquiry} onReload={onReload} />
              </div>
            )}
          </>
        )}
      </div>

      {composeOpen && (
        <ComposeModal
          enquiry={enquiry}
          messages={messages}
          onClose={() => setComposeOpen(false)}
          onSent={async () => {
            await refreshThread();
            // Refresh the board too, so the just-sent reply updates the card's
            // activity (otherwise it keeps showing "Needs a reply").
            await onReload();
          }}
        />
      )}
    </div>
  );
}

// Poster — build a branded No Dice poster for this booking (birthday, wedding,
// engagement, leaving drinks…) with the SAME maker special events / bingo use
// (EventPosterStudio). The poster is kept ON the enquiry — artwork + the recipe
// it was built from — so reopening the drawer shows the last poster instead of a
// blank maker, and it can be rebuilt/downloaded at any size. The office types a
// headline (e.g. the birthday person's name), a date and an optional time; the
// rest (photo, colour, treatment, title size, wording) is the full poster maker.
function PosterSection({
  enquiry,
  onReload,
  defaultOpen,
}: {
  enquiry: Enquiry;
  onReload: () => Promise<void>;
  defaultOpen?: boolean;
}) {
  // Reopen holds the last poster — so if one's already saved, show it.
  const [open, setOpen] = useState(defaultOpen ?? !!enquiry.poster_url);
  const recipe = (enquiry.poster_recipe || null) as Record<string, unknown> | null;
  const recStr = (k: string): string => {
    const v = recipe?.[k];
    return typeof v === "string" ? v : "";
  };
  // The venue address sits along the bottom of an invitation by default (the
  // office can edit or clear it in the maker). A saved footer wins on reopen.
  const VENUE_ADDRESS = "407 MENTMORE TERRACE\nLONDON FIELDS · E8 3PH · NODICE.BAR";
  const savedFooter = recStr("footer");

  // The poster headline / date / time. Seeded from the last saved poster if
  // there is one, otherwise from the enquiry itself. The office can make the
  // headline the birthday person's name (it needn't match the booking title).
  const [title, setTitle] = useState(
    () => recStr("_title") || enquiry.event_type || enquiry.contact_name || "",
  );
  const [date, setDate] = useState(
    () => recStr("_date") || enquiry.requested_date || "",
  );
  const [time, setTime] = useState(() => recStr("_time"));
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);

  // Reset the fields when switching to a different enquiry.
  useEffect(() => {
    setTitle(recStr("_title") || enquiry.event_type || enquiry.contact_name || "");
    setDate(recStr("_date") || enquiry.requested_date || "");
    setTime(recStr("_time"));
    setOpen(defaultOpen ?? !!enquiry.poster_url);
    setSaved("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enquiry.id]);

  async function removePoster() {
    if (
      !(await confirmDialog(
        "Take the invitation off this CRM entry? The artwork stays in the media library — this just clears it from the entry.",
        { title: "Remove invitation?", confirmLabel: "Remove", danger: false },
      ))
    )
      return;
    setBusy(true);
    try {
      await clearEnquiryPoster(enquiry.id);
      setSaved("");
      await onReload();
    } catch {
      /* no-op */
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mb-4 rounded-lg border border-cream/15 bg-ink/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-bold uppercase tracking-widest text-cream/70"
      >
        <span className="flex items-center gap-2">
          <span>🎟 Invitation maker</span>
          {enquiry.poster_url && !open && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={enquiry.poster_url}
              alt=""
              className="h-6 w-5 rounded border border-cream/20 object-cover"
            />
          )}
        </span>
        <span className="text-cream/40">{open ? "–" : "+"}</span>
      </button>
      {open && (
        <div className="space-y-3 px-3 pb-3">
          <Hint>
            <p className="text-[10px] leading-relaxed text-cream/45">
              The same poster maker the events use — for a party invitation. Fill
              in the name, date and a picture; the invitation is kept on this CRM
              entry, so it&apos;s still here when you come back, and you can
              download it below to send to the customer or print.
            </p>
          </Hint>

          {/* The three things that drive the poster — the rest (photo, colour,
              treatment, wording) is in the maker. */}
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
                Name on the invitation
              </span>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={60}
                placeholder="e.g. NAI'S BIRTHDAY"
                className="w-full rounded-md border border-cream/20 bg-ink px-3 py-2.5 text-base text-cream placeholder:text-cream/35"
              />
              <Hint>
                <span className="mt-1 block text-[9px] leading-relaxed text-cream/35">
                  The big headline. For a birthday this is usually the birthday
                  person&apos;s name — it needn&apos;t match the booking title.
                </span>
              </Hint>
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
                Date
              </span>
              <DatePickerInput
                value={date}
                onChange={(iso: string) => setDate(iso)}
                className="w-full rounded-lg border border-cream/15 bg-ink/40 px-3 py-2 text-sm text-cream focus:border-plonkTeal focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[10px] font-bold uppercase tracking-widest text-cream/50">
                Time (optional)
              </span>
              <input
                value={time}
                onChange={(e) => setTime(e.target.value)}
                maxLength={5}
                placeholder="e.g. 19:00"
                className="w-full rounded-md border border-cream/20 bg-ink px-3 py-2.5 text-base text-cream placeholder:text-cream/35"
              />
            </label>
          </div>

          {saved && <Notice variant="success">{saved}</Notice>}

          {date && title.trim() ? (
            <EventPosterStudio
              key={enquiry.id}
              name={title.trim()}
              date={date}
              start={time.trim() || null}
              description={enquiry.notes || null}
              currentPosterUrl={enquiry.poster_url || null}
              defaultRecipe={recipe}
              allowFooter
              defaultFooter={savedFooter || VENUE_ADDRESS}
              saveLabel="Save this invitation"
              saveHint="Kept on this CRM entry — reopen and it's still here. Download it below to send or print."
              onSave={async (r) => {
                setBusy(true);
                try {
                  await setEnquiryPoster(enquiry.id, {
                    poster_url: r.poster_url,
                    // Stash the headline/date/time alongside the maker's own
                    // recipe so reopening rebuilds the exact same poster.
                    poster_recipe: {
                      ...((r.poster_recipe as Record<string, unknown>) || {}),
                      _title: title.trim(),
                      _date: date,
                      _time: time.trim(),
                    },
                  });
                  setSaved("Saved — this invitation is kept on this CRM entry.");
                  await onReload();
                } finally {
                  setBusy(false);
                }
              }}
            />
          ) : (
            <p className="rounded-lg border border-dashed border-cream/20 px-3 py-4 text-center text-[11px] text-cream/50">
              Enter a name and a date above to start the invitation.
            </p>
          )}

          {/* Downloads live outside the maker (founder rule) — they work on the
              poster that's already saved on the booking. */}
          {enquiry.poster_url && (
            <div className="rounded-xl border border-cream/10 bg-ink/30 p-4">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-cream/55">
                Download this invitation
              </p>
              <PosterDownloads
                name={title.trim() || enquiry.event_type || "Poster"}
                date={date || enquiry.requested_date || ""}
                start={time.trim() || null}
                posterUrl={enquiry.poster_url}
                recipe={recipe}
              />
              <button
                type="button"
                disabled={busy}
                onClick={removePoster}
                className="mt-3 w-full rounded-full border border-cream/15 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-cream/60 transition hover:bg-cream/5 disabled:opacity-40"
              >
                Remove invitation
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// Fulfilment — the "turn a confirmed enquiry into action" block:
//  • Payment: office types the full amount → one-click Stripe payment link.
//  • Email: one-click branded email to the client (summary link + pay link).
//  • Kitchen/bar pre-event brief (copy/print).
//  • Shareable client summary link.
// Party-package builder — three sections (Food · Drinks · Entertainment) read
// LIVE from the planner sources (xmas-packages + On A Roll Xmas menu, with the
// public builder's fallbacks so it's never blank), priced per head × guests,
// plus custom rows. There's also a straight "flat total" path that bypasses the
// basket. Builds ONE Stripe link and stamps it on the enquiry.
function PartyPackageBuilder({
  enquiry,
  onReload,
}: {
  enquiry: Enquiry;
  onReload: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [sections, setSections] = useState<PartySections | null>(null);
  const [guests, setGuests] = useState(
    enquiry.party_size ? String(enquiry.party_size) : "",
  );
  const [picks, setPicks] = useState<Record<string, number>>({});
  const [custom, setCustom] = useState<
    { id: number; name: string; price: string; qty: string }[]
  >([]);
  const [flatStr, setFlatStr] = useState("");
  const [busy, setBusy] = useState(false);
  const [flatBusy, setFlatBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (open && sections === null) {
      loadPartyBuilderSections()
        .then(setSections)
        .catch(() => setSections({ food: [], drinks: [], entertainment: [] }));
    }
  }, [open, sections]);

  const g = Math.max(0, Math.round(Number(guests) || 0));
  const money = (p: number) => `£${(p / 100).toFixed(2).replace(/\.00$/, "")}`;

  const allItems = sections
    ? [...sections.food, ...sections.drinks, ...sections.entertainment]
    : [];
  const lineItems: PayLineItem[] = [];
  for (const o of allItems) {
    const n = picks[o.id] || 0;
    if (n <= 0 || g <= 0) continue;
    const quantity = o.perHead ? n * g : g;
    lineItems.push({
      name: o.perHead ? `${o.name} (×${n}/head)` : `${o.name} (${g} guests)`,
      amount_pence: Math.round(o.price * 100),
      quantity,
    });
  }
  for (const c of custom) {
    const p = Number(c.price);
    const q = Math.round(Number(c.qty) || 0);
    if (Number.isFinite(p) && p > 0 && q > 0)
      lineItems.push({
        name: (c.name || "").trim() || "Extra",
        amount_pence: Math.round(p * 100),
        quantity: q,
      });
  }
  const totalPence = lineItems.reduce(
    (s, l) => s + l.amount_pence * l.quantity,
    0,
  );

  function setPer(id: string, delta: number) {
    setPicks((prev) => ({ ...prev, [id]: Math.max(0, (prev[id] || 0) + delta) }));
  }
  function toggle(id: string) {
    setPicks((prev) => ({ ...prev, [id]: prev[id] ? 0 : 1 }));
  }

  async function createBasket() {
    if (!lineItems.length) {
      setErr("Pick at least one product and set the guest count.");
      return;
    }
    if (totalPence < 100) {
      setErr("Package total must be at least £1.");
      return;
    }
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      await createEnquiryPaymentLink(
        enquiry.id,
        totalPence,
        `${enquiry.event_type || "Party"} package`,
        lineItems,
      );
      setMsg("Combined pay link ready — it's in the payment box above, to send.");
      await onReload();
    } catch (e) {
      setErr(describe(e, "Couldn't create the package link."));
    } finally {
      setBusy(false);
    }
  }

  async function createFlat() {
    const pounds = Number(flatStr);
    if (!Number.isFinite(pounds) || pounds < 1) {
      setErr("Enter a flat total of at least £1.");
      return;
    }
    setFlatBusy(true);
    setErr("");
    setMsg("");
    try {
      await createEnquiryPaymentLink(
        enquiry.id,
        Math.round(pounds * 100),
        enquiry.event_type || undefined,
      );
      setFlatStr("");
      setMsg("Flat-total pay link ready — it's in the payment box above, to send.");
      await onReload();
    } catch (e) {
      setErr(describe(e, "Couldn't create the payment link."));
    } finally {
      setFlatBusy(false);
    }
  }

  const renderSection = (
    title: string,
    items: PartyOption[],
    emptyNote: string,
  ) => (
    <div className="space-y-1.5">
      <p className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
        {title}
      </p>
      {items.length === 0 ? (
        <p className="text-[11px] text-cream/40">{emptyNote}</p>
      ) : (
        items.map((o) =>
          o.perHead ? (
            <div
              key={o.id}
              className="flex items-center justify-between gap-2"
            >
              <span className="min-w-0 flex-1 truncate text-[12px] text-cream/85">
                {o.name}{" "}
                <span className="text-cream/45">
                  {money(Math.round(o.price * 100))}/head
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPer(o.id, -1)}
                  className="h-6 w-6 rounded-full border border-cream/20 text-cream/70 hover:bg-cream/10"
                >
                  −
                </button>
                <span className="w-5 text-center text-sm text-cream">
                  {picks[o.id] || 0}
                </span>
                <button
                  type="button"
                  onClick={() => setPer(o.id, 1)}
                  className="h-6 w-6 rounded-full border border-cream/20 text-cream/70 hover:bg-cream/10"
                >
                  +
                </button>
              </div>
            </div>
          ) : (
            <button
              key={o.id}
              type="button"
              onClick={() => toggle(o.id)}
              className={`flex w-full items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-left transition ${
                (picks[o.id] || 0) > 0
                  ? "border-plonkTeal/60 bg-plonkTeal/15"
                  : "border-cream/15 hover:bg-cream/5"
              }`}
            >
              <span className="min-w-0 flex-1 truncate text-[12px] text-cream/85">
                {o.name}{" "}
                <span className="text-cream/45">
                  {money(Math.round(o.price * 100))}/head
                </span>
              </span>
              <span
                className={`shrink-0 text-[11px] font-bold ${(picks[o.id] || 0) > 0 ? "text-plonkTeal" : "text-cream/40"}`}
              >
                {(picks[o.id] || 0) > 0 ? "Added ✓" : "Add"}
              </span>
            </button>
          ),
        )
      )}
    </div>
  );

  return (
    <div className="rounded-lg border border-plonkTeal/25 bg-plonkTeal/[0.04]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left"
      >
        <span className="text-[11px] font-bold uppercase tracking-wider text-plonkTeal">
          🎉 Build a party package
        </span>
        <span className="text-[11px] text-cream/50">
          {open ? "▾" : "▸"} food · drinks · entertainment
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-plonkTeal/15 px-3 py-3">
          {/* Guests */}
          <div className="flex items-center gap-2">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-cream/60">
              Guests
            </label>
            <input
              value={guests}
              onChange={(e) => setGuests(e.target.value)}
              inputMode="numeric"
              placeholder="e.g. 15"
              className="w-20 rounded-md border border-cream/20 bg-ink px-2 py-1 text-sm text-cream placeholder:text-cream/35"
            />
            <span className="text-[11px] text-cream/45">
              per-head prices × guests
            </span>
          </div>

          {sections === null ? (
            <p className="text-[11px] text-cream/50">Loading live options…</p>
          ) : (
            <>
              {renderSection(
                "🍔 Food (per head)",
                sections.food,
                "No food packages published in the On A Roll Xmas menu — add one as a custom row below.",
              )}
              {renderSection("🍸 Drinks (per head)", sections.drinks, "None set.")}
              {renderSection(
                "🎯 Games & entertainment (per head)",
                sections.entertainment,
                "None set.",
              )}
            </>
          )}

          {/* Custom rows — anything bespoke (separate golf/tokens, deposit, etc.) */}
          <div className="space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-widest text-cream/45">
              Custom rows
            </p>
            {custom.map((c) => (
              <div key={c.id} className="flex items-center gap-1.5">
                <input
                  value={c.name}
                  onChange={(e) =>
                    setCustom((prev) =>
                      prev.map((x) =>
                        x.id === c.id ? { ...x, name: e.target.value } : x,
                      ),
                    )
                  }
                  placeholder="Item"
                  className="min-w-0 flex-1 rounded-md border border-cream/20 bg-ink px-2 py-1 text-[12px] text-cream placeholder:text-cream/35"
                />
                <div className="relative w-20 shrink-0">
                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[12px] text-cream/50">
                    £
                  </span>
                  <input
                    value={c.price}
                    onChange={(e) =>
                      setCustom((prev) =>
                        prev.map((x) =>
                          x.id === c.id ? { ...x, price: e.target.value } : x,
                        ),
                      )
                    }
                    inputMode="decimal"
                    placeholder="0"
                    className="w-full rounded-md border border-cream/20 bg-ink py-1 pl-5 pr-1.5 text-[12px] text-cream placeholder:text-cream/35"
                  />
                </div>
                <span className="text-cream/40">×</span>
                <input
                  value={c.qty}
                  onChange={(e) =>
                    setCustom((prev) =>
                      prev.map((x) =>
                        x.id === c.id ? { ...x, qty: e.target.value } : x,
                      ),
                    )
                  }
                  inputMode="numeric"
                  placeholder="qty"
                  className="w-14 shrink-0 rounded-md border border-cream/20 bg-ink px-2 py-1 text-[12px] text-cream placeholder:text-cream/35"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCustom((prev) => prev.filter((x) => x.id !== c.id))
                  }
                  className="shrink-0 text-cream/40 hover:text-red-400"
                  aria-label="Remove row"
                >
                  ✕
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() =>
                setCustom((prev) => [
                  ...prev,
                  { id: Date.now(), name: "", price: "", qty: "1" },
                ])
              }
              className="text-[11px] font-semibold text-plonkTeal hover:underline"
            >
              + Add a custom row
            </button>
          </div>

          {/* Running total */}
          {lineItems.length > 0 && (
            <div className="space-y-1 rounded-md border border-cream/10 bg-ink/60 p-2 text-[11px] text-cream/70">
              {lineItems.map((l, i) => (
                <div key={i} className="flex justify-between gap-2">
                  <span className="min-w-0 truncate">
                    {l.name} × {l.quantity}
                  </span>
                  <span className="shrink-0 text-cream/85">
                    {money(l.amount_pence * l.quantity)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {err && <p className="text-[11px] text-red-400">{err}</p>}
          {msg && <p className="text-[11px] text-plonkTeal">{msg}</p>}

          <button
            type="button"
            onClick={createBasket}
            disabled={busy || !lineItems.length}
            className="w-full rounded-full bg-plonkTeal px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
          >
            {busy
              ? "Creating…"
              : lineItems.length
                ? `Create combined link — ${money(totalPence)}`
                : "Pick products to build a package"}
          </button>

          {/* Bypass — just set a flat total (works even when a link exists) */}
          <div className="flex items-center gap-2 border-t border-cream/10 pt-3">
            <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-cream/45">
              or flat total
            </span>
            <div className="relative flex-1">
              <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-cream/50">
                £
              </span>
              <input
                value={flatStr}
                onChange={(e) => setFlatStr(e.target.value)}
                inputMode="decimal"
                placeholder="one total, no breakdown"
                className="w-full rounded-md border border-cream/20 bg-ink py-1.5 pl-6 pr-2.5 text-sm text-cream placeholder:text-cream/35"
              />
            </div>
            <button
              type="button"
              onClick={createFlat}
              disabled={flatBusy}
              className="shrink-0 rounded-full border border-plonkTeal/60 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/15 disabled:opacity-40"
            >
              {flatBusy ? "…" : "Set total"}
            </button>
          </div>

          <p className="text-[10px] text-cream/40">
            Makes one Stripe link and stamps it on this enquiry — then send it with
            “Send client email”. Overwrites any existing link on this enquiry.
          </p>
        </div>
      )}
    </div>
  );
}

// Standalone pool-time + golf add-ons — pre-priced quick adds that build their
// own combined Stripe link (sits outside the party-package maker, founder 28 Dec).
function PoolGolfAddons({
  enquiry,
  onReload,
}: {
  enquiry: Enquiry;
  onReload: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [poolWindows, setPoolWindows] = useState<PoolPriceWindow[]>([]);
  const [golfUnit, setGolfUnit] = useState(700);
  const [golfRounds, setGolfRounds] = useState(0);
  // Pool — a real booking (blocks the slot), same inputs as the bookings
  // manager's "Add pool time": date, start time, length, locked fee + email.
  const todayIso = new Date().toISOString().slice(0, 10);
  const [poolDate, setPoolDate] = useState(enquiry.requested_date || todayIso);
  const [poolTime, setPoolTime] = useState("19:00");
  const [poolDuration, setPoolDuration] = useState("60");
  const [poolEmail, setPoolEmail] = useState(false);
  const [poolBusy, setPoolBusy] = useState(false);
  const [poolErr, setPoolErr] = useState("");
  const [poolMsg, setPoolMsg] = useState("");
  const [golfBusy, setGolfBusy] = useState(false);
  const [golfErr, setGolfErr] = useState("");
  const [golfMsg, setGolfMsg] = useState("");

  useEffect(() => {
    if (!open) return;
    loadPoolPriceWindows()
      .then(setPoolWindows)
      .catch(() => {});
    loadAddonRates()
      .then((r) => setGolfUnit(r.golf))
      .catch(() => {});
  }, [open]);

  const money = (p: number) => `£${(p / 100).toFixed(2).replace(/\.00$/, "")}`;
  const poolFieldCls =
    "w-full rounded-md border border-cream/15 bg-ink/50 px-2.5 py-1.5 text-[13px] text-cream placeholder:text-cream/30 focus:border-blue-400/60 focus:outline-none";

  const hasEmail = /\S+@\S+\.\S+/.test(enquiry.contact_email || "");
  const poolMins = Math.max(15, Math.min(600, parseInt(poolDuration, 10) || 0));
  // Fee is LOCKED to the config rate — recomputed from date/time/length,
  // never hand-typed (no mis-key possible), exactly like the bookings manager.
  const poolPence = estimatePoolPence(poolWindows, poolDate, poolTime, poolMins);

  async function submitPool() {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(poolDate) || !/^\d{2}:\d{2}$/.test(poolTime)) {
      setPoolErr("Pool needs a date and a start time (HH:MM).");
      return;
    }
    if (poolPence <= 0) {
      setPoolErr("Couldn't price the pool slot — check the length.");
      return;
    }
    setPoolBusy(true);
    setPoolErr("");
    setPoolMsg("");
    try {
      const r = await createEnquiryBooking(enquiry.id, {
        kind: "pool",
        reservation_date: poolDate,
        start_time: poolTime,
        duration_minutes: poolMins,
        party_size: enquiry.party_size || 2,
        amount_pence: poolPence,
      });
      let emailNote = "";
      if (poolEmail && hasEmail && r.reservation_id) {
        try {
          await emailPoolConfirmation(r.reservation_id);
          emailNote = " Pay link emailed to the customer.";
        } catch (e) {
          emailNote = ` (Email failed: ${describe(e, "try the reply box")}.)`;
        }
      }
      setPoolMsg(
        r.warning ||
          `Pool booked${r.pay_url ? " + pay link ready in the payment box above" : ""}.${emailNote}`,
      );
      await onReload();
    } catch (e) {
      setPoolErr(describe(e, "Couldn't add the pool booking."));
    } finally {
      setPoolBusy(false);
    }
  }

  async function submitGolf() {
    if (golfRounds < 1) {
      setGolfErr("Add at least one golf round.");
      return;
    }
    const totalPence = golfUnit * golfRounds;
    if (totalPence < 100) {
      setGolfErr("Total must be at least £1.");
      return;
    }
    setGolfBusy(true);
    setGolfErr("");
    setGolfMsg("");
    try {
      await createEnquiryPaymentLink(enquiry.id, totalPence, "Golf", [
        {
          name: `Golf — ${golfRounds} round${golfRounds > 1 ? "s" : ""}`,
          amount_pence: golfUnit,
          quantity: golfRounds,
        },
      ]);
      setGolfMsg("Golf pay link ready — it's in the payment box above, to send.");
      await onReload();
    } catch (e) {
      setGolfErr(describe(e, "Couldn't create the golf pay link."));
    } finally {
      setGolfBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-plonkTeal/25 bg-plonkTeal/[0.04]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left"
      >
        <span className="text-[11px] font-bold uppercase tracking-wider text-plonkTeal">
          🎱 Add pool time / golf
        </span>
        <span className="text-[11px] text-cream/50">
          {open ? "▾" : "▸"} pool · golf
        </span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-plonkTeal/15 px-3 py-3">
          {/* Pool — a REAL booking (blocks the slot), same inputs + function as
              the bookings manager's "Add pool time". Blue to match the pool pill. */}
          <div className="rounded-lg border border-blue-400/30 bg-blue-500/[0.06] p-3">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-blue-300">
              🎱 Pool time — books the slot + makes a pay link
            </p>
            <div className="grid gap-2 sm:grid-cols-4">
              <div>
                <label className="text-[9px] font-bold uppercase tracking-widest text-cream/50">
                  Date
                </label>
                <DatePickerInput
                  value={poolDate}
                  onChange={setPoolDate}
                  className={poolFieldCls + " mt-1"}
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase tracking-widest text-cream/50">
                  Start time
                </label>
                <input
                  value={poolTime}
                  onChange={(e) => setPoolTime(e.target.value)}
                  placeholder="19:00"
                  className={poolFieldCls + " mt-1"}
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase tracking-widest text-cream/50">
                  Length (min)
                </label>
                <input
                  value={poolDuration}
                  onChange={(e) => setPoolDuration(e.target.value)}
                  inputMode="numeric"
                  placeholder="60"
                  className={poolFieldCls + " mt-1"}
                />
              </div>
              <div>
                <label className="text-[9px] font-bold uppercase tracking-widest text-cream/50">
                  Pool fee (£)
                </label>
                <input
                  value={poolPence > 0 ? (poolPence / 100).toFixed(2) : ""}
                  readOnly
                  tabIndex={-1}
                  placeholder="—"
                  className={poolFieldCls + " mt-1 cursor-not-allowed opacity-80"}
                />
              </div>
            </div>
            <label className="mt-2 flex items-start gap-2 text-[12px] text-cream/90">
              <input
                type="checkbox"
                checked={poolEmail}
                onChange={(e) => setPoolEmail(e.target.checked)}
                disabled={!hasEmail}
                className="mt-0.5 h-4 w-4 accent-blue-500 disabled:opacity-40"
              />
              <span className={hasEmail ? undefined : "opacity-50"}>
                Email the customer the pay link now
                {!hasEmail && (
                  <span className="mt-0.5 block text-[10px] text-cream/50">
                    No real email on this enquiry — send the link yourself.
                  </span>
                )}
              </span>
            </label>
            <button
              type="button"
              onClick={submitPool}
              disabled={poolBusy || poolPence <= 0}
              className="mt-2 w-full rounded-full bg-blue-500 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-white transition hover:bg-blue-400 disabled:opacity-40"
            >
              {poolBusy ? "Adding…" : "Add pool booking + make pay link"}
            </button>
            <p className="mt-1.5 text-[10px] text-cream/40">
              🔒 Fee locked to the standard pool rate by date, time &amp; length —
              can&apos;t be mistyped.
            </p>
            {poolErr && <p className="mt-1 text-[11px] text-red-400">{poolErr}</p>}
            {poolMsg && <p className="mt-1 text-[11px] text-blue-300">{poolMsg}</p>}
          </div>

          {/* Golf — a paid extra (no slot booked), stepped per round → pay link */}
          <div className="rounded-lg border border-cream/15 bg-ink/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-[12px] text-cream/85">
                🏌️ Golf{" "}
                <span className="text-cream/45">
                  {money(golfUnit)}/round
                  {golfRounds > 0 ? ` · ${money(golfUnit * golfRounds)}` : ""}
                </span>
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setGolfRounds((r) => Math.max(0, r - 1))}
                  className="h-6 w-6 rounded-full border border-cream/20 text-cream/70 hover:bg-cream/10"
                >
                  −
                </button>
                <span className="w-5 text-center text-sm text-cream">
                  {golfRounds}
                </span>
                <button
                  type="button"
                  onClick={() => setGolfRounds((r) => r + 1)}
                  className="h-6 w-6 rounded-full border border-cream/20 text-cream/70 hover:bg-cream/10"
                >
                  +
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={submitGolf}
              disabled={golfBusy || golfRounds < 1}
              className="mt-2 w-full rounded-full bg-plonkTeal px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
            >
              {golfBusy ? "Creating…" : "Make golf pay link"}
            </button>
            {golfErr && <p className="mt-1 text-[11px] text-red-400">{golfErr}</p>}
            {golfMsg && <p className="mt-1 text-[11px] text-plonkTeal">{golfMsg}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function FulfilmentSection({
  enquiry,
  onReload,
}: {
  enquiry: Enquiry;
  onReload: () => Promise<void>;
}) {
  // Open the fulfilment panel by default when there's no booking yet, so the
  // (pre-filled) "Create booking" form is visible up front — otherwise the
  // only way to start a booking was hidden behind a collapsed accordion.
  const [open, setOpen] = useState(
    enquiry.status === "confirmed" ||
      !(enquiry.linked_kind === "booking" && !!enquiry.linked_id),
  );
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [payCopied, setPayCopied] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [amountStr, setAmountStr] = useState("");
  const [payBusy, setPayBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);
  const [fMsg, setFMsg] = useState("");
  const [fErr, setFErr] = useState("");
  const [bKind, setBKind] = useState<NewBooking["kind"]>("table");
  const [bDate, setBDate] = useState(enquiry.requested_date || "");
  const [bTime, setBTime] = useState("18:00");
  const [bDuration, setBDuration] = useState("120");
  const [bParty, setBParty] = useState(
    enquiry.party_size ? String(enquiry.party_size) : "",
  );
  const [bAmount, setBAmount] = useState("");
  const [bBusy, setBBusy] = useState(false);
  // Fri/Sat "Book a Base": base(s) to assign on create (1 or 2). Base N = tables
  // 2N-1 & 2N; written to bar_reservations.base_numbers after the booking is made.
  const [bBases, setBBases] = useState<number[]>([]);
  const bIsBaseNight = (() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bDate)) return false;
    const d = new Date(`${bDate}T00:00:00Z`).getUTCDay();
    return d === 5 || d === 6;
  })();
  const toggleBBase = (n: number) =>
    setBBases((prev) =>
      prev.includes(n)
        ? prev.filter((x) => x !== n)
        : (prev.length >= 2 ? [...prev.slice(1), n] : [...prev, n]).sort((a, b) => a - b),
    );
  // Pool-time pricing — same windows the bookings-page add-on uses, so a pool
  // booking auto-prices by date/time/duration (office can still override).
  const [poolWindows, setPoolWindows] = useState<PoolPriceWindow[]>([]);
  const [bAmountTouched, setBAmountTouched] = useState(false);
  useEffect(() => {
    loadPoolPriceWindows()
      .then(setPoolWindows)
      .catch(() => {});
  }, []);
  const poolEstimatePence =
    bKind === "pool"
      ? estimatePoolPence(poolWindows, bDate, bTime, Number(bDuration) || 0)
      : 0;
  // When pool is picked, keep the amount auto-filled from the estimate until
  // the office types their own number.
  useEffect(() => {
    if (bKind === "pool" && !bAmountTouched && poolEstimatePence > 0) {
      setBAmount((poolEstimatePence / 100).toFixed(2));
    }
  }, [bKind, bAmountTouched, poolEstimatePence]);
  // Bumped to force the pre-order panel to reload its lock state after the
  // confirmation email locks the order.
  const [preorderRefresh, setPreorderRefresh] = useState(0);
  const brief = useMemo(() => buildBrief(enquiry), [enquiry]);

  const hasBooking =
    enquiry.linked_kind === "booking" && !!enquiry.linked_id;

  async function createBooking() {
    const party = Number(bParty);
    if (!bDate || !/^\d{2}:\d{2}$/.test(bTime) || !party) {
      setFErr("Booking needs a date, a time (HH:MM) and party size.");
      return;
    }
    setBBusy(true);
    setFErr("");
    setFMsg("");
    try {
      const r = await createEnquiryBooking(enquiry.id, {
        kind: bKind,
        reservation_date: bDate,
        start_time: bTime,
        duration_minutes: Number(bDuration) || 120,
        party_size: party,
        amount_pence: bAmount ? Math.round(Number(bAmount) * 100) : undefined,
      });
      // Fri/Sat base(s): stamp them onto the new booking (shared with the till).
      if (bKind === "table" && bBases.length && r.reservation_id) {
        try {
          await setBarReservationBases(r.reservation_id, bBases);
        } catch {
          setFErr("Booking made, but the base didn't save — set it on the bookings page.");
        }
      }
      setFMsg(
        r.warning
          ? r.warning
          : `Booking created${r.pay_url ? " + payment link ready" : ""}. Now send the confirmation email.`,
      );
      await onReload();
    } catch (e) {
      setFErr(describe(e, "Couldn't create the booking."));
    } finally {
      setBBusy(false);
    }
  }

  const hasEmail = /\S+@\S+\.\S+/.test(enquiry.contact_email || "");

  async function createLink() {
    const pounds = Number(amountStr);
    if (!Number.isFinite(pounds) || pounds < 1) {
      setFErr("Enter the full amount in pounds (at least £1).");
      return;
    }
    setPayBusy(true);
    setFErr("");
    setFMsg("");
    try {
      await createEnquiryPaymentLink(
        enquiry.id,
        Math.round(pounds * 100),
        enquiry.event_type || undefined,
      );
      setAmountStr("");
      await onReload();
    } catch (e) {
      setFErr(describe(e, "Couldn't create the payment link."));
    } finally {
      setPayBusy(false);
    }
  }

  async function emailClient() {
    setEmailBusy(true);
    setFErr("");
    setFMsg("");
    try {
      const r = await sendEnquiryEmail(enquiry.id);
      // The founder's "confirmed - final" moment: sending the client their
      // confirmation locks the pre-order so the agreed food/packages can't
      // drift. Idempotent + best-effort — a no-op if there's no order/booking.
      let lockedNote = "";
      if (hasBooking && enquiry.linked_id) {
        try {
          const o = await lockBookingOrder(enquiry.linked_id);
          if (o && o.status === "confirmed") {
            lockedNote = " Pre-order locked as confirmed-final.";
            setPreorderRefresh((n) => n + 1);
          }
        } catch {
          /* non-fatal — the email still went */
        }
      }
      setFMsg(`Emailed ${r.sent_to}.${lockedNote}`);
      await onReload();
    } catch (e) {
      setFErr(describe(e, "Couldn't send the email."));
    } finally {
      setEmailBusy(false);
    }
  }

  async function markPaid(method: "bar" | "comp") {
    setFErr("");
    setFMsg("");
    try {
      await markEnquiryPaid(enquiry, method);
      setFMsg(method === "comp" ? "Marked comped (free)." : "Marked paid.");
      await onReload();
    } catch (e) {
      setFErr(describe(e, "Couldn't update payment status."));
    }
  }

  // Client-facing summary link — only works once the enquiry is pencilled /
  // confirmed (the RPC won't return a 'new' or 'lost' one).
  const shareable =
    enquiry.status === "pencilled" || enquiry.status === "confirmed";
  const shareUrl =
    enquiry.share_token && typeof window !== "undefined"
      ? `${window.location.origin}/my-event?t=${encodeURIComponent(enquiry.share_token)}`
      : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(brief);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked — the textarea below is selectable as a fallback */
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setLinkCopied(true);
      setTimeout(() => setLinkCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  }

  async function copyPay() {
    try {
      await navigator.clipboard.writeText(enquiry.payment_url);
      setPayCopied(true);
      setTimeout(() => setPayCopied(false), 1800);
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <div className="mb-4 rounded-lg border border-cream/15 bg-ink/40">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-bold uppercase tracking-widest text-cream/70"
      >
        <span>Fulfilment · kitchen + bar brief</span>
        <span className="text-cream/40">{open ? "–" : "+"}</span>
      </button>
      {open && (
        <div className="space-y-3 px-3 pb-3">
          {(fMsg || fErr) && (
            <p
              className={`text-[11px] ${fErr ? "text-red-400" : "text-plonkTeal"}`}
            >
              {fErr || fMsg}
            </p>
          )}

          {/* Enquiry at a glance — the details that used to live in a separate
              "dead" section, folded in here next to the booking maker. */}
          <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 rounded-lg border border-cream/10 bg-ink/40 p-2.5 text-xs">
            {enquiry.event_type && (
              <>
                <dt className="text-cream/40 uppercase tracking-wider">Wants</dt>
                <dd className="text-cream/85">{enquiry.event_type}</dd>
              </>
            )}
            <dt className="text-cream/40 uppercase tracking-wider">Email</dt>
            <dd className="truncate text-cream/85">{enquiry.contact_email || "—"}</dd>
            {enquiry.contact_phone && (
              <>
                <dt className="text-cream/40 uppercase tracking-wider">Phone</dt>
                <dd className="text-cream/85">{enquiry.contact_phone}</dd>
              </>
            )}
            {enquiry.budget && (
              <>
                <dt className="text-cream/40 uppercase tracking-wider">Budget</dt>
                <dd className="text-cream/85">{enquiry.budget}</dd>
              </>
            )}
            <dt className="text-cream/40 uppercase tracking-wider">Source</dt>
            <dd className="text-cream/85">{SOURCE_LABEL[enquiry.source]}</dd>
          </dl>

          {/* Party-package builder — live planner prices → one combined link.
              Sits above the booking maker so staff plan the party first, then
              create the booking (founder, 15 Dec). */}
          <div className="mb-2">
            <PartyPackageBuilder enquiry={enquiry} onReload={onReload} />
          </div>

          {/* Pool time + golf — standalone pre-priced add-ons (own pay link) */}
          <div className="mb-2">
            <PoolGolfAddons enquiry={enquiry} onReload={onReload} />
          </div>

          {/* Add booking — writes a real reservation + (optional) pay link */}
          <div>
            <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-plonkTeal/70">
              ➕ New booking
            </p>
            {enquiry.linked_kind === "booking" && enquiry.linked_id ? (
              <a
                href="/admin/table-reservations"
                className="flex items-center justify-between rounded-lg border border-plonkTeal/40 bg-plonkTeal/10 px-3 py-2 text-xs font-bold uppercase tracking-wider text-plonkTeal hover:bg-plonkTeal/20"
              >
                <span>✓ Booking created — slot held</span>
                <span>Open bookings →</span>
              </a>
            ) : (
              <div className="space-y-2 rounded-lg border border-cream/15 bg-ink/40 p-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={bKind}
                    onChange={(e) => setBKind(e.target.value as NewBooking["kind"])}
                    className={inputCls}
                  >
                    <option value="table">Table</option>
                    <option value="pool">Pool</option>
                    <option value="golf">Golf</option>
                    <option value="private_hire">Private hire</option>
                  </select>
                  <input
                    value={bParty}
                    onChange={(e) => setBParty(e.target.value)}
                    inputMode="numeric"
                    placeholder="Party size"
                    className={inputCls}
                  />
                  <DatePickerInput value={bDate} onChange={setBDate} />
                  <input
                    value={bTime}
                    onChange={(e) => setBTime(e.target.value)}
                    placeholder="Time (18:00)"
                    className={inputCls}
                  />
                  <input
                    value={bDuration}
                    onChange={(e) => setBDuration(e.target.value)}
                    inputMode="numeric"
                    placeholder="Mins (120)"
                    className={inputCls}
                  />
                  <div className="relative">
                    <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-cream/50">
                      £
                    </span>
                    <input
                      value={bAmount}
                      onChange={(e) => {
                        if (bKind === "pool") return; // pool fee is locked
                        setBAmountTouched(true);
                        setBAmount(e.target.value);
                      }}
                      readOnly={bKind === "pool"}
                      inputMode="decimal"
                      placeholder={bKind === "pool" ? "Auto-priced" : "Amount (opt.)"}
                      className={`w-full rounded-md border border-cream/20 bg-ink py-1.5 pl-6 pr-2.5 text-sm text-cream placeholder:text-cream/35 ${
                        bKind === "pool" ? "cursor-not-allowed opacity-80" : ""
                      }`}
                    />
                  </div>
                </div>
                {bKind === "table" && bIsBaseNight && (
                  <div className="rounded-md border border-cream/15 bg-ink/40 p-2">
                    <p className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-plonkTeal/70">
                      🪑 Base — Fri/Sat · pick 1 or 2
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => toggleBBase(n)}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider transition ${
                            bBases.includes(n)
                              ? "bg-plonkYellow text-ink"
                              : "border border-cream/15 text-cream/70 hover:bg-cream/5"
                          }`}
                        >
                          Base {n}
                          <span className="opacity-60">
                            {" "}
                            · T{n * 2 - 1}&amp;{n * 2}
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-1 text-[10px] text-cream/45">
                      {bBases.length === 0
                        ? "Assign a base for Fri/Sat."
                        : bBases.length === 1
                          ? `On Base ${bBases[0]}.`
                          : `On Bases ${bBases.join(" & ")}.`}
                    </p>
                  </div>
                )}
                {bKind === "pool" && (
                  <p className="text-[10px] text-cream/45">
                    🔒 Pool fee locked to the standard rate (£6 / 30 min)
                    {poolEstimatePence > 0
                      ? ` — £${(poolEstimatePence / 100).toFixed(2)} for ${bDuration || 0} min`
                      : " — set date, time & minutes"}
                    . Can&apos;t be mistyped.
                  </p>
                )}
                <button
                  type="button"
                  onClick={createBooking}
                  disabled={bBusy}
                  className="w-full rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
                >
                  {bBusy ? "Creating…" : "Create booking"}
                </button>
                <Hint>
                  <p className="text-[10px] text-cream/40">
                    Name, email &amp; phone are carried from this enquiry; date &amp;
                    party are pre-filled. Writes a real reservation (holds the
                    slot) + a pay link if you add an amount. Then send the
                    confirmation email below.
                  </p>
                </Hint>
              </div>
            )}
          </div>

          {/* Pre-order — food / packages / drinks / extras agreed with the
              office. Flows to the till, the shift warning and the staff
              profile; locks when the confirmation email is sent. Only once a
              real booking exists to attach it to. */}
          {hasBooking && enquiry.linked_id && (
            <BookingPreorder
              reservationId={enquiry.linked_id}
              enquiryId={enquiry.id}
              refreshKey={preorderRefresh}
            />
          )}

          {/* Payment — full amount, office-entered, one-click Stripe link */}
          <div>
            <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-cream/50">
              Payment
            </p>
            {/* Paid status + manual settle (bar / comp) — always available */}
            <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px]">
              {enquiry.paid_at ? (
                <span className="font-bold uppercase tracking-wider text-plonkTeal">
                  Paid ✓ {new Date(enquiry.paid_at).toLocaleDateString("en-GB")}
                </span>
              ) : (
                <>
                  <span className="text-cream/45">Not paid —</span>
                  <button
                    type="button"
                    onClick={() => markPaid("bar")}
                    className="rounded-full border border-plonkTeal/60 px-3 py-1 font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/15"
                  >
                    Mark paid (at bar)
                  </button>
                  <button
                    type="button"
                    onClick={() => markPaid("comp")}
                    className="rounded-full border border-cream/20 px-3 py-1 font-bold uppercase tracking-wider text-cream/55 transition hover:text-cream"
                  >
                    Comp (free)
                  </button>
                </>
              )}
            </div>
            {enquiry.payment_url ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    readOnly
                    value={enquiry.payment_url}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-md border border-cream/15 bg-ink px-2.5 py-1.5 text-[11px] text-cream/75"
                  />
                  <button
                    type="button"
                    onClick={copyPay}
                    className="shrink-0 rounded-full border border-plonkTeal/60 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/15"
                  >
                    {payCopied ? "Copied ✓" : "Copy"}
                  </button>
                </div>
                <div className="text-[11px] text-cream/60">
                  {enquiry.amount_pence
                    ? `£${(enquiry.amount_pence / 100).toFixed(2).replace(/\.00$/, "")} payment link`
                    : "Payment link"}
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-cream/50">
                    £
                  </span>
                  <input
                    value={amountStr}
                    onChange={(e) => setAmountStr(e.target.value)}
                    inputMode="decimal"
                    placeholder="Full amount"
                    className="w-full rounded-md border border-cream/20 bg-ink py-1.5 pl-6 pr-2.5 text-sm text-cream placeholder:text-cream/35"
                  />
                </div>
                <button
                  type="button"
                  onClick={createLink}
                  disabled={payBusy}
                  className="shrink-0 rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
                >
                  {payBusy ? "…" : "Create link"}
                </button>
              </div>
            )}
          </div>

          {/* Email the client — one-click (staff review, then fire) */}
          <div>
            <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-cream/50">
              Email client
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={emailClient}
                disabled={emailBusy || !hasEmail}
                className="rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
              >
                {emailBusy ? "Sending…" : "Send client email"}
              </button>
              <span className="text-[10px] text-cream/40">
                {!hasEmail
                  ? "No email on this enquiry."
                  : enquiry.last_emailed_at
                    ? `Last sent ${new Date(enquiry.last_emailed_at).toLocaleDateString("en-GB")}`
                    : "Sends their summary" +
                      (enquiry.payment_url ? " + pay link." : ".")}
              </span>
            </div>
          </div>

          {/* Shareable client summary link */}
          <div>
            <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-cream/50">
              Client link
            </p>
            {shareable ? (
              <button
                type="button"
                onClick={copyLink}
                className="w-full rounded-full border border-plonkTeal/60 px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-plonkTeal transition hover:bg-plonkTeal/15"
              >
                {linkCopied ? "Copied ✓" : "Copy client link"}
              </button>
            ) : (
              <p className="text-[10px] text-cream/40">
                Pencil or confirm the enquiry to share a summary with the client.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setBriefOpen((o) => !o)}
            aria-expanded={briefOpen}
            className="flex w-full items-center justify-between gap-2 text-left text-[10px] font-bold uppercase tracking-widest text-cream/50 transition hover:text-cream/75"
          >
            <span>Kitchen + bar brief</span>
            <span className="text-cream/40">{briefOpen ? "Hide ▾" : "Show ▸"}</span>
          </button>
          {briefOpen && (
            <>
              <textarea
                readOnly
                value={brief}
                rows={14}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full resize-y rounded-md border border-cream/15 bg-ink px-2.5 py-2 font-mono text-[11px] leading-relaxed text-cream/85"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copy}
                  className="rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110"
                >
                  {copied ? "Copied ✓" : "Copy brief"}
                </button>
                <Hint>
                  <span className="text-[10px] text-cream/40">
                    Paste to the staff chat, or print for the pass.
                  </span>
                </Hint>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const inputCls =
  "w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream placeholder:text-cream/35";

function Field({
  label,
  children,
  className = "",
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-[11px] text-cream/50">{label}</span>
      {children}
    </label>
  );
}

