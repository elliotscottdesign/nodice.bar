// The board games on the shelves at No Dice (founder 14 Dec 2026), catalogued
// from the founder's photos. Split by how hard they are to learn/play — Easy to
// pick up / Medium / Hard & strategy — and tagged with a genre. This is the
// single source for the public /boardgames page (the scatter map + rules
// helper): edit a row here to change the list.
//
// `rulesUrl` is a rules *search* (always current, never a dead link — the top
// result is usually the publisher's own rulebook). The on-page AI helper is the
// richer path: it answers a specific rules/setup/scoring question directly.
//
// `components` is the box checklist — so a customer can check nothing's missing
// before they start, and staff can check a returned box. Counts are for a
// standard edition and can vary by version/printing; correct any here.
//
// Founder: correct any mis-reads (some boxes were dark in the photos) — just
// tweak a name/difficulty/genre/blurb/components here and it ships.

export type Difficulty = "easy" | "medium" | "hard";
export type Genre =
  | "party"
  | "trivia"
  | "card"
  | "strategy"
  | "abstract"
  | "coop"
  | "bluffing"
  | "dexterity"
  | "family";

export type BoardGame = {
  id: string;
  name: string;
  players: string;
  time: string;
  difficulty: Difficulty;
  genre: Genre;
  blurb: string;
  /** A link that reliably lands on the game's rules. */
  rulesUrl: string;
  /** Box checklist — what should be in the box. */
  components: string[];
};

// Resolve a game's stable id from its display name (used when the rules helper
// sends its question — the knowledge base is keyed by id, not name).
export function idForName(name: string): string {
  const n = name.trim().toLowerCase();
  const hit = BOARD_GAMES.find((g) => g.name.toLowerCase() === n);
  return hit ? hit.id : "";
}

// A rules link that always resolves — a web search scoped to the game's rules.
export function rulesSearchUrl(name: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(`${name} board game rules`)}`;
}

// A BoardGameGeek link — a search for the game, so it lands on the right entry
// whatever the exact edition we hold (most of our games are on BGG; the few
// that aren't just show the closest matches). The detail card uses this for the
// "BoardGameGeek ↗" link alongside the fuller description below.
export function bggUrl(name: string): string {
  return `https://boardgamegeek.com/geeksearch.php?action=search&objecttype=boardgame&q=${encodeURIComponent(name)}`;
}

