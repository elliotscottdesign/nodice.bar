"use client";

import { useEffect, useState } from "react";

// =============================================================
// /pokerdice — the Poker Dice score card (founder, 6 Dec 2026)
// =============================================================
// "Make it an app at nodice.bar/pokerdice … the same style as the darts:
// add players, they get a grid, they put in the score as they go round.
// Players can load their own by scanning the QR — one player, one screen,
// its own safe area — or have one screen for the whole game. People type in
// their score, it adds in the bonuses and totals everything up for them."
//
// The same game as the paper card the till prints on Sundays (the rules
// Yahtzee players know, under our name — never call it Yahtzee here).
//
// Every phone keeps its OWN card, in its own storage: nothing goes to a
// server, so nobody across the room can open it or wipe it, and a refresh or
// a locked screen comes back to the same numbers. Like /score, it sits
// outside the (public) layout — one phone screen, nothing to click away to.
// =============================================================

const MAX_PLAYERS = 6;
const SAVE_KEY = "nd_pokerdice_v1";

const C = {
  ink: "#07130E",
  card: "#0D2118",
  card2: "#123024",
  line: "rgba(52,211,153,.28)",
  lineDim: "rgba(52,211,153,.13)",
  green: "#34D399",
  gold: "#F4C542",
  text: "#F2F5EE",
  dim: "#93A89C",
  red: "#F87171",
};

const DISPLAY = "'Bebas Neue', Impact, sans-serif";
const BODY = "Inter, system-ui, sans-serif";

type Cat = "ones" | "twos" | "threes" | "fours" | "fives" | "sixes" | "k3" | "k4" | "fh" | "ss" | "ls" | "pd" | "ch";

type Row = {
  id: Cat;
  name: string;
  how: string;
  face?: number; // upper section: the die that counts
  fixed?: number; // lower section: a set score (or 0)
  sum?: boolean; // add up all five dice
};

const UPPER: Row[] = [
  { id: "ones", name: "Aces", how: "Add up only the 1s", face: 1 },
  { id: "twos", name: "Twos", how: "Add up only the 2s", face: 2 },
  { id: "threes", name: "Threes", how: "Add up only the 3s", face: 3 },
  { id: "fours", name: "Fours", how: "Add up only the 4s", face: 4 },
  { id: "fives", name: "Fives", how: "Add up only the 5s", face: 5 },
  { id: "sixes", name: "Sixes", how: "Add up only the 6s", face: 6 },
];
const LOWER: Row[] = [
  { id: "k3", name: "3 of a kind", how: "Three the same? Add up all 5 dice", sum: true },
  { id: "k4", name: "4 of a kind", how: "Four the same? Add up all 5 dice", sum: true },
  { id: "fh", name: "Full house", how: "Three of one + two of another", fixed: 25 },
  { id: "ss", name: "Sm straight", how: "A run of 4 (like 2-3-4-5)", fixed: 30 },
  { id: "ls", name: "Lg straight", how: "A run of 5 (1-2-3-4-5 or 2-3-4-5-6)", fixed: 40 },
  { id: "pd", name: "Poker Dice", how: "All 5 dice the same", fixed: 50 },
  { id: "ch", name: "Chance", how: "Anything — add up all 5 dice", sum: true },
];
const ALL = [...UPPER, ...LOWER];
const BOXES = ALL.length; // 13 turns a game

type Player = {
  id: string;
  name: string;
  s: Partial<Record<Cat, number>>;
  extra: number; // extra Poker Dice after a 50 — 100 points each
};

type State = {
  v: 1;
  mode: "me" | "table";
  started: boolean;
  players: Player[];
  // 🎲 the phone's own dice for whoever's go it is (founder, 6 Dec 2026)
  dice?: Dice | null;
};

type Dice = { v: number[]; held: boolean[]; rolls: number };
const MAX_ROLLS = 3;
const d6 = () => {
  try {
    return (crypto.getRandomValues(new Uint32Array(1))[0] % 6) + 1;
  } catch {
    return Math.floor(Math.random() * 6) + 1;
  }
};

// What a set of dice scores in each box. A second Poker Dice, once the Poker
// Dice box is filled, can stand in for a full house or either straight.
const diceScore = (cat: Cat, v: number[], p: Player): number => {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  v.forEach((x) => counts[x]++);
  const sum = v.reduce((t, x) => t + x, 0);
  const most = Math.max(...counts);
  const five = most === 5;
  const joker = five && typeof p.s.pd === "number";
  const has = (...f: number[]) => f.every((x) => counts[x] > 0);
  switch (cat) {
    case "ones": return counts[1];
    case "twos": return counts[2] * 2;
    case "threes": return counts[3] * 3;
    case "fours": return counts[4] * 4;
    case "fives": return counts[5] * 5;
    case "sixes": return counts[6] * 6;
    case "k3": return most >= 3 ? sum : 0;
    case "k4": return most >= 4 ? sum : 0;
    case "fh": return (counts.includes(3) && counts.includes(2)) || joker ? 25 : 0;
    case "ss": return has(1, 2, 3, 4) || has(2, 3, 4, 5) || has(3, 4, 5, 6) || joker ? 30 : 0;
    case "ls": return has(1, 2, 3, 4, 5) || has(2, 3, 4, 5, 6) || joker ? 40 : 0;
    case "pd": return five ? 50 : 0;
    case "ch": return sum;
    default: return 0;
  }
};

const uid = () => Math.random().toString(36).slice(2, 9);
const fresh = (mode: State["mode"] = "table"): State => ({ v: 1, mode, started: false, players: [] });

