"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  loadBookingOrderFull,
  ensureBookingOrder,
  addBookingOrderItem,
  updateBookingOrderItem,
  deleteBookingOrderItem,
  reopenBookingOrder,
  lockBookingOrder,
  loadOnARollFood,
  loadPartyPackages,
  KIND_LABEL,
  type BookingOrder,
  type BookingOrderItem,
  type BookingOrderKind,
  type PickGroup,
  type PickItem,
} from "@/lib/db/bookingOrders";

// =============================================================
// BookingPreorder — the CRM capture UI for a booking's pre-order
// =============================================================
// Lives in the enquiry drawer's Fulfilment section, under "Add booking" (only
// meaningful once a real reservation exists). The office builds the booking's
// pre-order by PICKING FROM THE LIVE On A Roll food menu + party packages, plus
// free-text custom lines, with quantities and a running total. Every line
// SNAPSHOTS its name + price at add-time, so a locked order never drifts.
//
// Editable while draft; LOCKED ("confirmed - final") once the confirmation
// email is sent (handled by the Fulfilment section, which bumps `refreshKey`).
// A locked order is read-only here except for the manager "Re-open" override.
// =============================================================

const money = (p: number) =>
  p % 100 === 0 ? `£${p / 100}` : `£${(p / 100).toFixed(2)}`;

const KIND_PILL: Record<BookingOrderKind, string> = {
  food: "border-plonkTeal/40 text-plonkTeal",
  drink: "border-sky-400/40 text-sky-300",
  package: "border-plonkYellow/40 text-plonkYellow",
  other: "border-cream/25 text-cream/60",
};

type PickTab = "food" | "packages" | "custom";