// A fuller description per game (what it is + how it plays), shown on the detail
// card — richer than the one-line blurb. Written to match the game's own
// BoardGameGeek summary; the card links through to the full BGG page. Edit any
// here (keyed by game id) and it ships.
export const GAME_DESCRIPTIONS: Record<string, string> = {
  uno: "The fast, loud classic. Match the top card by colour or number, drop Skips, Reverses and Draw Twos to sabotage the next player, and shout 'UNO!' on your second-to-last card. First to empty their hand wins the round.",
  dominoes: "Lay your tiles end to end, matching the numbers, and be first to play all your dominoes — or block the game so you're left holding the fewest spots. Simple to learn and endlessly re-playable.",
  "connect-4": "A two-player race to line up four of your discs in a row — up, across or diagonally — while blocking your opponent trying to do the same. Quick, tactical and satisfyingly simple.",
  jenga: "Build the tower, then take turns pulling out a block and balancing it on top. Steady hands win; whoever topples it loses. Tense, giggly and over in minutes.",
  "snakes-ladders": "Roll the die and race up the board — ladders shoot you forward, snakes drag you back down. Pure luck and perfect for all ages. First to the top wins.",
  "herd-mentality": "Answer each question the way you think everyone else will. Match the majority and you score; give the odd answer out and you're stuck with the Pink Cow. A loud, easy crowd-pleaser.",
  articulate: "Describe as many words as you can for your team to guess before the timer runs out — without saying the word itself. Race around the board across six categories. Fast, funny and competitive.",
  pictionary: "Draw the word on your card so your team can guess it — no letters, no numbers, no talking. Race the sand timer around the board. Chaos and terrible drawings guaranteed.",
  "cards-against-humanity": "The notorious adults-only party game: fill in the blank on the black card with the most outrageous white card in your hand. The funniest (or filthiest) answer wins the round. Not for the easily offended. (18+)",
  "exploding-kittens": "Card-game Russian roulette with kittens. Draw cards until someone pulls an Exploding Kitten and blows up — unless they can defuse it. Use Skips, Attacks and See-the-Futures to force everyone else to draw. Last player standing wins.",
  "trivial-pursuit": "The definitive trivia game. Move around the board answering questions across six colour-coded categories, collecting a wedge for each. Fill your wheel and reach the centre to win. Great for a mixed-knowledge crowd.",
  qi: "Trivia with a twist, from the TV show: the obvious answer is usually wrong and loses you points, while the quirky, genuinely interesting answer scores. Rewards curiosity over cramming.",
  "shut-the-box": "An old pub favourite. Roll the dice and flip down number tiles that add up to your roll, trying to close the whole box. Lowest remaining total wins the round. Quick, solo-friendly and moreish.",
  dixit: "Give a cryptic clue — a word, phrase or sound — for one of your dreamlike illustrated cards. You score when some, but not all, of the table guess which card is yours. Beautiful, imaginative and gently competitive.",
  "bad-medicine": "Invent and pitch a ridiculous new wonder-drug to cure a bizarre ailment, mixing silly ingredients into the best-sounding remedy. Whoever pitches the most convincing nonsense wins. Fast and very funny.",
  "lego-minotaurus": "A LEGO roll-and-move adventure: build the board, then race your heroes through a shifting maze to the centre, dodging the minotaur and rebuilding walls to block your rivals. Easy family fun.",

  catan: "The modern classic of trade and expansion. Gather brick, wood, wheat, ore and sheep, build roads, settlements and cities, and haggle with rivals to reach ten victory points first — all while the robber lurks. Different every game.",
  "ticket-to-ride": "Collect matching train cards to claim railway routes across the map, racing to connect the cities on your secret destination tickets. Simple rules, sharp competition for the routes you both need.",
  carcassonne: "Build a medieval landscape one tile at a time — roads, cities, fields and monasteries — and place your meeples as knights, farmers and monks to score the features you complete. Easy to learn, deep to master.",
  azul: "Draft beautiful tiles from the factory displays and lay them on your board to build a mosaic, scoring for patterns and completed rows. Take too many and the overflow costs you. Elegant, tactical and gorgeous.",
  jaipur: "A tense two-player duel of market trading: collect and sell goods at the best price, round up camels and grab the bonus tokens before your opponent. Best of three rounds. Quick, clever and ruthless.",
  splendor: "Collect gem tokens to buy development cards that give permanent discounts and attract wealthy nobles. Build the most efficient engine to reach 15 prestige first. Simple to teach, deeply satisfying.",
  "7-wonders-duel": "A two-player head-to-head: draft cards across three ages to build your city and your wonders. Win outright by overrunning your rival militarily or cornering science — or on points if neither lands. Tense and strategic.",
  cluedo: "The classic whodunit. Move through the mansion gathering clues to deduce who did it, with which weapon and in which room. First to crack all three correctly wins. Pure deduction.",
  monopoly: "The infamous property game: buy, rent and build streets, bankrupt your friends and talk your way through dodgy deals. Last player with money wins — if you're all still speaking. Set aside an evening.",
  labyrinth: "Slide a row of the ever-shifting maze each turn to open (or block) paths, racing to reach your secret treasures and get back home first. Simple to grasp, sneakily tactical.",
  coup: "A game of bluff and nerve. Claim the powers of characters you may or may not actually hold, bluff your way to coins and coups, and knock out your rivals' hidden influence. Last player with a card wins. Fast and vicious.",
  avalon: "A hidden-role game of trust and treachery: loyal servants of Arthur try to pass quests while hidden spies sabotage them, with Merlin secretly knowing all. Argue, accuse and work out who's lying. Brilliant with a big group.",
  munchkin: "A tongue-in-cheek dungeon crawl: kick down doors, fight monsters, grab loot and level up — while backstabbing your friends and loading the fights against them. First to level 10 wins. Chaotic and funny.",
  "small-world": "Pick a fantasy race with a special power, conquer as much of the too-small map as you can, then send them into decline and grab a fresh race to keep scoring. Clever area-control with a light, fast touch.",
  quacks: "A push-your-luck 'bag-building' game: draw ingredient chips to brew your potion, but go one chip too far and it blows up. Balance greed against risk over the rounds to score the most. Thrilling and tense.",
  scrabble: "The word classic. Lay tiles to build interlocking words on the board, chasing premium squares and big-scoring letters. Vocabulary and tactics both matter. A proper brain-stretcher.",
  "men-at-work": "A dexterity game on a building site: stack girders, bricks and workers into precarious structures as the challenge cards dictate, without toppling anything or dropping a worker. Steady hands and nerve required.",
  "boss-monster": "Play the video-game villain: build a side-scrolling dungeon of rooms to lure in and destroy the heroes before they reach your lair. First boss to bank ten souls wins. A nostalgic, spiteful card game.",
  zombies: "Fight through a zombie-infested town, tile by tile, blasting the undead and racing your rivals to the helipad — or to rack up the most kills. Dice, cards and plenty of carnage.",
  "pirates-cove": "Sail the seas as rival pirate captains, upgrading your ship, battling for legendary treasure and burying your gold. Outgun or outwit the others over the voyages to become the most infamous. Swashbuckling fun.",
  london: "Rebuild London across the centuries: play cards to construct the city, run your boroughs and keep poverty down while chasing wealth and points. A thinky, card-driven city-builder.",

  chess: "The timeless game of pure strategy. Two armies, no luck — outmanoeuvre your opponent across the 64 squares and trap their king in checkmate. Minutes to learn, a lifetime to master.",
  draughts: "Also known as checkers: slide your pieces diagonally, jump to capture your opponent's, and crown a piece 'king' when it reaches the far side. Simple rules, sharp tactics.",
  backgammon: "One of the oldest games in the world. Race your checkers around and off the board on the roll of the dice, hitting and blocking your opponent, with the doubling cube raising the stakes. Luck and skill in balance.",
  pandemic: "A fully co-operative game: your team of specialists races around the globe treating outbreaks and researching cures for four diseases before they spiral out of control. You all win or lose together. Tense and brilliant.",
  "power-grid": "Bid for power plants, buy the coal, oil, gas and uranium to run them, and expand your network to supply the most cities — all while resource prices shift with demand. A meaty economic strategy game.",
  ludwig: "Build a gloriously eccentric castle room by room, buying tiles from a rival-run market and scoring for how you arrange stairs, halls and odd little chambers. Clever tile-laying, full of character.",
  lotr: "A co-operative trek through Tolkien's world: the hobbits work together to carry the One Ring to Mount Doom, resisting Sauron's corruption across a series of scenario boards. Atmospheric and genuinely tough.",
  "merchants-marauders": "Sail the Caribbean to trade goods honestly or turn pirate and plunder — upgrading your ship, dodging the navy and chasing glory and gold. An epic, swingy adventure. Settle in for a long session.",
  sapiens: "Lead your prehistoric tribe to survive and thrive: gather resources, migrate across the land and develop faster than rival clans. A strategic game of early-human expansion.",
  "rallyman-gt": "A press-your-luck racing game: roll gear dice to push your car faster around the circuit, but over-cook a corner and you'll spin or stall. Risk versus speed, lap after lap.",
  junta: "A darkly comic game of banana-republic politics: as corrupt ministers you scheme to grab the biggest slice of the foreign-aid budget, stash it in your Swiss account and survive coups and assassinations. The richest survivor wins.",
};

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