const filled = (p: Player) => ALL.filter((r) => typeof p.s[r.id] === "number").length;
const upperSum = (p: Player) => UPPER.reduce((t, r) => t + (p.s[r.id] ?? 0), 0);
const upperDone = (p: Player) => UPPER.every((r) => typeof p.s[r.id] === "number");
const bonus = (p: Player) => (upperSum(p) >= 63 ? 35 : 0);
const upperTotal = (p: Player) => upperSum(p) + bonus(p);
const lowerTotal = (p: Player) => LOWER.reduce((t, r) => t + (p.s[r.id] ?? 0), 0) + p.extra * 100;
const grand = (p: Player) => upperTotal(p) + lowerTotal(p);

// "DAVE'S GO" — a name ending in s just takes the apostrophe
const possessive = (name: string) => {
  const n = String(name || "").trim();
  if (!n) return "their";
  return /s$/i.test(n) ? `${n}'` : `${n}'s`;
};

export default function PokerDicePage() {
  const [st, setSt] = useState<State | null>(null);
  const [pick, setPick] = useState<{ pid: string; cat: Cat | "extra" } | null>(null);
  const [rules, setRules] = useState(false);
  const [armed, setArmed] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null); // the name box just added
  const [spin, setSpin] = useState<number[] | null>(null); // dice tumbling mid-roll

  // This phone's card, loaded after mount (the page is pre-rendered).
  useEffect(() => {
    let s: State | null = null;
    try {
      const raw = window.localStorage.getItem(SAVE_KEY);
      if (raw) {
        const j = JSON.parse(raw);
        if (j && j.v === 1 && Array.isArray(j.players)) s = j as State;
      }
    } catch {
      /* private browsing — a card for this visit only */
    }
    setSt(s || fresh());
  }, []);

  const save = (next: State) => {
    setSt(next);
    try {
      window.localStorage.setItem(SAVE_KEY, JSON.stringify(next));
    } catch {
      /* fine */
    }
  };

  // Keep the screen awake — a card that locks between turns is worse than paper.
  useEffect(() => {
    let lock: { release: () => void } | null = null;
    const ask = async () => {
      try {
        if ("wakeLock" in navigator) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          lock = await (navigator as any).wakeLock.request("screen");
        }
      } catch {
        /* fine */
      }
    };
    ask();
    const onVis = () => {
      if (!document.hidden) ask();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      try {
        lock?.release();
      } catch {
        /* fine */
      }
    };
  }, []);

  if (!st) {
    return (
      <Shell>
        <div style={{ margin: "auto", color: C.dim, fontSize: 14 }}>Opening your card…</div>
      </Shell>
    );
  }

  // Two taps to clear, never one: a stray thumb must not wipe a game.
  const twoTap = (go: () => void) => {
    if (!armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 3000);
      return;
    }
    setArmed(false);
    go();
  };

  // ══ SETUP ═══════════════════════════════════════════════════════════════
  if (!st.started) {
    const setMode = (mode: State["mode"]) => {
      const blank = { id: uid(), name: "", s: {}, extra: 0 };
      const players = mode === "me" ? [st.players[0] || blank] : st.players.length ? st.players : [blank];
      if (players[0] === blank) setFocusId(blank.id);
      save({ ...st, mode, players });
    };
    const addPlayer = () => {
      if (st.players.length >= MAX_PLAYERS) return;
      const id = uid();
      setFocusId(id);
      save({ ...st, players: [...st.players, { id, name: "", s: {}, extra: 0 }] });
    };
    const ready = st.players.length >= 1 && st.players.every((p) => p.name.trim());
    const choice = (mode: State["mode"], title: string, sub: string) => {
      const on = st.mode === mode && st.players.length > 0;
      return (
        <button
          onClick={() => setMode(mode)}
          style={{
            flex: 1,
            textAlign: "left",
            padding: "12px 12px 13px",
            borderRadius: 14,
            cursor: "pointer",
            background: on ? "rgba(52,211,153,.16)" : "rgba(255,255,255,.04)",
            border: `1px solid ${on ? C.green : "rgba(255,255,255,.12)"}`,
            color: C.text,
          }}
        >
          <div style={{ fontFamily: DISPLAY, fontSize: 25, letterSpacing: ".03em", lineHeight: 1, color: on ? "#fff" : C.text }}>
            {title}
          </div>
          <div style={{ fontSize: 12.5, color: C.dim, marginTop: 5, lineHeight: 1.35 }}>{sub}</div>
        </button>
      );
    };

    return (
      <Shell>
        <Head onRules={() => setRules(true)} />
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", paddingBottom: 8 }}>
          <div style={{ fontFamily: DISPLAY, fontSize: "clamp(30px, 9vw, 44px)", color: "#fff", letterSpacing: ".02em", lineHeight: 1, margin: "4px 0 10px" }}>
            NEW GAME
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            {choice("me", "🙋 JUST ME", "My own card on this phone. Everyone at the table scans the QR and keeps their own.")}
            {choice("table", "👥 WHOLE TABLE", "One phone for the game — everyone’s scores side by side.")}
          </div>

          {st.players.length > 0 && (
            <>
              <div style={{ fontFamily: DISPLAY, fontSize: 20, color: C.gold, letterSpacing: ".04em", marginBottom: 6 }}>
                {st.mode === "me" ? "YOUR NAME" : "WHO’S PLAYING?"}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                {st.players.map((p, i) => (
                  <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    {st.mode === "table" && (
                      <span style={{ fontFamily: DISPLAY, fontSize: 22, color: C.green, width: 18 }}>{i + 1}</span>
                    )}
                    <input
                      value={p.name}
                      maxLength={14}
                      onChange={(e) =>
                        save({ ...st, players: st.players.map((q) => (q.id === p.id ? { ...q, name: e.target.value } : q)) })
                      }
                      placeholder="Name"
                      autoCapitalize="words"
                      autoFocus={p.id === focusId}
                      enterKeyHint={st.mode === "table" && i === st.players.length - 1 && st.players.length < MAX_PLAYERS ? "next" : "done"}
                      onKeyDown={(e) => {
                        // RETURN on the last name adds the next player
                        if (e.key === "Enter" && st.mode === "table" && i === st.players.length - 1 && p.name.trim()) addPlayer();
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        padding: "13px 12px",
                        fontSize: 16,
                        borderRadius: 10,
                        background: "#000",
                        border: `1px solid ${C.line}`,
                        color: "#fff",
                        outline: "none",
                        fontFamily: BODY,
                      }}
                    />
                    {st.mode === "table" && st.players.length > 1 && (
                      <button
                        onClick={() => save({ ...st, players: st.players.filter((q) => q.id !== p.id) })}
                        aria-label={`Remove player ${i + 1}`}
                        style={{
                          padding: "12px",
                          borderRadius: 10,
                          background: "rgba(255,255,255,.05)",
                          border: "1px solid rgba(255,255,255,.12)",
                          color: C.dim,
                          cursor: "pointer",
                          fontSize: 15,
                        }}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {st.mode === "table" && st.players.length < MAX_PLAYERS && (
                <button
                  onClick={addPlayer}
                  style={{
                    width: "100%",
                    padding: "14px",
                    borderRadius: 12,
                    background: "rgba(255,255,255,.05)",
                    border: `1px dashed ${C.line}`,
                    color: C.text,
                    cursor: "pointer",
                    fontFamily: DISPLAY,
                    fontSize: 20,
                    letterSpacing: ".04em",
                    marginBottom: 12,
                  }}
                >
                  + ADD A PLAYER
                </button>
              )}
              <button
                disabled={!ready}
                onClick={() =>
                  save({
                    ...st,
                    started: true,
                    players: st.players.map((p) => ({ ...p, name: p.name.trim(), s: {}, extra: 0 })),
                  })
                }
                style={{
                  width: "100%",
                  padding: "15px",
                  borderRadius: 999,
                  border: "none",
                  cursor: ready ? "pointer" : "default",
                  background: ready ? C.gold : "rgba(255,255,255,.08)",
                  color: ready ? "#14110A" : C.dim,
                  fontFamily: DISPLAY,
                  fontSize: 24,
                  letterSpacing: ".05em",
                }}
              >
                {ready ? "START THE GAME" : st.mode === "me" ? "TYPE YOUR NAME" : "NAME EVERY PLAYER"}
              </button>
            </>
          )}

          <button
            onClick={() => setRules(true)}
            style={{
              display: "block",
              margin: "16px auto 0",
              background: "none",
              border: "none",
              color: C.green,
              fontSize: 14,
              textDecoration: "underline",
              cursor: "pointer",
              fontFamily: BODY,
            }}
          >
            New to Poker Dice? How to play
          </button>
        </div>
        {rules && <Rules onClose={() => setRules(false)} />}
      </Shell>
    );
  }

  // ══ THE GAME ════════════════════════════════════════════════════════════
  const players = st.players;
  const over = players.every((p) => filled(p) === BOXES);
  // whose go: the player with the fewest boxes filled (ties → seat order)
  const next = over ? null : players.reduce((a, p) => (filled(p) < filled(a) ? p : a), players[0]);
  const turnNo = Math.min(BOXES, Math.min(...players.map(filled)) + 1);
  const best = Math.max(...players.map(grand));
  const winners = players.filter((p) => grand(p) === best);

  const setScore = (pid: string, cat: Cat, v: number | null) =>
    save({
      ...st,
      players: players.map((p) => {
        if (p.id !== pid) return p;
        const s = { ...p.s };
        if (v === null) delete s[cat];
        else s[cat] = v;
        // the extra-Poker-Dice bonus only stands on a scored 50
        return { ...p, s, extra: cat === "pd" && v !== 50 ? 0 : p.extra };
      }),
    });
  const setExtra = (pid: string, n: number) =>
    save({ ...st, players: players.map((p) => (p.id === pid ? { ...p, extra: Math.max(0, Math.min(9, n)) } : p)) });

  // ── 🎲 the dice ──────────────────────────────────────────────────────
  const dice = !over && st.dice && st.dice.rolls > 0 ? st.dice : null;
  const roll = () => {
    if (over || spin) return;
    const cur: Dice = dice || { v: [1, 2, 3, 4, 5], held: [false, false, false, false, false], rolls: 0 };
    if (cur.rolls >= MAX_ROLLS || cur.held.every(Boolean)) return;
    const final = cur.v.map((x, i) => (cur.held[i] ? x : d6()));
    // a short tumble, then the dice land
    let n = 0;
    const tick = () => {
      n++;
      if (n < 8) {
        setSpin(cur.v.map((x, i) => (cur.held[i] ? x : d6())));
        setTimeout(tick, 55);
      } else {
        setSpin(null);
        save({ ...st, dice: { v: final, held: cur.held, rolls: cur.rolls + 1 } });
      }
    };
    tick();
  };
  const toggleHold = (i: number) => {
    if (!dice || spin || dice.rolls >= MAX_ROLLS) return;
    save({ ...st, dice: { ...dice, held: dice.held.map((h, j) => (j === i ? !h : h)) } });
  };
  // the rolled dice go into a box: its score goes in, an extra Poker Dice
  // after a 50 adds its 100, the dice clear and play passes on
  const scoreDice = (pid: string, cat: Cat) => {
    if (!dice) return;
    save({
      ...st,
      dice: null,
      players: players.map((p) => {
        if (p.id !== pid) return p;
        const v = diceScore(cat, dice.v, p);
        const five = dice.v.every((x) => x === dice.v[0]);
        const bonusPD = five && p.s.pd === 50 && cat !== "pd" ? 1 : 0;
        return { ...p, s: { ...p.s, [cat]: v }, extra: p.extra + bonusPD };
      }),
    });
  };

  const solo = players.length === 1;
  const cols = `minmax(${players.length > 4 ? 92 : 104}px, ${solo ? "1.5fr" : "1.25fr"}) repeat(${players.length}, minmax(0, 1fr))`;
  const cellBase: React.CSSProperties = {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 34,
    borderBottom: `1px solid ${C.lineDim}`,
    borderLeft: `1px solid ${C.lineDim}`,
    fontVariantNumeric: "tabular-nums",
  };

  const labelCell = (r: Row) => (
    <div
      style={{
        ...cellBase,
        borderLeft: "none",
        justifyContent: "flex-start",
        gap: 6,
        padding: "0 6px 0 2px",
        fontFamily: DISPLAY,
        fontSize: 18,
        letterSpacing: ".02em",
        lineHeight: 1,
        color: C.text,
        textTransform: "uppercase",
        whiteSpace: "nowrap",
        overflow: "hidden",
      }}
    >
      {r.face ? <Die n={r.face} size={17} /> : null}
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</span>
    </div>
  );

  const scoreCell = (p: Player, r: Row) => {
    const v = p.s[r.id];
    const has = typeof v === "number";
    const isNext = next?.id === p.id;
    // dice rolled for this player: the empty box shows what it would score
    const preview = dice && isNext && !has ? diceScore(r.id, dice.v, p) : null;
    if (preview !== null) {
      return (
        <button
          key={p.id + r.id}
          onClick={() => scoreDice(p.id, r.id)}
          aria-label={`Score ${preview} in ${r.name} for ${p.name}`}
          style={{
            ...cellBase,
            cursor: "pointer",
            border: "none",
            borderBottom: `1px solid ${C.lineDim}`,
            borderLeft: `1px solid ${C.lineDim}`,
            background: preview ? "rgba(244,197,66,.18)" : "rgba(244,197,66,.06)",
            boxShadow: `inset 0 0 0 1px ${preview ? "rgba(244,197,66,.55)" : "rgba(244,197,66,.2)"}`,
            color: preview ? C.gold : "rgba(244,197,66,.45)",
            fontFamily: BODY,
            fontWeight: 800,
            fontSize: 17,
            padding: 0,
          }}
        >
          {preview}
        </button>
      );
    }
    return (
      <button
        key={p.id + r.id}
        onClick={() => setPick({ pid: p.id, cat: r.id })}
        aria-label={`${r.name} for ${p.name}`}
        style={{
          ...cellBase,
          cursor: "pointer",
          border: "none",
          borderBottom: `1px solid ${C.lineDim}`,
          borderLeft: `1px solid ${C.lineDim}`,
          background: has ? "transparent" : isNext && !solo ? "rgba(244,197,66,.07)" : "rgba(255,255,255,.025)",
          color: has ? (v === 0 ? C.dim : "#fff") : "rgba(255,255,255,.22)",
          fontFamily: BODY,
          fontWeight: 700,
          fontSize: 17,
          padding: 0,
        }}
      >
        {has ? (v === 0 ? "✕" : v) : "·"}
      </button>
    );
  };

  // GRAND TOTAL stays pinned to the bottom of the card while it scrolls
  const pin = (strong: boolean): React.CSSProperties =>
    strong ? { position: "sticky", bottom: 0, zIndex: 1, borderTop: `1px solid ${C.gold}`, background: "#16301F" } : {};
  const sumRow = (label: string, val: (p: Player) => React.ReactNode, strong = false, key = label) => (
    <div key={key} style={{ display: "contents" }}>
      <div
        style={{
          ...cellBase,
          borderLeft: "none",
          justifyContent: "flex-start",
          padding: "0 6px 0 2px",
          fontFamily: DISPLAY,
          fontSize: strong ? 20 : 16,
          letterSpacing: ".03em",
          color: strong ? C.gold : C.green,
          background: "rgba(52,211,153,.06)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          ...pin(strong),
        }}
      >
        {label}
      </div>
      {players.map((p) => (
        <div
          key={p.id + label}
          style={{
            ...cellBase,
            background: "rgba(52,211,153,.06)",
            fontFamily: strong ? DISPLAY : BODY,
            fontWeight: 700,
            fontSize: strong ? 24 : 15,
            color: strong ? C.gold : C.text,
            ...pin(strong),
          }}
        >
          {val(p)}
        </div>
      ))}
    </div>
  );

  const picking = pick ? players.find((p) => p.id === pick.pid) : null;
  const pickRow = pick && pick.cat !== "extra" ? ALL.find((r) => r.id === pick.cat) || null : null;

  return (
    <Shell>
      <Head onRules={() => setRules(true)} />

      {/* whose go / the winner */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "8px 12px",
          borderRadius: 12,
          background: over ? "rgba(244,197,66,.14)" : C.card,
          border: `1px solid ${over ? C.gold : C.line}`,
          marginBottom: 8,
        }}
      >
        {over ? (
          <div style={{ fontFamily: DISPLAY, fontSize: 24, color: C.gold, letterSpacing: ".03em", lineHeight: 1.05 }}>
            🏆 {solo ? `FINAL SCORE ${best}` : winners.length > 1 ? `A TIE ON ${best}!` : `${winners[0].name.toUpperCase()} WINS · ${best}`}
          </div>
        ) : (
          <div style={{ fontFamily: DISPLAY, fontSize: 22, color: "#fff", letterSpacing: ".03em", lineHeight: 1.05 }}>
            {solo ? `TURN ${turnNo} OF ${BOXES}` : `${possessive(next!.name).toUpperCase()} GO`}
            <span style={{ fontFamily: BODY, fontSize: 12, color: C.dim, letterSpacing: 0, marginLeft: 8 }}>
              {solo ? "tap a box to score it" : `turn ${turnNo} of ${BOXES} · tap their box`}
            </span>
          </div>
        )}
      </div>

      {/* 🎲 the dice — roll, tap to hold, roll again (3 rolls), then tap a box */}
      {!over && next && (
        <DiceTray
          who={solo ? "" : next.name}
          dice={dice}
          spin={spin}
          onRoll={roll}
          onHold={toggleHold}
        />
      )}

      {/* the card */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", borderRadius: 12, border: `1px solid ${C.line}`, background: C.card }}>
        <div style={{ display: "grid", gridTemplateColumns: cols }}>
          {/* names */}
          <div
            style={{
              ...cellBase,
              borderLeft: "none",
              position: "sticky",
              top: 0,
              zIndex: 2,
              background: C.card2,
              justifyContent: "flex-start",
              padding: "0 4px",
              fontFamily: DISPLAY,
              fontSize: 15,
              color: C.dim,
              letterSpacing: ".04em",
            }}
          >
            UPPER
          </div>
          {players.map((p) => (
            <div
              key={p.id}
              style={{
                ...cellBase,
                position: "sticky",
                top: 0,
                zIndex: 2,
                background: next?.id === p.id && !solo ? "#3A3212" : C.card2,
                fontFamily: DISPLAY,
                fontSize: 17,
                letterSpacing: ".02em",
                color: next?.id === p.id && !solo ? C.gold : "#fff",
                padding: "0 2px",
                overflow: "hidden",
                whiteSpace: "nowrap",
                textOverflow: "ellipsis",
                textTransform: "uppercase",
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{p.name}</span>
            </div>
          ))}

          {UPPER.map((r) => (
            <div key={r.id} style={{ display: "contents" }}>
              {labelCell(r)}
              {players.map((p) => scoreCell(p, r))}
            </div>
          ))}
          {sumRow("TOTAL", (p) => upperSum(p))}
          {sumRow(
            "BONUS 63+",
            (p) =>
              bonus(p) ? (
                <span style={{ color: C.green }}>+35</span>
              ) : upperDone(p) ? (
                <span style={{ color: C.dim }}>0</span>
              ) : (
                <span style={{ color: C.dim, fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap" }}>
                  {players.length > 3 ? `−${63 - upperSum(p)}` : `${63 - upperSum(p)} to go`}
                </span>
              ),
          )}
          {sumRow("UPPER TOTAL", (p) => upperTotal(p))}

          {/* lower */}
          <div
            style={{
              ...cellBase,
              borderLeft: "none",
              justifyContent: "flex-start",
              padding: "0 4px",
              fontFamily: DISPLAY,
              fontSize: 15,
              color: C.dim,
              letterSpacing: ".04em",
              background: C.card2,
              gridColumn: `1 / span ${players.length + 1}`,
              minHeight: 26,
            }}
          >
            LOWER
          </div>
          {LOWER.map((r) => (
            <div key={r.id} style={{ display: "contents" }}>
              {labelCell(r)}
              {players.map((p) => scoreCell(p, r))}
            </div>
          ))}
          {/* the extra-Poker-Dice bonus: 100 a time */}
          <div style={{ display: "contents" }}>
            <div
              style={{
                ...cellBase,
                borderLeft: "none",
                justifyContent: "flex-start",
                padding: "0 6px 0 2px",
                fontFamily: DISPLAY,
                fontSize: 16,
                letterSpacing: ".02em",
                color: C.text,
                whiteSpace: "nowrap",
                overflow: "hidden",
              }}
            >
              PD BONUS ×100
            </div>
            {players.map((p) => (
              <button
                key={p.id + "x"}
                onClick={() => setPick({ pid: p.id, cat: "extra" })}
                aria-label={`Poker Dice bonus for ${p.name}`}
                style={{
                  ...cellBase,
                  border: "none",
                  borderBottom: `1px solid ${C.lineDim}`,
                  borderLeft: `1px solid ${C.lineDim}`,
                  cursor: "pointer",
                  background: "rgba(255,255,255,.025)",
                  color: p.extra ? C.green : "rgba(255,255,255,.22)",
                  fontWeight: 700,
                  fontSize: 15,
                  fontFamily: BODY,
                  padding: 0,
                }}
              >
                {p.extra ? `+${p.extra * 100}` : "·"}
              </button>
            ))}
          </div>
          {sumRow("LOWER TOTAL", (p) => lowerTotal(p))}
          {sumRow("GRAND TOTAL", (p) => grand(p), true)}
        </div>
      </div>

      {/* bottom bar */}
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        {over && (
          <button
            onClick={() => save({ ...st, dice: null, players: players.map((p) => ({ ...p, s: {}, extra: 0 })) })}
            style={{
              flex: 2,
              padding: "13px",
              borderRadius: 999,
              border: "none",
              background: C.gold,
              color: "#14110A",
              fontFamily: DISPLAY,
              fontSize: 21,
              letterSpacing: ".04em",
              cursor: "pointer",
            }}
          >
            PLAY AGAIN
          </button>
        )}
        <button
          onClick={() => twoTap(() => save({ ...fresh(st.mode), players: players.map((p) => ({ ...p, s: {}, extra: 0 })) }))}
          style={{
            flex: 1,
            padding: "13px",
            borderRadius: 999,
            background: armed ? "rgba(248,113,113,.15)" : "rgba(255,255,255,.05)",
            border: `1px solid ${armed ? C.red : "rgba(255,255,255,.14)"}`,
            color: armed ? C.red : C.dim,
            fontFamily: DISPLAY,
            fontSize: 19,
            letterSpacing: ".04em",
            cursor: "pointer",
          }}
        >
          {armed ? "TAP AGAIN TO CLEAR" : "NEW GAME"}
        </button>
      </div>

      {picking && pick && (
        <Picker
          player={picking}
          row={pickRow}
          extra={pick.cat === "extra"}
          onClose={() => setPick(null)}
          onScore={(v) => {
            if (pickRow) setScore(picking.id, pickRow.id, v);
            setPick(null);
          }}
          onExtra={(n) => setExtra(picking.id, n)}
        />
      )}
      {rules && <Rules onClose={() => setRules(false)} />}
    </Shell>
  );
}

// ── the sheet that comes up when a box is tapped ─────────────────────────
function Picker({
  player,
  row,
  extra,
  onClose,
  onScore,
  onExtra,
}: {
  player: Player;
  row: Row | null;
  extra: boolean;
  onClose: () => void;
  onScore: (v: number | null) => void;
  onExtra: (n: number) => void;
}) {
  const [typed, setTyped] = useState("");
  const has = row ? typeof player.s[row.id] === "number" : false;
  const n = Number(typed);
  const typedOk = typed !== "" && (n === 0 || (n >= 5 && n <= 30));

  const big = (label: React.ReactNode, onClick: () => void, opts: { sub?: string; tone?: "gold" | "dim" } = {}) => (
    <button
      onClick={onClick}
      style={{
        padding: "12px 6px 10px",
        borderRadius: 12,
        cursor: "pointer",
        background: opts.tone === "gold" ? C.gold : opts.tone === "dim" ? "rgba(255,255,255,.05)" : "rgba(52,211,153,.12)",
        border: `1px solid ${opts.tone === "gold" ? C.gold : opts.tone === "dim" ? "rgba(255,255,255,.14)" : C.line}`,
        color: opts.tone === "gold" ? "#14110A" : "#fff",
        fontFamily: DISPLAY,
        fontSize: 28,
        lineHeight: 1,
      }}
    >
      {label}
      {opts.sub && (
        <div style={{ fontFamily: BODY, fontSize: 11, fontWeight: 600, marginTop: 4, color: opts.tone === "gold" ? "#14110A" : C.dim }}>
          {opts.sub}
        </div>
      )}
    </button>
  );

  let body: React.ReactNode = null;
  let title = "";
  let how = "";
  if (extra) {
    title = "POKER DICE BONUS";
    const ok = player.s.pd === 50;
    how = ok
      ? "Rolled Poker Dice AGAIN after scoring 50? Each one is worth 100 more. Score the roll in any open box as normal too."
      : "This only counts once you’ve scored 50 in the Poker Dice box.";
    body = ok ? (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 18 }}>
        {big("−", () => onExtra(player.extra - 1), { tone: "dim" })}
        <div style={{ fontFamily: DISPLAY, fontSize: 46, color: C.green, minWidth: 110, textAlign: "center" }}>
          +{player.extra * 100}
        </div>
        {big("+", () => onExtra(player.extra + 1), { tone: "gold" })}
      </div>
    ) : null;
  } else if (row) {
    title = row.name.toUpperCase();
    how = row.how;
    if (row.face) {
      const f = row.face;
      body = (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
          {[0, 1, 2, 3, 4, 5].map((k) =>
            big(k === 0 ? "0" : k * f, () => onScore(k * f), { sub: k === 0 ? "none" : `${k} × ${f}`, tone: k === 0 ? "dim" : undefined }),
          )}
        </div>
      );
    } else if (row.fixed) {
      body = (
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 8 }}>
          {big(row.fixed, () => onScore(row.fixed!), { sub: "got it", tone: "gold" })}
          {big("0", () => onScore(0), { sub: "cross it off", tone: "dim" })}
        </div>
      );
    } else {
      const key = (k: string) => {
        if (k === "⌫") setTyped((t) => t.slice(0, -1));
        else setTyped((t) => (t + k).replace(/^0(\d)/, "$1").slice(0, 2));
      };
      body = (
        <>
          <div
            style={{
              textAlign: "center",
              fontFamily: DISPLAY,
              fontSize: 46,
              lineHeight: 1.1,
              color: typed ? (typedOk ? "#fff" : C.red) : "rgba(255,255,255,.25)",
              marginBottom: 6,
            }}
          >
            {typed || "0"}
          </div>
          {typed !== "" && !typedOk && (
            <div style={{ textAlign: "center", fontSize: 12.5, color: C.red, marginTop: -4, marginBottom: 6 }}>
              Five dice add up to between 5 and 30 — or 0 to cross it off.
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", "⌫", "0"].map((k) => (
              <button
                key={k}
                onClick={() => key(k)}
                style={{
                  padding: "11px 0",
                  borderRadius: 10,
                  background: "rgba(255,255,255,.06)",
                  border: "1px solid rgba(255,255,255,.12)",
                  color: "#fff",
                  fontFamily: DISPLAY,
                  fontSize: 26,
                  cursor: "pointer",
                }}
              >
                {k}
              </button>
            ))}
            <button
              disabled={!typedOk}
              onClick={() => onScore(n)}
              style={{
                padding: "11px 0",
                borderRadius: 10,
                background: typedOk ? C.gold : "rgba(255,255,255,.06)",
                border: "none",
                color: typedOk ? "#14110A" : C.dim,
                fontFamily: DISPLAY,
                fontSize: 24,
                cursor: typedOk ? "pointer" : "default",
              }}
            >
              OK
            </button>
          </div>
        </>
      );
    }
  }

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, zIndex: 20, background: "rgba(0,0,0,.6)", display: "flex", alignItems: "flex-end", justifyContent: "center" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 560,
          background: C.card,
          borderTop: `2px solid ${C.gold}`,
          borderRadius: "18px 18px 0 0",
          padding: "14px 14px max(16px, env(safe-area-inset-bottom))",
          boxSizing: "border-box",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
          <div style={{ fontFamily: DISPLAY, fontSize: 30, color: "#fff", letterSpacing: ".02em", lineHeight: 1 }}>
            {row?.face ? (
              <span style={{ display: "inline-block", verticalAlign: "-3px", marginRight: 8 }}>
                <Die n={row.face} size={26} />
              </span>
            ) : null}
            {title}
          </div>
          <div style={{ fontFamily: DISPLAY, fontSize: 20, color: C.gold, letterSpacing: ".03em", whiteSpace: "nowrap" }}>
            {player.name.toUpperCase()}
          </div>
        </div>
        <div style={{ fontSize: 13.5, color: C.dim, margin: "5px 0 12px", lineHeight: 1.4 }}>{how}</div>
        {body}
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          {has && (
            <button
              onClick={() => onScore(null)}
              style={{
                flex: 1,
                padding: "12px",
                borderRadius: 999,
                background: "rgba(248,113,113,.1)",
                border: `1px solid ${C.red}`,
                color: C.red,
                fontFamily: DISPLAY,
                fontSize: 18,
                letterSpacing: ".04em",
                cursor: "pointer",
              }}
            >
              EMPTY THIS BOX
            </button>
          )}
          <button
            onClick={onClose}
            style={{
              flex: 1,
              padding: "12px",
              borderRadius: 999,
              background: "rgba(255,255,255,.05)",
              border: "1px solid rgba(255,255,255,.14)",
              color: C.text,
              fontFamily: DISPLAY,
              fontSize: 18,
              letterSpacing: ".04em",
              cursor: "pointer",
            }}
          >
            {extra ? "DONE" : "CANCEL"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── how to play ──────────────────────────────────────────────────────────
function Rules({ onClose }: { onClose: () => void }) {
  const line = (a: string, b: string) => (
    <div key={a} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "6px 0", borderBottom: `1px solid ${C.lineDim}` }}>
      <span style={{ fontFamily: DISPLAY, fontSize: 18, letterSpacing: ".02em", color: "#fff" }}>{a}</span>
      <span style={{ fontSize: 13.5, color: C.dim, textAlign: "right" }}>{b}</span>
    </div>
  );
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 30, background: "rgba(0,0,0,.7)", display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 520,
          maxHeight: "100%",
          overflowY: "auto",
          background: C.card,
          border: `1px solid ${C.line}`,
          borderRadius: 16,
          padding: 16,
          boxSizing: "border-box",
        }}
      >
        <div style={{ fontFamily: DISPLAY, fontSize: 34, color: C.gold, letterSpacing: ".02em", lineHeight: 1 }}>HOW TO PLAY</div>
        <ol style={{ margin: "10px 0 12px", paddingLeft: 20, fontSize: 14.5, lineHeight: 1.5, color: C.text }}>
          <li>Roll all 5 dice. You get up to 3 rolls a turn.</li>
          <li>After each roll, keep any dice you like and roll the rest.</li>
          <li>Then pick ONE empty box and score your dice in it.</li>
          <li>Nothing fits? Put a 0 in any box — you have to fill one every turn.</li>
          <li>13 turns fill the card. Highest grand total wins.</li>
        </ol>
        <div style={{ fontSize: 13.5, color: C.text, lineHeight: 1.5, marginBottom: 10, padding: "8px 10px", borderRadius: 10, background: "rgba(244,197,66,.08)", border: "1px solid rgba(244,197,66,.3)" }}>
          🎲 <b>No dice?</b> Tap ROLL. Tap any die to hold it, roll the rest — three rolls a turn. Your empty boxes light up gold
          with what they’d score: tap one and it goes in, then it’s the next player’s go.
        </div>
        <div style={{ fontFamily: DISPLAY, fontSize: 20, color: C.green, letterSpacing: ".04em", marginTop: 6 }}>UPPER</div>
        {line("Aces → Sixes", "Add up only the dice showing that number")}
        {line("Bonus", "Upper boxes add up to 63 or more: +35")}
        <div style={{ fontFamily: DISPLAY, fontSize: 20, color: C.green, letterSpacing: ".04em", marginTop: 12 }}>LOWER</div>
        {line("3 of a kind", "Add up all 5 dice")}
        {line("4 of a kind", "Add up all 5 dice")}
        {line("Full house", "3 of one + 2 of another: 25")}
        {line("Small straight", "A run of 4: 30")}
        {line("Large straight", "A run of 5: 40")}
        {line("Poker Dice", "All 5 the same: 50")}
        {line("Chance", "Anything — add up all 5")}
        {line("Poker Dice bonus", "Each extra Poker Dice after a 50: +100 — and it can count as a full house or straight")}
        <div style={{ fontSize: 13, color: C.dim, marginTop: 12, lineHeight: 1.45 }}>
          Your card lives on this phone only — nobody else can see it or wipe it. Tap any box to fix a mistake.
        </div>
        <button
          onClick={onClose}
          style={{
            width: "100%",
            marginTop: 14,
            padding: "13px",
            borderRadius: 999,
            border: "none",
            background: C.gold,
            color: "#14110A",
            fontFamily: DISPLAY,
            fontSize: 21,
            letterSpacing: ".04em",
            cursor: "pointer",
          }}
        >
          GOT IT
        </button>
      </div>
    </div>
  );
}