export default function BookingPreorder({
  reservationId,
  enquiryId,
  refreshKey = 0,
}: {
  reservationId: string;
  enquiryId?: string | null;
  // Bumped by the parent (e.g. after the confirmation email locks the order)
  // to force a reload of the live status.
  refreshKey?: number;
}) {
  const [order, setOrder] = useState<BookingOrder | null>(null);
  const [items, setItems] = useState<BookingOrderItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const [pickerOpen, setPickerOpen] = useState(false);
  const [tab, setTab] = useState<PickTab>("food");
  const [food, setFood] = useState<PickGroup[] | null>(null);
  const [pkgs, setPkgs] = useState<PickGroup[] | null>(null);
  const [cName, setCName] = useState("");
  const [cPrice, setCPrice] = useState("");
  const [cQty, setCQty] = useState("1");

  const pickerRef = useRef<HTMLDivElement | null>(null);

  const reload = useCallback(async () => {
    try {
      const full = await loadBookingOrderFull(reservationId);
      setOrder(full?.order ?? null);
      setItems(full?.items ?? []);
      setErr("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't load the pre-order.");
    } finally {
      setLoaded(true);
    }
  }, [reservationId]);

  useEffect(() => {
    setLoaded(false);
    reload();
  }, [reload, refreshKey]);

  const locked = order?.status === "confirmed";

  // CLAUDE.md UX rule: a click that reveals a new section below auto-scrolls it
  // into view (block:center) so the office doesn't have to hunt for it.
  useEffect(() => {
    if (!pickerOpen) return;
    const id = requestAnimationFrame(() => {
      pickerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => cancelAnimationFrame(id);
  }, [pickerOpen]);

  const total = useMemo(
    () => items.reduce((s, i) => s + i.unit_price_pence * i.qty, 0),
    [items],
  );
  const headCount = useMemo(
    () => items.reduce((s, i) => s + i.qty, 0),
    [items],
  );

  async function startOrder() {
    setBusy(true);
    setErr("");
    try {
      const o = await ensureBookingOrder(reservationId, enquiryId ?? null);
      setOrder(o);
      setItems([]);
      setPickerOpen(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't start the pre-order.");
    } finally {
      setBusy(false);
    }
  }

  async function openPicker() {
    setPickerOpen(true);
    if (!food) loadOnARollFood().then(setFood).catch(() => setFood([]));
    if (!pkgs) loadPartyPackages().then(setPkgs).catch(() => setPkgs([]));
  }

  async function addPick(p: PickItem) {
    if (!order) return;
    try {
      const sort = items.length ? Math.max(...items.map((i) => i.sort_order)) + 1 : 0;
      const row = await addBookingOrderItem(order.id, {
        kind: p.kind,
        ref: p.ref,
        name: p.name,
        unit_price_pence: p.unit_price_pence,
        qty: 1,
        sort_order: sort,
      });
      setItems((prev) => [...prev, row]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't add that line.");
    }
  }

  async function addCustom() {
    if (!order || !cName.trim()) return;
    const pricePence = Math.round((parseFloat(cPrice) || 0) * 100);
    const qty = Math.max(1, Math.round(parseFloat(cQty) || 1));
    try {
      const sort = items.length ? Math.max(...items.map((i) => i.sort_order)) + 1 : 0;
      const row = await addBookingOrderItem(order.id, {
        kind: "other",
        ref: null,
        name: cName.trim(),
        unit_price_pence: pricePence,
        qty,
        sort_order: sort,
      });
      setItems((prev) => [...prev, row]);
      setCName("");
      setCPrice("");
      setCQty("1");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't add that line.");
    }
  }

  async function changeQty(it: BookingOrderItem, delta: number) {
    const qty = Math.max(1, it.qty + delta);
    if (qty === it.qty) return;
    setItems((prev) => prev.map((i) => (i.id === it.id ? { ...i, qty } : i)));
    try {
      await updateBookingOrderItem(it.id, { qty });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't update quantity.");
      reload();
    }
  }

  async function removeItem(it: BookingOrderItem) {
    setItems((prev) => prev.filter((i) => i.id !== it.id));
    try {
      await deleteBookingOrderItem(it.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't remove that line.");
      reload();
    }
  }

  async function reopen() {
    setBusy(true);
    setErr("");
    try {
      await reopenBookingOrder(reservationId);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't re-open the order.");
    } finally {
      setBusy(false);
    }
  }

  async function lockNow() {
    setBusy(true);
    setErr("");
    try {
      await lockBookingOrder(reservationId);
      await reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't lock the order.");
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) {
    return (
      <div className="rounded-lg border border-cream/15 bg-ink/40 p-3 text-[11px] text-cream/40">
        Loading pre-order…
      </div>
    );
  }

  // No order yet — offer to start one.
  if (!order) {
    return (
      <div className="rounded-lg border border-cream/15 bg-ink/40 p-3">
        <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-cream/50">
          Pre-order · food, packages &amp; extras
        </p>
        <p className="mb-2 text-[11px] text-cream/50">
          Build what they&apos;ve agreed — it flows to the till, the shift
          warning and the staff profile. Locks when you send the confirmation
          email.
        </p>
        <button
          type="button"
          onClick={startOrder}
          disabled={busy}
          className="rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
        >
          {busy ? "…" : "+ Start a pre-order"}
        </button>
        {err && <p className="mt-2 text-[11px] text-red-400">{err}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-cream/15 bg-ink/40 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-widest text-cream/50">
          Pre-order · food, packages &amp; extras
        </p>
        {locked ? (
          <span className="rounded-full border border-plonkTeal/50 bg-plonkTeal/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-plonkTeal">
            🔒 Confirmed · final
            {order.confirmed_at
              ? ` · ${new Date(order.confirmed_at).toLocaleDateString("en-GB")}`
              : ""}
          </span>
        ) : (
          <span className="rounded-full border border-cream/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-cream/50">
            Draft · editable
          </span>
        )}
      </div>

      {err && <p className="mb-2 text-[11px] text-red-400">{err}</p>}

      {/* Lines */}
      {items.length === 0 ? (
        <p className="mb-2 text-[11px] text-cream/40">
          No items yet{locked ? "." : " — add from the menu or type a custom line."}
        </p>
      ) : (
        <ul className="mb-2 space-y-1">
          {items.map((it) => (
            <li
              key={it.id}
              className="flex items-center gap-2 rounded-md border border-cream/10 bg-ink/40 px-2 py-1.5 text-xs"
            >
              <span
                className={`shrink-0 rounded border px-1 py-0.5 text-[8px] font-bold uppercase tracking-wider ${KIND_PILL[it.kind]}`}
              >
                {KIND_LABEL[it.kind]}
              </span>
              <span className="min-w-0 flex-1 truncate text-cream/90" title={it.name}>
                {it.name}
              </span>
              {locked ? (
                <span className="shrink-0 text-cream/60">×{it.qty}</span>
              ) : (
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => changeQty(it, -1)}
                    className="h-5 w-5 rounded-full border border-cream/20 text-cream/60 hover:border-cream/50"
                    aria-label="Decrease"
                  >
                    –
                  </button>
                  <span className="w-5 text-center text-cream/80">{it.qty}</span>
                  <button
                    type="button"
                    onClick={() => changeQty(it, 1)}
                    className="h-5 w-5 rounded-full border border-cream/20 text-cream/60 hover:border-cream/50"
                    aria-label="Increase"
                  >
                    +
                  </button>
                </span>
              )}
              <span className="w-14 shrink-0 text-right font-bold text-cream/85">
                {money(it.unit_price_pence * it.qty)}
              </span>
              {!locked && (
                <button
                  type="button"
                  onClick={() => removeItem(it)}
                  className="shrink-0 text-red-400/70 hover:text-red-400"
                  aria-label="Remove"
                >
                  ✕
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Running total */}
      <div className="mb-2 flex items-center justify-between border-t border-cream/10 pt-2 text-sm">
        <span className="text-[11px] font-bold uppercase tracking-widest text-cream/45">
          Total{headCount ? ` · ${headCount} item${headCount > 1 ? "s" : ""}` : ""}
        </span>
        <span className="font-display text-xl text-cream">{money(total)}</span>
      </div>

      {/* Controls */}
      {locked ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] text-cream/40">
            Locked when the confirmation email was sent.
          </span>
          <button
            type="button"
            onClick={reopen}
            disabled={busy}
            className="rounded-full border border-plonkYellow/50 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-plonkYellow transition hover:bg-plonkYellow/10 disabled:opacity-40"
            title="Manager override — unlock so the deal can change again"
          >
            🔓 Re-open to edit
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openPicker}
            className="rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110"
          >
            + Add items
          </button>
          {items.length > 0 && (
            <button
              type="button"
              onClick={lockNow}
              disabled={busy}
              className="rounded-full border border-cream/25 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-cream/60 transition hover:border-plonkTeal/60 hover:text-plonkTeal disabled:opacity-40"
              title="Lock as confirmed-final now (also happens automatically when you send the confirmation email)"
            >
              Lock as final
            </button>
          )}
        </div>
      )}

      {/* Picker — click-to-reveal, auto-scrolled into view */}
      {pickerOpen && !locked && (
        <div
          ref={pickerRef}
          className="mt-3 scroll-mt-24 rounded-lg border border-cream/15 bg-ink/60 p-2.5"
        >
          <div className="mb-2 flex items-center justify-between">
            <div className="flex gap-1">
              {(
                [
                  ["food", "Food"],
                  ["packages", "Packages"],
                  ["custom", "Custom"],
                ] as [PickTab, string][]
              ).map(([t, label]) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className={`rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-wider transition ${
                    tab === t
                      ? "border-plonkTeal bg-plonkTeal/15 text-plonkTeal"
                      : "border-cream/15 text-cream/55 hover:border-cream/40"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="text-[10px] font-bold uppercase tracking-wider text-cream/40 hover:text-cream/70"
            >
              Done
            </button>
          </div>

          {tab === "custom" ? (
            <div className="space-y-2">
              <input
                value={cName}
                onChange={(e) => setCName(e.target.value)}
                placeholder="Line name (e.g. Bespoke grazing table)"
                className="w-full rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream placeholder:text-cream/35"
              />
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-cream/50">
                    £
                  </span>
                  <input
                    value={cPrice}
                    onChange={(e) => setCPrice(e.target.value)}
                    inputMode="decimal"
                    placeholder="Unit price"
                    className="w-full rounded-md border border-cream/20 bg-ink py-1.5 pl-6 pr-2.5 text-sm text-cream placeholder:text-cream/35"
                  />
                </div>
                <input
                  value={cQty}
                  onChange={(e) => setCQty(e.target.value)}
                  inputMode="numeric"
                  placeholder="Qty"
                  className="w-16 rounded-md border border-cream/20 bg-ink px-2.5 py-1.5 text-sm text-cream placeholder:text-cream/35"
                />
                <button
                  type="button"
                  onClick={addCustom}
                  disabled={!cName.trim()}
                  className="shrink-0 rounded-full bg-plonkTeal px-4 py-1.5 text-[11px] font-bold uppercase tracking-wider text-ink transition hover:brightness-110 disabled:opacity-40"
                >
                  Add
                </button>
              </div>
            </div>
          ) : (
            <PickList groups={tab === "food" ? food : pkgs} onPick={addPick} />
          )}
        </div>
      )}
    </div>
  );
}

function PickList({
  groups,
  onPick,
}: {
  groups: PickGroup[] | null;
  onPick: (p: PickItem) => void;
}) {
  if (groups === null) {
    return <p className="py-3 text-center text-[11px] text-cream/40">Loading live menu…</p>;
  }
  if (groups.length === 0) {
    return (
      <p className="py-3 text-center text-[11px] text-cream/40">
        Nothing live to pick — use the Custom tab.
      </p>
    );
  }
  return (
    <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
      {groups.map((g) => (
        <div key={g.title}>
          <p className="mb-1 text-[9px] font-bold uppercase tracking-widest text-cream/35">
            {g.title}
          </p>
          <div className="space-y-1">
            {g.items.map((it, idx) => (
              <button
                key={`${it.ref ?? "x"}-${idx}`}
                type="button"
                onClick={() => onPick(it)}
                className="flex w-full items-center gap-2 rounded-md border border-cream/10 bg-ink/40 px-2 py-1.5 text-left text-xs transition hover:border-plonkTeal/50 hover:bg-plonkTeal/5"
              >
                <span className="min-w-0 flex-1 truncate text-cream/90" title={it.name}>
                  {it.name}
                </span>
                <span className="shrink-0 text-cream/55">
                  {it.unit_price_pence ? money(it.unit_price_pence) : "—"}
                </span>
                <span className="shrink-0 text-plonkTeal">+</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