// Each difficulty has a colour — used on the map labels and the legend.
export const DIFFICULTY_COLOR: Record<Difficulty, string> = {
  easy: "#5BD3C7", // teal
  medium: "#E8C547", // house gold
  hard: "#F2663C", // warm red
};

export const GENRE_LABEL: Record<Genre, string> = {
  party: "Party",
  trivia: "Trivia & words",
  card: "Card games",
  strategy: "Strategy",
  abstract: "Abstract",
  coop: "Co-op",
  bluffing: "Bluffing",
  dexterity: "Dexterity",
  family: "Family & kids",
};

export const GENRE_EMOJI: Record<Genre, string> = {
  party: "🎉",
  trivia: "🧠",
  card: "🃏",
  strategy: "♟️",
  abstract: "⬜",
  coop: "🤝",
  bluffing: "🕵️",
  dexterity: "🤹",
  family: "👪",
};

export const GENRE_ORDER: Genre[] = [
  "party",
  "trivia",
  "card",
  "family",
  "strategy",
  "abstract",
  "coop",
  "bluffing",
  "dexterity",
];

function g(
  id: string,
  name: string,
  difficulty: Difficulty,
  genre: Genre,
  players: string,
  time: string,
  blurb: string,
  components: string[],
): BoardGame {
  return { id, name, difficulty, genre, players, time, blurb, components, rulesUrl: rulesSearchUrl(name) };
}

