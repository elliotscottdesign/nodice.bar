"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// =============================================================
// /score — the darts scoreboard the QR on the wall points at
// =============================================================
// Founder brief, 3 Dec 2026: a QR by the dartboard, customers scan it and
// score their own game on their phone. "Saves pen, saves paper, saves score.
// You simply just type in your score and it gives you what you've got
// without having to do any math."
//
// It lives HERE, on the customer site, and deliberately outside the (public)
// layout group — so there is no header, no footer, no admin bar, nothing to
// click through to, and nothing of the business behind it. The only server it
// talks to is the `darts` edge function, which reads and writes one game's
// scores and nothing else: no key, no account, no other table.
//
// Everyone on the same address sees the same board, because every change is
// written whole and everyone else polls it every couple of seconds. ?g=<code>
// opens a second board (a second oche, a private game) on the same page.
//
// The whole thing is ONE phone screen: scores and keypad together, no
// scrolling mid-game.
// =============================================================

const SB =
  process.env.NEXT_PUBLIC_SUPABASE_URL || "https://rntcujcpsozvuxvmlejv.supabase.co";
const FN = `${SB}/functions/v1/darts`;

const MAX_PLAYERS = 6;

const C = {
  ink: "#0B0713",
  card: "#150D24",
  card2: "#1C1230",
  line: "rgba(168,85,247,.30)",
  lineDim: "rgba(168,85,247,.15)",
  purple: "#A855F7",
  purpleSoft: "#C4B5FD",
  text: "#F2EDF8",
  dim: "#9A8FB0",
  green: "#34D399",
  amber: "#F0B25E",
  red: "#F87171",
};

const DISPLAY = "'Bebas Neue', Impact, sans-serif";
const BODY = "Inter, system-ui, sans-serif";

type Mode = "201" | "301" | "501";

type Player = {
  id: string;
  name: string;
  score: number;
};

type Turn = {
  pid: string;
  name: string;
  pts: number;
  from: number;
  to: number;
  bust: boolean;
};

type State = {
  v: number;
  mode: Mode;
  started: boolean;
  doubleOut: boolean;
  players: Player[];
  turn: number;
  turns: Turn[];
  winner: string | null;
  at: number;
};

const uid = () => Math.random().toString(36).slice(2, 9);

// The board this device plays on, remembered so a refresh returns to the same
// numbers. One board per device is the whole protection: a code nobody can
// guess is a game nobody across the room can wipe.
const BOARD_KEY = "nd_darts_board_v1";
const newBoardCode = () => {
  // No vowels, so no code ever reads as a word, and no 0/1/o/l to misread.
  const abc = "bcdfghjkmnpqrstvwxyz23456789";
  const pick = (n: number) => {
    const out = new Array(n);
    const rnd =
      typeof crypto !== "undefined" && crypto.getRandomValues
        ? Array.from(crypto.getRandomValues(new Uint32Array(n)))
        : Array.from({ length: n }, () => Math.floor(Math.random() * 2 ** 32));
    for (let i = 0; i < n; i++) out[i] = abc[rnd[i] % abc.length];
    return out.join("");
  };
  return pick(7);
};

// Killer was dropped on 3 Dec 2026. A board somebody left on it comes back as
// a fresh 301 rather than falling into maths that expects a target.
const adopt = (s: State): State =>
  (s as unknown as { mode: string }).mode === "killer"
    ? { ...s, mode: "301", started: false, winner: null, turns: [], players: (s.players || []).map((p) => ({ ...p, score: 301 })) }
    : s;

// "TAP IN BOBBY'S SCORE" — a name already ending in s just takes the
// apostrophe, so Chris reads CHRIS' and never CHRIS'S.
const possessive = (name: string) => {
  const n = String(name || "").trim();
  if (!n) return "their";
  return /s$/i.test(n) ? `${n}'` : `${n}'s`;
};
const startScore = (mode: Mode) => (mode === "201" ? 201 : mode === "501" ? 501 : 301);

const freshState = (mode: Mode = "301"): State => ({
  v: 1,
  mode,
  started: false,
  doubleOut: false,
  players: [],
  turn: 0,
  turns: [],
  winner: null,
  at: Date.now(),
});

