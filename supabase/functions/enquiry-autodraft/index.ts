// =============================================================
// enquiry-autodraft — the CRM "drafting brain"
// =============================================================
// POST /functions/v1/enquiry-autodraft
// Body: { app: "nodice-crm-scanner", enquiry_id: uuid, dry_run?: boolean }
//
// Looks at the latest INBOUND message on an enquiry, works out what kind of
// easy request it is (receipt · voucher · booking · faq · other), pulls the
// REAL answer from our own systems, and writes a ready-to-send DRAFT onto the
// enquiry (draft_subject / draft_body / draft_category / draft_confidence /
// draft_needs_review / draft_generated_at).
//
// IRON RULE: this NEVER sends anything. It only drafts. Anything it isn't sure
// about is left with draft_needs_review = true for a human to check. Money
// actions (issuing a voucher, taking/refunding a deposit) are never performed —
// at most the draft acknowledges them and flags for a human.
//
// `other` (or nothing confident) → no draft written (unless dry_run, which
// always returns what it found without writing).
//
// Guard: the fixed app tag. Deploy --no-verify-jwt.
// =============================================================

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};
function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
}

const APP_TAG = "nodice-crm-scanner";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const LONDON = "Europe/London";

// ─── small helpers ───────────────────────────────────────────
function firstName(name?: string | null): string {
  if (!name) return "";
  // "Diamont-Ross, Morgan" → "Morgan"; "Morgan Clement" → "Morgan"
  const n = name.includes(",") ? name.split(",")[1] : name;
  return (n || "").trim().split(/\s+/)[0] || "";
}
function stripRe(subject?: string | null): string {
  return (subject || "").replace(/^\s*(re|fwd)\s*:\s*/i, "").trim();
}
function money(p: number): string {
  return "£" + (p / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function poundsStr(n: number): string {
  return "£" + n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function londonDate(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: LONDON }).format(new Date(iso));
}
function londonTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: LONDON }).format(new Date(iso));
}
// first "984.00" / "£1,234.50" / "£984" in the text → pence
function parseMoneyPence(text: string): number | null {
  const m = text.match(/£?\s*(\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\d+(?:\.\d{2})?)/);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/,/g, ""));
  if (!isFinite(v) || v <= 0) return null;
  return Math.round(v * 100);
}

// ─── classification ──────────────────────────────────────────
type Category = "receipt" | "voucher" | "booking" | "faq" | "other";
function classify(text: string): Category {
  const t = text.toLowerCase();
  if (/\b(receipt|invoice|itemi[sz]ed|vat|what did (we|i) spend|copy of (the|my) bill|the bill)\b/.test(t)) return "receipt";
  if (/\b(voucher|gift ?card|prize|credit note|redeem|my code|voucher code)\b/.test(t)) return "voucher";
  if (/\b(booking|reservation|my table|is .*confirmed|deposit|party size|move .*(booking|table)|cancel .*(booking|table))\b/.test(t)) return "booking";
  if (/\b(open|opening|hours|what time|address|where are you|parking|dogs?|kids?|child|children|accessib|wheelchair|how does .*pool|book a table|do you (have|serve|do))\b/.test(t)) return "faq";
  return "other";
}