export const BOARD_GAMES: BoardGame[] = [
  // ---------- Easy to pick up ----------
  g("uno", "UNO", "easy", "card", "2–10", "10–30 min", "Match colour or number; first to empty their hand wins.",
    ["108 cards (number, Skip, Reverse, Draw Two, Wild, Wild Draw Four)", "Instructions"]),
  g("dominoes", "Dominoes", "easy", "family", "2–4", "15–30 min", "Match the tiles end to end.",
    ["28 domino tiles (double-six set)", "Storage tin or box"]),
  g("connect-4", "Connect 4", "easy", "abstract", "2", "5–10 min", "Line up four of your discs in a row.",
    ["1 blue grid stand", "2 legs / end gates", "21 red discs", "21 yellow discs"]),
  g("jenga", "Jenga", "easy", "dexterity", "1–8", "10–20 min", "Pull a block, stack it on top, don't topple the tower.",
    ["54 wooden blocks", "Stacking sleeve (loading tray)", "Instructions"]),
  g("snakes-ladders", "Snakes & Ladders", "easy", "family", "2–4", "15–30 min", "Climb the ladders, dodge the snakes, race to the top.",
    ["1 game board", "4 counters / tokens", "1 die"]),
  g("herd-mentality", "Herd Mentality", "easy", "party", "4–20", "20 min", "Think like the crowd — match the most popular answer.",
    ["Question cards", "8 answer boards", "8 dry-wipe pens", "1 Pink Cow token", "Scoring cows", "Rules"]),
  g("articulate", "Articulate!", "easy", "party", "4–20", "30–45 min", "Describe as many words as you can against the clock.",
    ["1 game board", "Category / entry cards", "1 timer", "1 die", "Playing pieces", "Rules"]),
  g("pictionary", "Pictionary", "easy", "party", "3–16", "30–60 min", "Draw it so your team can guess it.",
    ["1 game board", "Clue cards", "Notepads & pencils", "1 die", "Category markers", "1 sand timer", "Mover pieces", "Rules"]),
  g("cards-against-humanity", "Cards Against Humanity", "easy", "party", "4–20", "30–90 min", "Fill the blank with the most outrageous card. (18+)",
    ["Black (question) cards", "White (answer) cards", "Instructions"]),
  g("exploding-kittens", "Exploding Kittens", "easy", "card", "2–5", "15 min", "Draw cards, dodge the kitten, don't blow up.",
    ["56 cards", "Rules"]),
  g("trivial-pursuit", "Trivial Pursuit", "easy", "trivia", "2–6", "30–90 min", "Answer across six categories to fill your wheel.",
    ["1 game board", "6 scoring wheels", "36 wedges", "Question card decks + holder", "1 die", "Rules"]),
  g("qi", "QI: The Board Game", "easy", "trivia", "2–6", "45 min", "Quirky trivia where the obvious answer is a trap.",
    ["1 game board", "Question cards", "Playing pieces", "1 die", "Scoring tokens", "Rules"]),
  g("shut-the-box", "Shut the Box", "easy", "family", "1–4", "5–15 min", "Roll the dice and flip down numbers to close the box.",
    ["1 wooden box with flip tiles (1–9 or 1–12)", "2 dice"]),
  g("dixit", "Dixit", "easy", "party", "3–6", "30 min", "Give a clue for your dreamlike picture — not too obvious.",
    ["84 picture cards", "6 wooden rabbit scoring tokens", "36 voting tokens", "1 scoreboard", "Rules"]),
  g("bad-medicine", "Bad Medicine", "easy", "party", "3–7", "30 min", "Invent and pitch a ridiculous new wonder-drug.",
    ["Symptom cards", "Ingredient cards", "Scoring tokens", "Rules"]),
  g("lego-minotaurus", "LEGO Minotaurus", "easy", "family", "2–4", "20–30 min", "Race your heroes through a shifting LEGO maze.",
    ["LEGO bricks to build the board", "4 hero micro-figures", "1 LEGO dice", "Build & play instructions"]),

  // ---------- Medium ----------
  g("catan", "Catan", "medium", "strategy", "3–4", "60–90 min", "Trade, build and settle the island of Catan.",
    ["19 terrain hexes", "6 sea frame pieces", "18 number tokens", "95 resource cards", "25 development cards", "4 building-cost cards", "Settlements, cities & roads (wooden/plastic)", "1 robber", "2 dice", "Rules"]),
  g("ticket-to-ride", "Ticket to Ride", "medium", "strategy", "2–5", "30–60 min", "Claim railway routes across the map.",
    ["1 board map", "240 coloured train cars", "144 train cards", "Destination ticket cards", "5 scoring markers", "Rules"]),
  g("carcassonne", "Carcassonne", "medium", "strategy", "2–5", "30–45 min", "Lay tiles and place meeples to build the landscape.",
    ["72 land tiles", "1 start tile", "40 meeples (8 each in 5 colours)", "1 scoreboard", "Rules"]),
  g("azul", "Azul", "medium", "abstract", "2–4", "30–45 min", "Draft tiles to lay the prettiest mosaic.",
    ["4 player boards", "100 tiles", "9 factory displays", "1 start-player marker", "1 cloth bag", "Score markers", "Rules"]),
  g("jaipur", "Jaipur", "medium", "card", "2", "30 min", "A two-player duel of trading goods and camels.",
    ["55 goods cards", "Goods tokens", "Bonus tokens", "3 Seals of Excellence", "Rules"]),
  g("splendor", "Splendor", "medium", "strategy", "2–4", "30 min", "Collect gems and build a Renaissance trade empire.",
    ["40 gem tokens", "90 development cards", "10 noble tiles", "Rules"]),
  g("7-wonders-duel", "7 Wonders Duel", "medium", "strategy", "2", "30 min", "Two-player race to build the greater civilisation.",
    ["1 main board", "Age I/II/III card decks", "Wonder cards", "Progress tokens", "Coins", "1 military conflict pawn", "Military tokens", "Rules"]),
  g("cluedo", "Cluedo", "medium", "family", "2–6", "30–60 min", "Deduce who did it, with what, and where.",
    ["1 game board", "6 character tokens", "6 weapon pieces", "21 cards", "1 case file envelope", "Detective notepad", "2 dice", "Rules"]),
  g("monopoly", "Monopoly", "medium", "family", "2–8", "60–180 min", "Buy, build and bankrupt your friends.",
    ["1 game board", "8 tokens", "28 title deed cards", "16 Chance + 16 Community Chest cards", "32 houses", "12 hotels", "Money", "2 dice", "Rules"]),
  g("labyrinth", "Labyrinth", "medium", "family", "2–4", "20–30 min", "Shift the maze walls to reach your treasure.",
    ["1 game board frame", "34 movable maze tiles", "24 treasure cards", "4 playing pieces", "Rules"]),
  g("coup", "Coup", "medium", "bluffing", "2–6", "15 min", "Bluff, block and knock out your rivals' influence.",
    ["15 character cards", "6 summary cards", "Coin tokens", "Rules"]),
  g("avalon", "The Resistance: Avalon", "medium", "bluffing", "5–10", "30 min", "Hidden-role bluffing — loyal servants versus spies.",
    ["Character / loyalty cards", "Team tokens", "Vote tokens (Approve/Reject)", "Quest cards (Success/Fail)", "Score & round markers", "Rules"]),
  g("munchkin", "Munchkin", "medium", "card", "3–6", "60–120 min", "Kick down doors, grab loot, stab your mates.",
    ["Door cards", "Treasure cards", "Level counters / die", "Rules"]),
  g("small-world", "Small World", "medium", "strategy", "2–5", "40–80 min", "Send fantasy races to conquer a too-small land.",
    ["Double-sided game boards (maps)", "Race banners + race tokens", "Special power badges", "Lost Tribe & other tokens", "Victory coins", "Turn summaries", "Rules"]),
  g("quacks", "Quacks of Quedlinburg", "medium", "strategy", "2–4", "45 min", "Push your luck brewing a bubbling potion.",
    ["4 player boards", "Ingredient chips", "4 cloth bags", "1 scoring board", "Rubies", "Droplet & flask tokens", "Fortune-teller cards", "Rules"]),
  g("scrabble", "Scrabble", "medium", "trivia", "2–4", "45–90 min", "Build words on the board for the highest score.",
    ["1 game board", "100 letter tiles", "4 tile racks", "1 tile bag", "Rules & score pad"]),
  g("men-at-work", "Men at Work", "medium", "dexterity", "2–5", "40 min", "Balance girders without toppling the building site.",
    ["Wooden girders & bricks", "Worker figures", "Support / foundation pieces", "Challenge cards", "Rules"]),
  g("boss-monster", "Boss Monster", "medium", "card", "2–4", "20–40 min", "Build a dungeon to lure and defeat the heroes.",
    ["Room cards", "Boss cards", "Hero cards", "Spell cards", "Wound / health tokens", "Rules"]),
  g("zombies", "Zombies!!!", "medium", "strategy", "2–6", "60–90 min", "Fight through a zombie town to the helipad.",
    ["Map tiles", "Zombie figures", "Player figures", "Bullet & life/heart tokens", "Event cards", "1 die", "Rules"]),
  g("pirates-cove", "Pirate's Cove", "medium", "strategy", "3–5", "90 min", "Sail, battle and bury treasure as rival pirates.",
    ["1 game board", "Ship mats", "Pirate ship figures", "Gold doubloons", "Dice", "Cards & tokens", "Rules"]),
  g("london", "The London Board Game", "medium", "strategy", "2–4", "45–60 min", "Rebuild London borough by borough through the centuries.",
    ["1 London map board", "Building cards", "Money", "Borough & poverty tokens", "Player markers", "Rules"]),

  // ---------- Hard & strategy ----------
  g("chess", "Chess", "hard", "abstract", "2", "30–90 min", "The classic battle of two kingdoms.",
    ["1 chessboard", "32 pieces (16 per player)"]),
  g("draughts", "Draughts", "easy", "abstract", "2", "20–40 min", "Jump, capture and crown your pieces king.",
    ["1 board", "24 draughts (12 per player)"]),
  g("backgammon", "Backgammon", "easy", "abstract", "2", "20–40 min", "Race your checkers home on the roll of the dice.",
    ["1 backgammon board", "30 checkers (15 per player)", "4 dice", "1 doubling cube", "2 dice cups"]),
  g("pandemic", "Pandemic", "hard", "coop", "2–4", "45 min", "Co-operate to cure four diseases before they spread.",
    ["1 board map", "7 role cards + pawns", "96 disease cubes", "6 research stations", "Player & infection card decks", "Infection rate & outbreak markers", "4 cure markers", "Rules"]),
  g("power-grid", "Power Grid", "hard", "strategy", "2–6", "120 min", "Build networks and power the most cities.",
    ["1 double-sided board", "Power plant cards", "Resource tokens (coal, oil, garbage, uranium)", "Houses in player colours", "Money (Elektro)", "Summary cards", "Rules"]),
  g("ludwig", "Castles of Mad King Ludwig", "hard", "strategy", "1–4", "90 min", "Build an eccentric castle, room by strange room.",
    ["Room tiles", "1 Master Builder board", "Money", "Swan / bonus tokens", "1 scoring track + markers", "Player castle boards", "Rules"]),
  g("lotr", "Lord of the Rings", "hard", "coop", "2–5", "60–120 min", "A co-operative trek to destroy the One Ring.",
    ["1 main board + scenario boards", "Hobbit figures", "1 Sauron figure", "Activity & feature tiles", "Life / corruption track", "Cards", "Rules"]),
  g("merchants-marauders", "Merchants & Marauders", "hard", "strategy", "2–4", "150–180 min", "Trade or plunder your way across the Caribbean.",
    ["1 map board", "Ship miniatures / tokens", "Captain sheets", "Glory & gold", "Commodity tokens", "Rumour, mission & event cards", "Dice", "Rules"]),
  g("sapiens", "Sapiens", "hard", "strategy", "2–4", "60 min", "Lead your tribe to thrive through prehistory.",
    ["1 game board", "Territory / resource tiles", "Player pieces", "Tokens", "Cards", "Rules"]),
  g("rallyman-gt", "Rallyman GT", "hard", "strategy", "1–6", "45–60 min", "Push your dice luck racing round the circuit.",
    ["Track tiles", "Car tokens / miniatures", "Gear & special dice", "Gearbox / dashboard boards", "Cards", "Rules"]),
  g("junta", "Junta: Viva el Presidente!", "hard", "bluffing", "3–6", "60 min", "Rule a banana republic and grab the budget.",
    ["1 game board", "Cards", "Money (the budget)", "Player pieces", "Dice", "Rules"]),
];