// The out-shot — the one bit of arithmetic players actually do in their heads.
const checkout = (n: number, doubleOut: boolean) => {
  if (n <= 0 || n > 170) return "";
  if (doubleOut) {
    if (n <= 40 && n % 2 === 0) return `D${n / 2}`;
    if (n === 50) return "BULL";
    return "";
  }
  if (n <= 20) return `${n}`;
  if (n === 25) return "OUTER";
  if (n === 50) return "BULL";
  if (n <= 60 && n % 3 === 0) return `T${n / 3}`;
  if (n <= 40 && n % 2 === 0) return `D${n / 2}`;
  return "";
};

export default function ScorePage() {
  const [code, setCode] = useState("house");
  const [st, setSt] = useState<State | null>(null);
  const [entry, setEntry] = useState("");
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false); // "clear?" — second tap wipes it
  const pushing = useRef(false);
  const localAt = useRef(0);

  // The keypad is laid out like a numpad, so a laptop's numpad should drive
  // it. Only the scoring screen fills this in; elsewhere the keys do nothing.
  const keyRef = useRef<((e: KeyboardEvent) => void) | null>(null);
  keyRef.current = null;

  // Which board this is, worked out AFTER mount (a static export pre-renders
  // this page, so reading the URL during render would hydrate wrong). Nothing
  // is fetched until it is known — otherwise a board would open showing
  // somebody else's scores for a second.
  //
  // EVERY DEVICE GETS ITS OWN BOARD (founder, 3 Dec 2026). The QR on the wall
  // is one address, so a shared board would let anyone across the room open
  // it and wipe a game in play. So a phone arriving with no code in the
  // address mints its own, keeps it, and the address becomes that board —
  // which also means a refresh, or a locked screen, comes back to the same
  // numbers rather than losing the leg. A mate who wants to score too joins
  // by taking the link off the phone that started it.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const g = new URLSearchParams(window.location.search).get("g");
    const clean = (raw: string) => raw.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 24);
    if (g && clean(g)) {
      setCode(clean(g));
      setReady(true);
      return;
    }
    let mine = "";
    try {
      mine = clean(window.localStorage.getItem(BOARD_KEY) || "");
    } catch {
      /* private browsing — a one-off board for this visit is fine */
    }
    if (!/^[a-z0-9]{7}$/.test(mine)) {
      mine = newBoardCode();
      try {
        window.localStorage.setItem(BOARD_KEY, mine);
      } catch {
        /* fine */
      }
    }
    setCode(mine);
    try {
      window.history.replaceState(null, "", `/score/?g=${mine}`);
    } catch {
      /* fine */
    }
    setReady(true);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || e.metaKey || e.ctrlKey || e.altKey) return;
      keyRef.current?.(e);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Keep the screen awake — a board that sleeps mid-leg is worse than paper.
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

  const pull = useCallback(async () => {
    try {
      const r = await fetch(FN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "get", code }),
      });
      const j = await r.json();
      if (!j?.ok) return;
      // Only adopt the room's copy if it is NEWER than what this device did
      // last — otherwise a slow poll would undo the score just entered here.
      if (j.state && (j.state.at || 0) > localAt.current) {
        localAt.current = j.state.at || 0;
        setSt(adopt(j.state as State));
      } else if (!j.state) {
        setSt((cur) => cur ?? freshState());
      }
    } catch {
      /* the next poll will do */
    }
  }, [code]);

  useEffect(() => {
    if (!ready) return undefined;
    pull();
    const t = setInterval(() => {
      if (!document.hidden && !pushing.current) pull();
    }, 2500);
    const onVis = () => {
      if (!document.hidden) pull();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [pull, ready]);

  // Every change goes out whole. Last write wins, which is what one scorer at
  // an oche actually does; a mis-tap is fixed with Undo, not a merge.
  const commit = async (next: State) => {
    const stamped = { ...next, at: Date.now() };
    localAt.current = stamped.at;
    setSt(stamped);
    pushing.current = true;
    try {
      const r = await fetch(FN, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "put", code, state: stamped }),
      });
      const j = await r.json();
      setErr(j?.ok ? "" : j?.error || "That did not save — try again.");
    } catch {
      setErr("No signal — that score is on this screen only until it saves.");
    } finally {
      pushing.current = false;
    }
  };

  // Clear takes two taps, never one: a stray thumb must not wipe a live leg.
  const clearAll = () => {
    if (!armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 3000);
      return;
    }
    setArmed(false);
    setEntry("");
    commit(freshState(st?.mode ?? "301"));
  };

  if (!st) {
    return (
      <Shell>
        <div style={{ margin: "auto", color: C.dim, fontSize: 14 }}>Opening the board…</div>
      </Shell>
    );
  }

  // ══ SETUP ═══════════════════════════════════════════════════════════════
  if (!st.started) {
    // Setting up stays on THIS device until Start — a write per keystroke
    // would be a round trip per letter, and a poll landing mid-name would
    // wipe what is being typed. Stamping it keeps the poll off it meanwhile.
    const touch = (next: State) => {
      const s2 = { ...next, at: Date.now() };
      localAt.current = s2.at;
      setSt(s2);
    };
    const setMode = (mode: Mode) =>
      touch({
        ...st,
        mode,
        players: st.players.map((p) => ({ ...p, score: startScore(mode) })),
      });
    const addPlayer = () => {
      if (st.players.length >= MAX_PLAYERS) return;
      touch({
        ...st,
        players: [
          ...st.players,
          { id: uid(), name: "", score: startScore(st.mode) },
        ],
      });
    };
    const ready = st.players.length >= 1 && st.players.every((p) => p.name.trim());

    return (
      <Shell>
        <Head />
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", paddingBottom: 8 }}>
          <div
            style={{
              fontFamily: DISPLAY,
              fontSize: "clamp(26px, 8vw, 40px)",
              color: "#fff",
              textTransform: "uppercase",
              letterSpacing: ".03em",
              lineHeight: 1.1,
              margin: "2px 0 10px",
            }}
          >
            New game
          </div>

          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            {(["201", "301", "501"] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                style={{
                  flex: 1,
                  padding: "13px 6px",
                  borderRadius: 12,
                  cursor: "pointer",
                  fontFamily: DISPLAY,
                  fontSize: 22,
                  letterSpacing: ".06em",
                  textTransform: "uppercase",
                  background: st.mode === m ? "rgba(168,85,247,.25)" : "rgba(255,255,255,.04)",
                  color: st.mode === m ? "#fff" : C.dim,
                  border: `1px solid ${st.mode === m ? C.purple : "rgba(255,255,255,.12)"}`,
                }}
              >
                {m}
              </button>
            ))}
          </div>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              marginBottom: 12,
              fontFamily: DISPLAY,
              fontSize: 17,
              letterSpacing: ".03em",
              textTransform: "uppercase",
              color: C.text,
            }}
          >
            <input
              type="checkbox"
              checked={!!st.doubleOut}
              onChange={(e) => touch({ ...st, doubleOut: e.target.checked })}
              style={{ width: 20, height: 20 }}
            />
            Finish on a double{" "}
            <span style={{ color: C.dim, fontSize: 15 }}>(leaving 1 is a bust)</span>
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            {st.players.map((p, i) => (
              <div key={p.id} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ fontFamily: DISPLAY, fontSize: 20, color: C.purpleSoft, width: 18 }}>
                  {i + 1}
                </span>
                <input
                  value={p.name}
                  onChange={(e) =>
                    touch({
                      ...st,
                      players: st.players.map((q) =>
                        q.id === p.id ? { ...q, name: e.target.value } : q,
                      ),
                    })
                  }
                  placeholder="Name"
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
                <button
                  onClick={() => touch({ ...st, players: st.players.filter((q) => q.id !== p.id) })}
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
              </div>
            ))}
          </div>

          {st.players.length < MAX_PLAYERS && (
            <button
              onClick={addPlayer}
              style={{
                width: "100%",
                padding: "14px",
                borderRadius: 12,
                background: "rgba(255,255,255,.05)",
                border: `1px dashed ${C.line}`,
                color: C.text,
                fontSize: 15,
                fontWeight: 700,
                cursor: "pointer",
                marginBottom: 12,
                fontFamily: BODY,
              }}
            >
              + Add a player{st.players.length ? ` (${st.players.length}/${MAX_PLAYERS})` : ""}
            </button>
          )}

          <button
            onClick={() =>
              commit({
                ...st,
                started: true,
                turn: 0,
                turns: [],
                winner: null,
                players: st.players.map((p) => ({
                  ...p,
                  name: p.name.trim(),
                  score: startScore(st.mode),
                })),
              })
            }
            disabled={!ready}
            style={{
              width: "100%",
              padding: "17px",
              borderRadius: 12,
              cursor: ready ? "pointer" : "default",
              fontFamily: DISPLAY,
              fontSize: 26,
              letterSpacing: ".06em",
              textTransform: "uppercase",
              background: ready ? C.green : "rgba(255,255,255,.06)",
              color: ready ? "#07231a" : "rgba(255,255,255,.35)",
              border: `1px solid ${ready ? C.green : "rgba(255,255,255,.12)"}`,
            }}
          >
            Start {st.mode}
          </button>

          {err && <div style={{ marginTop: 10, color: C.amber, fontSize: 13.5 }}>{err}</div>}
        </div>
        <Foot code={code} />
      </Shell>
    );
  }

  // ══ THE GAME ═══════════════════════════════════════════════════════════
  const players = st.players;
  const cur = players[st.turn % players.length];
  const won = st.winner ? players.find((p) => p.id === st.winner) : null;

  const type = (d: string) =>
    setEntry((e) => (e + d).replace(/^0+(?=\d)/, "").slice(0, 3));

  const enter = (raw: string | number) => {
    const pts = Number(raw);
    if (!Number.isFinite(pts) || pts < 0 || pts > 180) {
      setErr("A visit is 0 to 180.");
      return;
    }
    setEntry("");
    if (won) return;
    const from = cur.score;
    const to = from - pts;
    const bust = to < 0 || (st.doubleOut && to === 1);
    const landed = bust ? from : to;
    commit({
      ...st,
      players: players.map((p) => (p.id === cur.id ? { ...p, score: landed } : p)),
      turns: [...st.turns, { pid: cur.id, name: cur.name, pts, from, to: landed, bust }],
      turn: (st.turn + 1) % players.length,
      winner: landed === 0 ? cur.id : null,
    });
  };

  const undo = () => {
    const last = st.turns[st.turns.length - 1];
    if (!last) return;
    commit({
      ...st,
      players: players.map((p) => (p.id === last.pid ? { ...p, score: last.from } : p)),
      turns: st.turns.slice(0, -1),
      turn: players.findIndex((p) => p.id === last.pid),
      winner: null,
    });
  };

  keyRef.current = (e: KeyboardEvent) => {
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      type(e.key);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      setEntry((x) => x.slice(0, -1));
    } else if (e.key === "Escape") {
      e.preventDefault();
      setEntry("");
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (entry) enter(entry);
    }
  };

  const out = checkout(cur?.score ?? 0, st.doubleOut);
  const last = st.turns[st.turns.length - 1];
  const cols = players.length > 4 ? 3 : players.length > 1 ? 2 : 1;

  return (
    <Shell>
      <Head
        title={st.mode}
        sub={st.doubleOut ? "finish on a double" : "straight finish"}
        armed={armed}
        onClear={clearAll}
      />

      {/* Everyone's score. Kept compact on purpose — the keypad has to fit
          underneath on the same screen, so nobody scrolls mid-game. */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${cols}, 1fr)`,
          gap: 6,
          marginBottom: 7,
        }}
      >
        {players.map((p) => {
          const on = p.id === cur.id && !won;
          const co = checkout(p.score, st.doubleOut);
          return (
            <div
              key={p.id}
              style={{
                background: on ? "rgba(168,85,247,.16)" : C.card,
                border: `1px solid ${p.id === st.winner ? C.green : on ? C.purple : C.lineDim}`,
                borderRadius: 12,
                padding: "6px 6px 5px",
                textAlign: "center",
                minWidth: 0,
              }}
            >
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 700,
                  letterSpacing: ".08em",
                  textTransform: "uppercase",
                  color: on ? "#fff" : C.dim,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {p.name}
              </div>
              <div
                style={{
                  fontFamily: DISPLAY,
                  fontSize: cols === 3 ? "clamp(26px, 8vw, 40px)" : "clamp(32px, 11vw, 52px)",
                  color: p.id === st.winner ? C.green : "#fff",
                  lineHeight: 1,
                  letterSpacing: ".02em",
                }}
              >
                {p.score}
              </div>
              <div
                style={{
                  fontSize: 9.5,
                  height: 12,
                  color: C.green,
                  letterSpacing: ".08em",
                  textTransform: "uppercase",
                  fontWeight: 700,
                }}
              >
                {co}
              </div>
            </div>
          );
        })}
      </div>

      {won ? (
        <div
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
            background: "rgba(52,211,153,.12)",
            border: `1px solid ${C.green}`,
            borderRadius: 16,
            padding: 16,
          }}
        >
          <div
            style={{
              fontFamily: DISPLAY,
              fontSize: "clamp(34px, 12vw, 64px)",
              color: C.green,
              textTransform: "uppercase",
              lineHeight: 1,
              textAlign: "center",
            }}
          >
            {won.name} wins 🎯
          </div>
          <button
            onClick={() =>
              commit({
                ...st,
                turn: 0,
                turns: [],
                winner: null,
                players: players.map((p) => ({ ...p, score: startScore(st.mode) })),
              })
            }
            style={{
              padding: "15px 26px",
              borderRadius: 12,
              background: C.green,
              color: "#07231a",
              border: "none",
              fontFamily: DISPLAY,
              fontSize: 24,
              letterSpacing: ".05em",
              textTransform: "uppercase",
              cursor: "pointer",
            }}
          >
            Next leg
          </button>
        </div>
      ) : (
        <>
          {/* Who is on, what they typed, and what the last visit did — one
              line, because the keypad needs the rest of the screen. */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              marginBottom: 6,
              minHeight: 30,
            }}
          >
            <div style={{ minWidth: 0, fontSize: 12.5, color: C.dim }}>
              <div
                style={{
                  fontFamily: DISPLAY,
                  fontSize: 22,
                  color: "#fff",
                  textTransform: "uppercase",
                  letterSpacing: ".03em",
                  lineHeight: 1.1,
                }}
              >
                Tap in {possessive(cur.name)} score
              </div>
              {out ? (
                <span style={{ color: C.green, fontWeight: 700, letterSpacing: ".08em" }}>
                  {out} TO WIN
                </span>
              ) : null}
              {last && (
                <div
                  style={{
                    fontSize: 11,
                    color: last.bust ? C.red : "rgba(255,255,255,.45)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {last.bust
                    ? `${last.name} BUST (${last.pts})`
                    : `${last.name} scored ${last.pts} → ${last.to}`}
                </div>
              )}
            </div>
            <div
              style={{
                fontFamily: DISPLAY,
                fontSize: 38,
                lineHeight: 1,
                color: entry ? "#fff" : "rgba(255,255,255,.22)",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {entry || "–"}
            </div>
          </div>

          {/* The visits you tap most, off the pad so the pad stays a calculator. */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, marginBottom: 6 }}>
            <button onClick={() => enter(0)} style={{ ...padBtn, padding: "10px 0", fontSize: 13.5, letterSpacing: ".04em" }}>
              MISS
            </button>
            <button onClick={() => enter(26)} style={{ ...padBtn, padding: "10px 0", fontSize: 16 }}>
              26
            </button>
            <button onClick={() => enter(60)} style={{ ...padBtn, padding: "10px 0", fontSize: 16 }}>
              60
            </button>
          </div>

          {/* Classic calculator: 7-8-9 on top, a wide nought, a tall Enter.
              It takes whatever height is left, so the keys are as big as the
              phone allows and the whole game is one screen. */}
          <div
            style={{
              flex: 1,
              minHeight: 150,
              display: "grid",
              gridTemplateColumns: "repeat(4, 1fr)",
              gridTemplateRows: "repeat(4, 1fr)",
              gap: 6,
            }}
          >
            {[7, 8, 9, 4, 5, 6, 1, 2, 3].map((n) => (
              <button key={n} onClick={() => type(String(n))} style={padBtn}>
                {n}
              </button>
            ))}
            <button
              onClick={() => setEntry((e) => e.slice(0, -1))}
              aria-label="Delete a digit"
              style={{ ...padBtn, gridColumn: 4, gridRow: 1, color: C.amber }}
            >
              ⌫
            </button>
            <button
              onClick={undo}
              disabled={!st.turns.length}
              style={{
                ...padBtn,
                gridColumn: 4,
                gridRow: 2,
                fontSize: 13.5,
                color: st.turns.length ? C.amber : "rgba(255,255,255,.25)",
              }}
            >
              UNDO
            </button>
            <button
              onClick={() => enter(entry || 0)}
              disabled={!entry}
              style={{
                ...padBtn,
                gridColumn: 4,
                gridRow: "3 / span 2",
                cursor: entry ? "pointer" : "default",
                background: entry ? C.green : "rgba(255,255,255,.06)",
                color: entry ? "#07231a" : "rgba(255,255,255,.35)",
                border: `1px solid ${entry ? C.green : "rgba(255,255,255,.12)"}`,
                fontSize: 16,
              }}
            >
              Enter
            </button>
            <button onClick={() => type("0")} style={{ ...padBtn, gridColumn: "1 / span 3", gridRow: 4 }}>
              0
            </button>
          </div>
        </>
      )}

      {err && <div style={{ color: C.amber, fontSize: 12, paddingTop: 5, textAlign: "center" }}>{err}</div>}
      <Foot code={code} />
    </Shell>
  );
}

const padBtn: React.CSSProperties = {
  borderRadius: 11,
  cursor: "pointer",
  fontSize: 21,
  fontWeight: 800,
  fontVariantNumeric: "tabular-nums",
  background: "rgba(255,255,255,.05)",
  color: "#fff",
  border: "1px solid rgba(255,255,255,.12)",
  WebkitTapHighlightColor: "transparent",
  fontFamily: BODY,
  padding: 0,
  minHeight: 40,
};

// One screen, always. The page itself never scrolls: the keypad takes
// whatever height is left over once the scores are in.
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
      <div
        style={{
          width: "100%",
          maxWidth: 560,
          margin: "0 auto",
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Head({
  title,
  sub,
  armed,
  onClear,
}: {
  title?: string;
  sub?: string;
  armed?: boolean;
  onClear?: () => void;
}) {
  return (
    <div style={{ marginBottom: 6 }}>
      {/* Masthead (founder, 3 Dec 2026): the name, then where to get the
          darts — the one thing a stranger scanning the wall needs told. */}
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          flexWrap: "wrap",
          gap: "0 8px",
          lineHeight: 1.05,
        }}
      >
        <span
          style={{
            fontFamily: DISPLAY,
            fontSize: 21,
            color: C.purple,
            textTransform: "uppercase",
            letterSpacing: ".02em",
          }}
        >
          No Dice Darts
        </span>
        <span
          style={{
            fontFamily: DISPLAY,
            fontSize: 15,
            color: C.dim,
            textTransform: "uppercase",
            letterSpacing: ".04em",
          }}
        >
          // Ask at the bar for darts
        </span>
      </div>
      {/* Says out loud what the board does on its own, so the next pair to
          scan the code know why it is empty — and the last pair know where
          their game went (founder, 3 Dec 2026). */}
      <div
        style={{
          fontFamily: DISPLAY,
          fontSize: 13,
          color: C.dim,
          textTransform: "uppercase",
          letterSpacing: ".06em",
          marginTop: 1,
        }}
      >
        Your board · clears a few hours after the last score
      </div>
      <div
        style={{
          height: 1,
          background: `linear-gradient(90deg, ${C.purple}, rgba(168,85,247,0))`,
          margin: "3px 0 5px",
        }}
      />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div style={{ minWidth: 0 }}>
          {title && (
          <div
            style={{
              fontFamily: DISPLAY,
              fontSize: 24,
              color: "#fff",
              textTransform: "uppercase",
              lineHeight: 1.1,
              letterSpacing: ".02em",
            }}
          >
            {title}{" "}
            {sub && (
              <span style={{ fontSize: 11, color: C.dim, letterSpacing: ".1em" }}>{sub}</span>
            )}
          </div>
        )}
      </div>
      {onClear && (
        <button
          onClick={onClear}
          style={{
            flex: "0 0 auto",
            padding: "9px 13px",
            borderRadius: 10,
            background: armed ? "rgba(248,113,113,.18)" : "rgba(255,255,255,.05)",
            border: `1px solid ${armed ? C.red : C.line}`,
            color: armed ? C.red : C.dim,
            fontSize: 12.5,
            fontWeight: 800,
            cursor: "pointer",
            fontFamily: BODY,
          }}
        >
          {armed ? "Clear?" : "↺ New game"}
        </button>
      )}
      </div>
    </div>
  );
}

function Foot({ code }: { code: string }) {
  return (
    <div
      style={{
        paddingTop: 5,
        textAlign: "center",
        fontSize: 10,
        color: "rgba(255,255,255,.35)",
        letterSpacing: ".04em",
      }}
    >
      This board is yours — share{" "}
      <b style={{ color: C.purpleSoft }}>
        nodice.bar/score{code !== "house" ? `?g=${code}` : ""}
      </b>{" "}
      to let a mate score too
    </div>
  );
}