// ─── genre (inbox triage) ────────────────────────────────────
// Five buckets so the CRM can show only real customer enquiries and keep the
// rest out of the way (still recorded + labelled in Gmail).
// SAFETY: when unsure, fall back to "enquiries" — missing a real customer email
// (hidden) is far worse than a stray ad showing in the enquiry list.
type Genre = "enquiries" | "operations" | "partnerships" | "advertising" | "spam";
const GENRE_LABEL: Record<Genre, string> = {
  enquiries: "CRM/Enquiries",
  operations: "CRM/Operations",
  partnerships: "CRM/Partnerships",
  advertising: "CRM/Advertising",
  spam: "CRM/Spam",
};
function classifyGenre(subject: string, body: string): { genre: Genre; confidence: "high" | "medium" | "low" } {
  const t = `${subject}\n${body}`.toLowerCase();
  // obvious junk — SPECIFIC phrases only. Never lone words like "prince",
  // "lottery" or "loan": they appear in real emails (e.g. "Black Prince Road"
  // is a London address, and a staff-party enquiry must never be hidden).
  if (/\b(viagra|cialis)\b|crypto ?(investment|trading|wallet)|bitcoin (investment|wallet|doubl)|forex (trading|signal)|unclaimed (inheritance|funds?)|lottery (winner|prize)|nigerian prince|western union|sextortion|hacked your (device|account|email)|gift card (code|claim)|wire[- ]transfer fee|congratulations you('?ve| have) won/.test(t)) return { genre: "spam", confidence: "high" };
  // a clear customer wanting to visit/book → always an enquiry, even if it
  // mentions an ops-ish word ("licensed?", "do you deliver?")
  const customerIntent = /\b(can (i|we)|could (i|we)|i('?m| am| would| 'd| d)|we('?re| are| would| 'd| d)|i'd like|we'd like|looking (to|for)|my (birthday|party|wedding|anniversary|hen|stag)|for \d+\s*(people|guests|of us|pax)|book(ing)? (a|the)?\s*(table|party|event|venue)|a table for|come (in|down|over)|do you (have|take|do|serve|allow))\b/;
  // near-certain mass-mail markers — decisive (a real person writing in never
  // has these). Overrides everything but spam.
  const hardBulk = /(mailchi\.?mp|campaign-archive|list-manage|constantcontact|view this email in your browser|unsubscribe from this list|this is a (marketing|promotional) email|sent to you because you)/;
  // softer bulk markers — only count when there's no genuine customer intent.
  const softBulk = /(unsubscribe|view (this|in) (your )?browser|in your browser|you('?re| are) receiving this|email preferences|list-unsubscribe|no longer wish to receive)/;
  // Specific B2B sales language (a real customer never writes these).
  const advertising = /(\bseo\b|rank (higher|#?1)|first page of google|increase your (sales|revenue|bookings|traffic)|grow your (business|sales|venue|revenue)|digital marketing|lead generation|our platform|list your (venue|business)|all bookings under one link|book a demo|free trial|\bb2b\b|wholesale enquiry|advertise with (us|you)|advertising opportunit|promote your (venue|business)|guest post|backlink)/;
  // Specific partnership / collab / press-award language.
  const partnership = /(collaborat|\bpartnership\b|partner with (us|you)|cross[- ]promot|\binfluencer\b|brand ambassador|sponsorship|sponsor (you|your|us)|nominat|shortlist(ed)? for|affiliate (program|scheme)|feature your venue|press (release|enquiry))/;
  // Specific back-office / supplier language.
  const operations = /(\binvoice\b|invoices|statement of account|remittance|purchase order|delivery note|out for delivery|vat return|\bhmrc\b|business rates|payroll|energy (bill|contract)|utility bill|water bill|waste collection|pest control|epos|card machine|insurance (renewal|policy)|draught line)/;
  if (hardBulk.test(t)) return { genre: "advertising", confidence: "high" };
  if (advertising.test(t)) return { genre: "advertising", confidence: "medium" };
  if (partnership.test(t)) return { genre: "partnerships", confidence: "medium" };
  if (operations.test(t)) return { genre: "operations", confidence: "medium" };
  if (softBulk.test(t) && !customerIntent.test(t)) return { genre: "advertising", confidence: "low" };
  // Default: treat as a real enquiry. Safer to show a stray ad in the enquiry
  // list than to hide a genuine customer (founder: never miss a real enquiry).
  return { genre: "enquiries", confidence: customerIntent.test(t) ? "high" : "low" };
}

type Draft = { category: Category; confidence: "high" | "medium" | "low"; needs_review: boolean; subject: string; body: string; found: unknown };

const SIGNOFF = "\n\nAll the best,\nThe No Dice team\nLondon Fields · Hackney";

// ─── receipt (deterministic) ─────────────────────────────────
function buildReceiptBlock(order: any, paidIso: string, method: string, tabLabel: string): string {
  const raw = Array.isArray(order.lines) ? order.lines : JSON.parse(order.lines || "[]");
  const agg = new Map<string, { qty: number; total: number }>();
  for (const l of raw) {
    let name = String(l.name ?? "?");
    const qty = Number(l.qty ?? 1);
    const price = Number(l.price ?? 0); // POUNDS per unit
    if (/^🎱\s*Pool/.test(name)) name = "Pool table — 1 hour";
    const cur = agg.get(name) || { qty: 0, total: 0 };
    cur.qty += qty;
    cur.total += price * qty;
    agg.set(name, cur);
  }
  const total = order.total_pence / 100;
  const vat = Math.round((total / 6) * 100) / 100;
  const net = Math.round((total - vat) * 100) / 100;
  const W = 54;
  const row = (left: string, right: string) => {
    const r = right;
    const l = left.length > W - r.length - 1 ? left.slice(0, W - r.length - 2) + "…" : left;
    return l + " ".repeat(Math.max(1, W - l.length - r.length)) + r;
  };
  const items = [...agg.entries()].map(([name, v]) => row(`${v.qty} x ${name}`, poundsStr(v.total)));
  return [
    "NO DICE  ·  London Fields, Hackney",
    "Arch 407, Mentmore Terrace, London E8 3PH · No Dice Hackney Ltd",
    "",
    `RECEIPT — ${londonDate(paidIso)}`,
    `Tab: ${tabLabel || "—"}  ·  Paid ${londonTime(paidIso)}  ·  ${method}`,
    "",
    ...items,
    "-".repeat(W),
    row("Subtotal (net)", poundsStr(net)),
    row("VAT @ 20%", poundsStr(vat)),
    row("TOTAL PAID", poundsStr(total)),
  ].join("\n");
}

async function draftReceipt(enq: any, msg: any): Promise<Draft> {
  const text = `${msg.subject || ""}\n${msg.body || ""}`;
  const amt = parseMoneyPence(msg.body || text);
  const fn = firstName(enq.contact_name);
  let order: any = null;
  let confidence: "high" | "medium" | "low" = "low";

  if (amt) {
    const { data } = await db
      .from("till_orders")
      .select("id,name,total_pence,opened_at,closed_at,lines,status")
      .eq("status", "paid")
      .eq("total_pence", amt)
      .order("closed_at", { ascending: false })
      .limit(30);
    const rows = data || [];
    if (rows.length === 1) {
      order = rows[0];
      confidence = "high";
    } else if (rows.length > 1) {
      const byName = fn ? rows.filter((r: any) => (r.name || "").toLowerCase().includes(fn.toLowerCase())) : [];
      if (byName.length === 1) { order = byName[0]; confidence = "high"; }
      else { order = (byName[0] || rows[0]); confidence = "medium"; }
    }
  }
  if (!order && fn) {
    const { data } = await db
      .from("till_orders")
      .select("id,name,total_pence,opened_at,closed_at,lines,status")
      .eq("status", "paid")
      .ilike("name", `%${fn}%`)
      .order("closed_at", { ascending: false })
      .limit(5);
    if (data && data.length === 1) { order = data[0]; confidence = "medium"; }
  }

  const subject = "Re: " + (stripRe(msg.subject) || "Your receipt");
  if (!order) {
    return {
      category: "receipt", confidence: "low", needs_review: true, subject,
      body: `Hi ${fn || "there"},\n\nThanks for your note — we'll dig out your receipt and send it straight over.` + SIGNOFF,
      found: { matched: false, amount_pence: amt },
    };
  }
  const paidIso = order.closed_at || order.opened_at;
  const { data: pay } = await db.from("till_payments").select("method,created_at").eq("order_id", order.id).limit(1);
  const method = (pay && pay[0]?.method) ? String(pay[0].method) : "card";
  const block = buildReceiptBlock(order, paidIso, method, fn || order.name);
  const body =
    `Hi ${fn || "there"},\n\nThanks for coming in — here's your itemised receipt for ${londonDate(paidIso)}.\n\n` +
    block +
    `\n\nAny trouble reading it, just let us know and we'll resend.` + SIGNOFF;
  return { category: "receipt", confidence, needs_review: confidence !== "high", subject, body, found: { matched: true, order_id: order.id, total_pence: order.total_pence } };
}

// ─── voucher ─────────────────────────────────────────────────
async function draftVoucher(enq: any, msg: any): Promise<Draft> {
  const fn = firstName(enq.contact_name);
  const subject = "Re: " + (stripRe(msg.subject) || "Your voucher");
  const email = (enq.contact_email || "").toLowerCase();
  let v: any = null;
  if (email) {
    const { data } = await db.from("vouchers").select("code,balance_pence,value_pence,expires_at,status,prize_description").ilike("issued_to_email", email).order("created_at", { ascending: false }).limit(3);
    v = (data || [])[0] || null;
  }
  if (v && v.status !== "void") {
    const bal = v.balance_pence ?? v.value_pence ?? 0;
    const exp = v.expires_at ? `, valid until ${londonDate(v.expires_at)}` : "";
    const body = `Hi ${fn || "there"},\n\nHere are your voucher details:\n\nCode: ${v.code}\nBalance: ${money(bal)}${exp}\n\nJust show the code at the bar and we'll take it off your bill.` + SIGNOFF;
    return { category: "voucher", confidence: "medium", needs_review: true, subject, body, found: { matched: true, code: v.code } };
  }
  return {
    category: "voucher", confidence: "low", needs_review: true, subject,
    body: `Hi ${fn || "there"},\n\nThanks for getting in touch about your voucher — let me check our records and come straight back to you.` + SIGNOFF,
    found: { matched: false },
  };
}

// ─── booking ─────────────────────────────────────────────────
async function draftBooking(enq: any, msg: any): Promise<Draft> {
  const fn = firstName(enq.contact_name);
  const subject = "Re: " + (stripRe(msg.subject) || "Your booking");
  const email = (enq.contact_email || "").toLowerCase();
  let r: any = null;
  if (enq.linked_kind === "bar_reservation" && enq.linked_id) {
    const { data } = await db.from("bar_reservations").select("reservation_date,start_time,duration_minutes,party_size,status,deposit_pence,card_saved_at,paid_at,name").eq("id", enq.linked_id).limit(1);
    r = (data || [])[0] || null;
  }
  if (!r && email) {
    const { data } = await db.from("bar_reservations").select("reservation_date,start_time,duration_minutes,party_size,status,deposit_pence,card_saved_at,paid_at,name").ilike("email", email).order("reservation_date", { ascending: false }).limit(1);
    r = (data || [])[0] || null;
  }
  if (r) {
    const when = r.reservation_date ? `${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: LONDON }).format(new Date(r.reservation_date + "T12:00:00"))}` : "—";
    const dep = r.deposit_pence ? (r.card_saved_at || r.paid_at ? "held ✓" : "not yet held") : "none";
    const body = `Hi ${fn || "there"},\n\nHere's your booking as it stands:\n\nDate: ${when}\nStart: ${r.start_time || "—"}\nLength: ${r.duration_minutes ? Math.round(r.duration_minutes / 60 * 10) / 10 + " hrs" : "—"}\nParty size: ${r.party_size ?? "—"}\nStatus: ${r.status || "—"}\nDeposit: ${dep}\n\nLet us know if anything needs changing.` + SIGNOFF;
    return { category: "booking", confidence: "medium", needs_review: true, subject, body, found: { matched: true } };
  }
  return {
    category: "booking", confidence: "low", needs_review: true, subject,
    body: `Hi ${fn || "there"},\n\nThanks for your message about your booking — let me pull it up and come right back to you.` + SIGNOFF,
    found: { matched: false },
  };
}

// ─── faq ─────────────────────────────────────────────────────
async function draftFaq(enq: any, msg: any): Promise<Draft> {
  const fn = firstName(enq.contact_name);
  const subject = "Re: " + (stripRe(msg.subject) || "Your question");
  const { data } = await db.from("faqs").select("question,answer").eq("active", true).limit(200);
  const faqs = data || [];
  const words = new Set((`${msg.subject || ""} ${msg.body || ""}`).toLowerCase().match(/[a-z]{4,}/g) || []);
  let best: any = null, bestScore = 0;
  for (const f of faqs) {
    const fw = (f.question || "").toLowerCase().match(/[a-z]{4,}/g) || [];
    const score = fw.filter((w: string) => words.has(w)).length;
    if (score > bestScore) { bestScore = score; best = f; }
  }
  if (best && bestScore >= 2) {
    const body = `Hi ${fn || "there"},\n\n${best.answer}` + SIGNOFF;
    return { category: "faq", confidence: bestScore >= 3 ? "medium" : "low", needs_review: true, subject, body, found: { matched: true, question: best.question } };
  }
  return { category: "faq", confidence: "low", needs_review: true, subject, body: `Hi ${fn || "there"},\n\nThanks for your question — one of the team will come back to you shortly.` + SIGNOFF, found: { matched: false } };
}

// ─── handler ─────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let b: any = {};
  try { b = await req.json(); } catch { return json({ error: "bad json" }, 400); }
  if (b.app !== APP_TAG) return json({ error: "forbidden" }, 403);
  const enquiryId = b.enquiry_id;
  if (!enquiryId) return json({ error: "enquiry_id required" }, 400);
  const dryRun = !!b.dry_run;

  const { data: enqRows, error: enqErr } = await db.from("enquiries").select("*").eq("id", enquiryId).limit(1);
  if (enqErr) return json({ error: enqErr.message }, 500);
  const enq = (enqRows || [])[0];
  if (!enq) return json({ error: "enquiry not found" }, 404);

  // latest inbound message (fall back to the enquiry's own fields)
  const { data: msgs } = await db.from("enquiry_messages").select("subject,body,direction,created_at").eq("enquiry_id", enquiryId).eq("direction", "in").order("created_at", { ascending: false }).limit(1);
  const msg = (msgs || [])[0] || { subject: enq.event_type, body: enq.notes || "" };

  const subject = msg.subject || "";
  const bodyText = msg.body || "";

  // 1) GENRE — sort every email so the CRM shows only real enquiries. Stored on
  //    every row; the Gmail label name goes back to the scanner to apply.
  const { genre, confidence: genreConf } = classifyGenre(subject, bodyText);
  const gmail_label = GENRE_LABEL[genre];
  if (!dryRun) {
    await db.from("enquiries").update({ genre, genre_confidence: genreConf }).eq("id", enquiryId);
  }

  // 2) Only genuine customer enquiries get an auto-draft.
  if (genre !== "enquiries") {
    return json({ ok: true, genre, genre_confidence: genreConf, gmail_label, drafted: false, reason: `genre=${genre}` });
  }

  const category = classify(`${subject}\n${bodyText}`);
  if (category === "other") {
    return json({ ok: true, genre, genre_confidence: genreConf, gmail_label, category, drafted: false, reason: "enquiry, but no easy-reply category matched" });
  }

  let draft: Draft;
  if (category === "receipt") draft = await draftReceipt(enq, msg);
  else if (category === "voucher") draft = await draftVoucher(enq, msg);
  else if (category === "booking") draft = await draftBooking(enq, msg);
  else draft = await draftFaq(enq, msg);

  // Only leave a draft when we actually found the answer in our systems. A
  // category guess with no matching record (a new sales enquiry that merely
  // mentions "table"/"party") is NOT an easy reply — leave it for a human.
  const matched = !!(draft.found && (draft.found as any).matched === true);
  if (!matched) {
    return json({ ok: true, genre, genre_confidence: genreConf, gmail_label, drafted: false, category: draft.category, reason: "enquiry, no matching record found — left for a human" });
  }

  if (!dryRun) {
    const { error: upErr } = await db.from("enquiries").update({
      draft_subject: draft.subject,
      draft_body: draft.body,
      draft_category: draft.category,
      draft_confidence: draft.confidence,
      draft_needs_review: draft.needs_review,
      draft_generated_at: new Date().toISOString(),
    }).eq("id", enquiryId);
    if (upErr) return json({ error: upErr.message }, 500);
  }

  return json({ ok: true, genre, genre_confidence: genreConf, gmail_label, drafted: true, dry_run: dryRun, category: draft.category, confidence: draft.confidence, needs_review: draft.needs_review, subject: draft.subject, body: draft.body, found: draft.found });
});