export const DIFFICULTY_ORDER: Difficulty[] = ["easy", "medium", "hard"];

export function gamesByDifficulty(d: Difficulty): BoardGame[] {
  return BOARD_GAMES.filter((x) => x.difficulty === d);
}

// ── Scatter-map geometry ─────────────────────────────────────────────────────
// Each game sits on a 2D map: x = how big a group it suits (few → many players),
// y = how long it runs (quick at the top → settle-in at the bottom). Positions
// are derived from the players/time strings so the map stays in step with the
// data. The page de-overlaps these base points so no two labels sit on top of
// each other.

// Largest number in a players string ("2–10" → 10, "2" → 2).
export function playersMax(s: string): number {
  const nums = (s.match(/\d+/g) || []).map(Number);
  return nums.length ? Math.max(...nums) : 2;
}
// Midpoint minutes of a time string ("30–60 min" → 45, "45 min" → 45).
export function timeMidMin(s: string): number {
  const nums = (s.match(/\d+/g) || []).map(Number);
  if (!nums.length) return 30;
  if (nums.length === 1) return nums[0];
  return (Math.min(...nums) + Math.max(...nums)) / 2;
}

// Base position in a 0..1 square (before de-overlap). Both axes use a log scale
// so the small end isn't bunched up. Margins keep labels off the very edge.
export function basePos(game: BoardGame): { x: number; y: number } {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  const lx = Math.log2(playersMax(game.players)); // log2(2)=1 … log2(20)≈4.32
  const x = clamp01((lx - 1) / (Math.log2(20) - 1));
  const lt = Math.log(timeMidMin(game.time)); // log(5)≈1.6 … log(180)≈5.19
  const y = clamp01((lt - Math.log(5)) / (Math.log(180) - Math.log(5)));
  // Pad into 0.05–0.95 so nothing hugs the frame.
  return { x: 0.05 + x * 0.9, y: 0.06 + y * 0.88 };
}
