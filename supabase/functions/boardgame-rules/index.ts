// =============================================================
// boardgame-rules — answer a board-game rules question with Claude
// =============================================================
// POST /functions/v1/boardgame-rules  Body: { game: string, question: string }
//
// Powers the "Don't know the rules?" helper on the public /boardgames page.
// Customer picks one of our games, asks a rules/setup/scoring question (typed
// or dictated), and Claude answers from its own knowledge (founder 14 Dec 2026:
// cheap, no live web search). Public endpoint — deploy with --no-verify-jwt,
// like the menu feeds.
//
// Cost guardrails on a public, paid-LLM endpoint: Haiku, a small max_tokens, a
// capped question length, and a best-effort per-IP rate limit.
// =============================================================

import { jsonResponse, handlePreflight } from "../_shared/cors.ts";
import { rulesFor } from "./rules.ts";

const ANTHROPIC_API_KEY = Deno.env.get("ANTHROPIC_API_KEY") ?? "";
const MODEL = "claude-haiku-5-5";

const MAX_GAME = 120;
const MAX_QUESTION = 500;
const MAX_TOKENS = 550;

// Best-effort per-IP throttle. Edge instances are reused for a while, so this
// stops one client hammering a single instance; together with the short input
// caps + Haiku it keeps the endpoint cheap. (A DB-backed cap across every
// instance is a later upgrade if traffic ever warrants it.)
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, number[]>();
function throttled(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
    }
  }
  return false;
}

Deno.serve(async (req) => {
  const pre = handlePreflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return jsonResponse({ error: "POST only" }, { status: 405 });
  if (!ANTHROPIC_API_KEY) return jsonResponse({ error: "The rules helper isn't set up yet." }, { status: 500 });

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (throttled(ip)) {
    return jsonResponse(
      { error: "One sec — lots of questions at once. Give it a minute and try again." },
      { status: 429 },
    );
  }

  let b: { game?: string; gameId?: string; question?: string };
  try {
    b = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, { status: 400 });
  }
  const game = (b.game ?? "").trim().slice(0, MAX_GAME);
  const gameId = (b.gameId ?? "").trim().slice(0, MAX_GAME);
  const question = (b.question ?? "").trim().slice(0, MAX_QUESTION);
  if (!game) return jsonResponse({ error: "Pick a game first." }, { status: 400 });
  if (!question) return jsonResponse({ error: "Ask a question about the rules." }, { status: 400 });

  // The "games brain": a curated, grounded rules sheet for this game. When we
  // have one, the AI must answer FROM it rather than its own memory — that is
  // what keeps the answers accurate.
  const sheet = rulesFor(gameId);

  const base =
    `You are a friendly board-game rules helper at No Dice, a bar + games venue in ` +
    `London Fields, Hackney. A customer is playing "${game}" and has a rules question. ` +
    `Answer ONLY about how to play ${game} — its rules, setup, turn order, scoring, winning ` +
    `and common edge cases. Be clear and concise: a short paragraph or a few bullet points, ` +
    `British English, warm but to the point. If the question is not about playing ${game} ` +
    `(or not about a board game at all), politely say you can only help with the game's ` +
    `rules and invite a rules question instead. Never discuss anything unrelated to ` +
    `board-game rules.`;

  const system = sheet
    ? `${base}\n\n` +
      `Use the REFERENCE RULES below as your source of truth and answer FROM them. ` +
      `They describe the standard base game. If the reference does not cover the exact ` +
      `detail asked, say so plainly, give the usual board-game convention rather than ` +
      `inventing a precise rule, and suggest checking the rulebook in the box. Do not ` +
      `contradict the reference. Do not mention "the reference" or "the sheet" to the ` +
      `customer — just answer naturally.\n\n` +
      `=== REFERENCE RULES: ${game} ===\n${sheet}\n=== END REFERENCE RULES ===`
    : `${base} If the game has several editions or variants, answer for the standard base ` +
      `game and note that briefly. If you are not certain of a specific rule for this exact ` +
      `game, say so plainly and give the usual convention rather than inventing a precise ` +
      `rule — and suggest checking the rulebook in the box.`;

  let answer = "";
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: "user", content: question }],
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      return jsonResponse(
        { error: `Rules helper is busy (${data?.error?.message || r.status}). Try again in a moment.` },
        { status: 502 },
      );
    }
    // Claude 5 may return a thinking block first — take every text block.
    answer = (Array.isArray(data?.content) ? data.content : [])
      .filter((c: { type?: string }) => c?.type === "text")
      .map((c: { text?: string }) => c.text ?? "")
      .join("")
      .trim();
  } catch (err) {
    return jsonResponse(
      { error: `Rules helper request failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 502 },
    );
  }
  if (!answer) return jsonResponse({ error: "No answer produced — try rephrasing the question." }, { status: 502 });

  return jsonResponse({ answer });
});