// ── pieces ───────────────────────────────────────────────────────────────
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 72], [72, 28]],
  3: [[26, 74], [50, 50], [74, 26]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[26, 26], [74, 26], [50, 50], [26, 74], [74, 74]],
  6: [[29, 24], [71, 24], [29, 50], [71, 50], [29, 76], [71, 76]],
};
function Die({ n, size = 18, fill = false }: { n: number; size?: number; fill?: boolean }) {
  return (
    <svg
      width={fill ? "100%" : size}
      height={fill ? "100%" : size}
      viewBox="0 0 100 100"
      style={{ flexShrink: 0, display: "block" }}
      aria-hidden
    >
      <rect x="4" y="4" width="92" height="92" rx="20" fill="#fff" />
      {(PIPS[n] || []).map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r="10" fill="#07130E" />
      ))}
    </svg>
  );
}

// ── the dice tray ────────────────────────────────────────────────────────
function DiceTray({
  who,
  dice,
  spin,
  onRoll,
  onHold,
}: {
  who: string;
  dice: Dice | null;
  spin: number[] | null;
  onRoll: () => void;
  onHold: (i: number) => void;
}) {
  const rolls = dice?.rolls ?? 0;
  const left = MAX_ROLLS - rolls;
  const shown = spin || dice?.v || null;
  const allHeld = !!dice && dice.held.every(Boolean);
  const canRoll = !spin && left > 0 && !allHeld;
  const label = !dice
    ? `🎲 ROLL${who ? ` · ${possessive(who).toUpperCase()} GO` : ""}`
    : left > 0
      ? `ROLL AGAIN · ${left} LEFT`
      : "PICK A BOX";
  return (
    <div style={{ padding: "8px 10px", borderRadius: 12, background: C.card, border: `1px solid ${C.line}`, marginBottom: 8 }}>
      {shown && (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 6, marginBottom: 6 }}>
            {shown.map((n, i) => {
              const held = !!dice?.held[i];
              return (
                <button
                  key={i}
                  onClick={() => onHold(i)}
                  aria-label={`Die ${i + 1}: ${n}${held ? ", held" : ""}`}
                  style={{
                    flex: 1,
                    maxWidth: 66,
                    aspectRatio: "1",
                    padding: 0,
                    borderRadius: 12,
                    cursor: dice && left > 0 ? "pointer" : "default",
                    background: "transparent",
                    border: `3px solid ${held ? C.gold : "transparent"}`,
                    position: "relative",
                    transform: spin && !held ? `rotate(${(n * 37) % 24 - 12}deg)` : "none",
                    transition: "transform .05s",
                  }}
                >
                  <Die n={n} size={999} fill />
                  {held && (
                    <span
                      style={{
                        position: "absolute",
                        left: "50%",
                        bottom: -9,
                        transform: "translateX(-50%)",
                        background: C.gold,
                        color: "#14110A",
                        fontFamily: DISPLAY,
                        fontSize: 12,
                        letterSpacing: ".06em",
                        padding: "1px 6px",
                        borderRadius: 999,
                      }}
                    >
                      HELD
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div style={{ fontSize: 12, color: C.dim, textAlign: "center", margin: "8px 0 6px" }}>
            {spin
              ? "Rolling…"
              : left > 0
                ? `Total ${shown.reduce((t, x) => t + x, 0)} · tap dice to hold them, then roll the rest`
                : `Total ${shown.reduce((t, x) => t + x, 0)} · tap a gold box to score it`}
          </div>
        </>
      )}
      <button
        onClick={onRoll}
        disabled={!canRoll}
        style={{
          width: "100%",
          padding: "11px",
          borderRadius: 999,
          border: "none",
          cursor: canRoll ? "pointer" : "default",
          background: canRoll ? C.gold : "rgba(244,197,66,.14)",
          color: canRoll ? "#14110A" : C.gold,
          fontFamily: DISPLAY,
          fontSize: 22,
          letterSpacing: ".05em",
        }}
      >
        {allHeld && left > 0 ? "ALL HELD · PICK A BOX" : label}
      </button>
      {!dice && (
        <div style={{ fontSize: 11.5, color: C.dim, textAlign: "center", marginTop: 5 }}>
          Playing with real dice? Just tap a box and type the score.
        </div>
      )}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: C.ink,
        color: C.text,
        fontFamily: BODY,
        display: "flex",
        flexDirection: "column",
        padding: "max(8px, env(safe-area-inset-top)) 10px max(8px, env(safe-area-inset-bottom))",
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      <div style={{ width: "100%", maxWidth: 560, margin: "0 auto", flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
        {children}
      </div>
    </div>
  );
}

function Head({ onRules }: { onRules: () => void }) {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <Die n={5} size={24} />
        <div style={{ lineHeight: 1 }}>
          <div style={{ fontFamily: DISPLAY, fontSize: 26, color: C.gold, letterSpacing: ".03em" }}>POKER DICE</div>
          <div style={{ fontFamily: DISPLAY, fontSize: 13, color: C.dim, letterSpacing: ".08em" }}>NO DICE · LONDON FIELDS</div>
        </div>
      </div>
      <button
        onClick={onRules}
        style={{
          padding: "8px 12px",
          borderRadius: 999,
          background: "rgba(255,255,255,.05)",
          border: `1px solid ${C.line}`,
          color: C.text,
          fontFamily: DISPLAY,
          fontSize: 16,
          letterSpacing: ".05em",
          cursor: "pointer",
          whiteSpace: "nowrap",
        }}
      >
        HOW TO PLAY
      </button>
    </div>
  );
}
