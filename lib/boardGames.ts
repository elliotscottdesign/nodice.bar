// The board games on the shelves at No Dice (founder 14 Dec 2026), catalogued
// from the founder's photos and split by how hard they are to learn/play —
// Easy to pick up / Medium / Hard & strategy. This is the single source for the
// public /boardgames page: edit a row here to change the list.
//
// `rulesUrl` is a rules *search* (always current, never a dead link — the top
// result is usually the publisher's own rulebook). The on-page AI helper is the
// richer path: it answers a specific rules/setup/scoring question directly.
//
// Founder: correct any mis-reads (some boxes were dark in the photos) — just
// tweak a name/difficulty/blurb here and it ships.

export type Difficulty = "easy" | "medium" | "hard";

export type BoardGame = {
  id: string;
  name: string;
  players: string;
  time: string;
  difficulty: Difficulty;
  blurb: string;
  /** A link that reliably lands on the game's rules. */
  rulesUrl: string;
};

// A rules link that always resolves — a web search scoped to the game's rules.
export function rulesSearchUrl(name: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`${name} board game rules`)}`;
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: "Easy to pick up",
  medium: "Medium",
  hard: "Hard & strategy",
};

export const DIFFICULTY_BLURB: Record<Difficulty, string> = {
  easy: "Grab one and go — rules you'll pick up in a minute.",
  medium: "A bit more to them — worth a quick read of the rules first.",
  hard: "Proper strategy games. Settle in.",
};

function g(
  id: string,
  name: string,
  difficulty: Difficulty,
  players: string,
  time: string,
  blurb: string,
): BoardGame {
  return { id, name, difficulty, players, time, blurb, rulesUrl: rulesSearchUrl(name) };
}

export const BOARD_GAMES: BoardGame[] = [
  // ---------- Easy to pick up ----------
  g("uno", "UNO", "easy", "2–10", "10–30 min", "Match colour or number; first to empty their hand wins."),
  g("dominoes", "Dominoes", "easy", "2–4", "15–30 min", "Match the tiles end to end."),
  g("connect-4", "Connect 4", "easy", "2", "5–10 min", "Line up four of your discs in a row."),
  g("jenga", "Jenga", "easy", "1–8", "10–20 min", "Pull a block, stack it on top, don't topple the tower."),
  g("snakes-ladders", "Snakes & Ladders", "easy", "2–4", "15–30 min", "Climb the ladders, dodge the snakes, race to the top."),
  g("herd-mentality", "Herd Mentality", "easy", "4–20", "20 min", "Think like the crowd — match the most popular answer."),
  g("articulate", "Articulate!", "easy", "4–20", "30–45 min", "Describe as many words as you can against the clock."),
  g("pictionary", "Pictionary", "easy", "3–16", "30–60 min", "Draw it so your team can guess it."),
  g("cards-against-humanity", "Cards Against Humanity", "easy", "4–20", "30–90 min", "Fill the blank with the most outrageous card. (18+)"),
  g("exploding-kittens", "Exploding Kittens", "easy", "2–5", "15 min", "Draw cards, dodge the kitten, don't blow up."),
  g("trivial-pursuit", "Trivial Pursuit", "easy", "2–6", "30–90 min", "Answer across six categories to fill your wheel."),
  g("qi", "QI: The Board Game", "easy", "2–6", "45 min", "Quirky trivia where the obvious answer is a trap."),
  g("shut-the-box", "Shut the Box", "easy", "1–4", "5–15 min", "Roll the dice and flip down numbers to close the box."),
  g("dixit", "Dixit", "easy", "3–6", "30 min", "Give a clue for your dreamlike picture — not too obvious."),
  g("bad-medicine", "Bad Medicine", "easy", "3–7", "30 min", "Invent and pitch a ridiculous new wonder-drug."),
  g("lego-minotaurus", "LEGO Minotaurus", "easy", "2–4", "20–30 min", "Race your heroes through a shifting LEGO maze."),

  // ---------- Medium ----------
  g("catan", "Catan", "medium", "3–4", "60–90 min", "Trade, build and settle the island of Catan."),
  g("ticket-to-ride", "Ticket to Ride", "medium", "2–5", "30–60 min", "Claim railway routes across the map."),
  g("carcassonne", "Carcassonne", "medium", "2–5", "30–45 min", "Lay tiles and place meeples to build the landscape."),
  g("azul", "Azul", "medium", "2–4", "30–45 min", "Draft tiles to lay the prettiest mosaic."),
  g("jaipur", "Jaipur", "medium", "2", "30 min", "A two-player duel of trading goods and camels."),
  g("splendor", "Splendor", "medium", "2–4", "30 min", "Collect gems and build a Renaissance trade empire."),
  g("7-wonders-duel", "7 Wonders Duel", "medium", "2", "30 min", "Two-player race to build the greater civilisation."),
  g("cluedo", "Cluedo", "medium", "2–6", "30–60 min", "Deduce who did it, with what, and where."),
  g("monopoly", "Monopoly", "medium", "2–8", "60–180 min", "Buy, build and bankrupt your friends."),
  g("labyrinth", "Labyrinth", "medium", "2–4", "20–30 min", "Shift the maze walls to reach your treasure."),
  g("coup", "Coup", "medium", "2–6", "15 min", "Bluff, block and knock out your rivals' influence."),
  g("avalon", "The Resistance: Avalon", "medium", "5–10", "30 min", "Hidden-role bluffing — loyal servants versus spies."),
  g("munchkin", "Munchkin", "medium", "3–6", "60–120 min", "Kick down doors, grab loot, stab your mates."),
  g("small-world", "Small World", "medium", "2–5", "40–80 min", "Send fantasy races to conquer a too-small land."),
  g("quacks", "Quacks of Quedlinburg", "medium", "2–4", "45 min", "Push your luck brewing a bubbling potion."),
  g("scrabble", "Scrabble", "medium", "2–4", "45–90 min", "Build words on the board for the highest score."),
  g("men-at-work", "Men at Work", "medium", "2–5", "40 min", "Balance girders without toppling the building site."),
  g("boss-monster", "Boss Monster", "medium", "2–4", "20–40 min", "Build a dungeon to lure and defeat the heroes."),
  g("zombies", "Zombies!!!", "medium", "2–6", "60–90 min", "Fight through a zombie town to the helipad."),
  g("pirates-cove", "Pirate's Cove", "medium", "3–5", "90 min", "Sail, battle and bury treasure as rival pirates."),
  g("london", "The London Board Game", "medium", "2–4", "45–60 min", "Rebuild London borough by borough through the centuries."),

  // ---------- Hard & strategy ----------
  g("chess", "Chess", "hard", "2", "30–90 min", "The classic battle of two kingdoms."),
  g("draughts", "Draughts", "hard", "2", "20–40 min", "Jump, capture and crown your pieces king."),
  g("backgammon", "Backgammon", "hard", "2", "20–40 min", "Race your checkers home on the roll of the dice."),
  g("pandemic", "Pandemic", "hard", "2–4", "45 min", "Co-operate to cure four diseases before they spread."),
  g("power-grid", "Power Grid", "hard", "2–6", "120 min", "Build networks and power the most cities."),
  g("ludwig", "Castles of Mad King Ludwig", "hard", "1–4", "90 min", "Build an eccentric castle, room by strange room."),
  g("lotr", "Lord of the Rings", "hard", "2–5", "60–120 min", "A co-operative trek to destroy the One Ring."),
  g("merchants-marauders", "Merchants & Marauders", "hard", "2–4", "150–180 min", "Trade or plunder your way across the Caribbean."),
  g("sapiens", "Sapiens", "hard", "2–4", "60 min", "Lead your tribe to thrive through prehistory."),
  g("rallyman-gt", "Rallyman GT", "hard", "1–6", "45–60 min", "Push your dice luck racing round the circuit."),
  g("junta", "Junta: Viva el Presidente!", "hard", "3–6", "60 min", "Rule a banana republic and grab the budget."),
];

export const DIFFICULTY_ORDER: Difficulty[] = ["easy", "medium", "hard"];

export function gamesByDifficulty(d: Difficulty): BoardGame[] {
  return BOARD_GAMES.filter((x) => x.difficulty === d);
}
