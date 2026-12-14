// =============================================================
// boardgame-rules — the knowledge base ("the games brain")
// =============================================================
// One curated, grounded rules sheet per game on the No Dice shelf, keyed by the
// game id in lib/boardGames.ts. The edge function feeds the matching sheet to the
// AI with every question, so answers come FROM these rules rather than the model's
// memory. Sheets cover the STANDARD BASE GAME; exact component counts and some
// scoring values can vary by edition — the helper is told to defer to the rulebook
// in the box when a precise number isn't here.
//
// To correct or deepen any game: edit its string below and redeploy the function
// (one step). Keep it plain text (no backticks inside the strings). Use "·" and
// line breaks to separate points.
// =============================================================

export const RULES: Record<string, string> = {
  uno: `UNO — a shedding card game: be first to play all your cards.
PLAYERS 2-10 · ~10-30 min.
SETUP: 108-card deck (red/yellow/green/blue numbered 0-9 plus Skip, Reverse and Draw Two in each colour; four Wild and four Wild Draw Four). Deal 7 cards each. Flip the top card of the draw pile to start the discard pile; the rest is the draw pile.
ON YOUR TURN: play one card that matches the top of the discard pile by COLOUR, NUMBER or SYMBOL, or play a Wild. If you cannot (or choose not to), draw one card; you may play it if it matches, otherwise play passes on.
ACTION CARDS: Skip = next player misses their turn. Reverse = reverse direction (in a 2-player game it acts like a Skip). Draw Two = next player draws 2 and misses their turn. Wild = play any time, choose the next colour. Wild Draw Four = choose the colour and next player draws 4 — by the official rule only play it when you have no card of the current colour.
"UNO!": you must call "UNO" as you play your second-to-last card. If another player catches you before the next player takes their turn, you draw 2.
WINNING: first to empty their hand wins the round. In scored play the winner collects points for the cards left in everyone else's hands and games run to 500.
NOTE: "stacking" Draw Twos/Fours, and playing a card on a draw, are popular HOUSE RULES, not official — No Dice can set its own.`,

  dominoes: `DOMINOES (Block & Draw, the standard pub game).
PLAYERS 2-4 · ~15-30 min · uses a double-six set (28 tiles).
SETUP: shuffle all tiles face down (the "boneyard"). Each player draws a hand (7 tiles for 2 players, 5 for 3-4). The player with the highest double usually goes first, laying it down.
ON YOUR TURN: add one tile to an open end of the line so its matching number touches (a 5 goes against a 5). Doubles are normally laid crossways. If you cannot go, in the DRAW game you take tiles from the boneyard until you can play or it is empty; in the BLOCK game you simply pass.
END OF HAND: ends when a player empties their hand ("domino"), or when nobody can play (the game is "blocked").
SCORING: the player who went out scores the total pip count left in all opponents' hands. If blocked, the player with the lowest pip count in hand wins and scores the difference (rules vary). First to an agreed target (commonly 100) wins.
NOTE: scoring styles differ (Draw, Block, All Fives/Muggins) — agree which before you start.`,

  "connect-4": `CONNECT 4 — line up four of your discs in a row.
PLAYERS 2 · ~5-10 min.
SETUP: stand the grid upright (7 columns, 6 rows). One player takes the red discs, the other yellow.
ON YOUR TURN: drop one of your discs into any column that is not full; it falls to the lowest empty slot. Then your opponent goes. You cannot place discs sideways or move a disc once dropped.
WINNING: the first player to get FOUR of their own discs in a line — horizontally, vertically or diagonally — wins immediately.
DRAW: if the whole grid fills with no four-in-a-row, it is a draw.
TACTICS: watch for your opponent making three in a row with an open end, and block it; try to set up two threats at once so they can only block one.`,

  jenga: `JENGA — pull blocks from a tower and stack them on top without toppling it.
PLAYERS 1-8 · ~10-20 min · 54 wooden blocks.
SETUP: build the tower in storeys of three blocks, each storey turned 90 degrees to the one below, until all 54 are used.
ON YOUR TURN: using ONE HAND at a time, take any block from BELOW the highest completed storey, then place it on top to start or continue a new storey (storeys of three, crossing direction as before). You may gently tap a block to find a loose one. Your turn ends when you have placed your block and let go — the next player then has ten seconds to start their turn.
LOSING: the player who makes the tower FALL (or who knocks any block off, other than the one they are moving) loses the game. In a solo game, see how tall you can go.
NOTE: do not take from the top incomplete storey; the top completed storey is fair game only once the new one above it is finished.`,

  "snakes-ladders": `SNAKES & LADDERS — a pure roll-and-move race to square 100.
PLAYERS 2-4 (or more) · ~15-30 min.
SETUP: each player puts their token off the board before square 1. Decide turn order.
ON YOUR TURN: roll one die and move your token forward that many squares. If you land on the FOOT of a ladder, climb straight up to its top. If you land on the HEAD of a snake, slide down to its tail. Then play passes on.
WINNING: first player to reach square 100 wins. By the common rule you must land on 100 exactly — if your roll would overshoot, you stay put (or bounce back by the overshoot, depending on house rule) and try again next turn.
NOTE: it is entirely luck — there are no decisions. Some sets give an extra turn for rolling a six; agree any such house rule first.`,

  "herd-mentality": `HERD MENTALITY — answer the way you think the MAJORITY will.
PLAYERS 4-20 · ~20 min.
AIM: match the most common answer. You are NOT trying to be clever or unique — you are trying to think like the herd.
ON EACH ROUND: a question card is read out (e.g. "Name a yellow fruit"). Everyone secretly writes one answer on their board, then reveals together.
SCORING: any answer given by the MAJORITY (the biggest matching group) earns those players a point (a pink cow / udder token each round). The ONE player who gives a completely unique answer that no one else matched takes the PINK COW — and whoever holds the Pink Cow cannot win.
WINNING: first to the target number of points (commonly 8) — but only if they are NOT holding the Pink Cow at that moment. So you must offload the cow by matching the herd again.
NOTE: great as a big-group, read-aloud party game; there are no complicated rules.`,

  articulate: `ARTICULATE! — describe words against the clock for your team.
PLAYERS 4-20, in TEAMS · ~30-45 min.
SETUP: split into teams and place tokens on the start of the board. Categories are Object, Nature, Random, Person, Action and World.
ON YOUR TURN: one team-mate is the describer. Flip the 30-second timer. They draw cards of the current category (set by your board space) and DESCRIBE each word WITHOUT saying the word, any part of it, or "rhymes with". Team-mates shout guesses; on a correct guess, keep that card and move to the next. Pass if stuck.
SCORING/MOVING: at time's up, move your team forward one space per card correctly guessed. Landing on a SPINNER space triggers the orange spinner (any team can steal). Wrong teams can catch you.
WINNING: first team to get round the board and over the finish wins. On the last "central" category all teams may play for the win.
NOTE: no letters, numbers, or saying the word itself — describe only.`,

  pictionary: `PICTIONARY — draw the word so your team guesses it.
PLAYERS 3-16, in TEAMS · ~30-60 min.
SETUP: teams place a token on Start. You need the board, category cards, dice, the sand timer, paper and pencils.
ON YOUR TURN: one team-mate is the drawer. They read the secret word (its category set by your square), then the timer is flipped. They DRAW clues only — NO letters, numbers, words or talking, and no gestures. Their team guesses aloud.
ALL-PLAY squares: both/all teams draw and guess at once, first correct guess wins the roll.
MOVING: guess correctly within the time to roll the die and advance; the category colour you land on sets the next word type.
WINNING: first team to reach the final square and correctly draw/guess the last word wins.
NOTE: if the drawer writes a letter/number or speaks, that turn is forfeit.`,

  "cards-against-humanity": `CARDS AGAINST HUMANITY — an adults-only fill-in-the-blank party game (18+).
PLAYERS 4-20+ · ~30-90 min.
SETUP: deal 10 white (answer) cards to each player. Pick a first "Card Czar" (the judge).
EACH ROUND: the Card Czar draws a BLACK (question/fill-in-the-blank) card and reads it aloud. Everyone else picks the white card from their hand they think is funniest for that black card and passes it face down to the Czar. (If the black card says "Pick 2", play two cards in order.)
JUDGING: the Czar shuffles the submissions, reads each aloud, and picks the funniest. Whoever played it wins that black card as one "Awesome Point".
REFILL & ROTATE: everyone draws back up to 10 cards; the role of Card Czar passes to the left.
WINNING: there is no fixed end — agree a target (e.g. first to 5-7 points) or just play until you have had enough.
NOTE: it is intentionally crude; it is for over-18s and a willing group.`,

  "exploding-kittens": `EXPLODING KITTENS — don't draw the exploding kitten.
PLAYERS 2-5 (base game) · ~15 min.
SETUP: remove the Exploding Kittens and Defuse cards. Deal everyone a hand and ONE Defuse card. Put back into the deck one fewer Exploding Kitten than there are players, plus the remaining Defuse cards, shuffle, and place it face down.
ON YOUR TURN: you may play as many cards as you like (for their effects), then you MUST draw the top card to end your turn — unless an Attack forces extra draws.
IF YOU DRAW AN EXPLODING KITTEN: you are out of the game — UNLESS you play a Defuse card, which lets you secretly slip the kitten back anywhere in the deck. No Defuse = you explode.
KEY CARDS: Attack (end your turn without drawing; the next player takes two turns). Skip (end your turn without drawing). See the Future (peek at the top 3). Shuffle. Favor (an opponent gives you a card). Nope (cancel another player's action; can be Noped back).
WINNING: last player who has not exploded wins.`,

  "trivial-pursuit": `TRIVIAL PURSUIT — answer questions to fill your wheel.
PLAYERS 2-6 (or teams) · ~30-90 min.
SETUP: each player takes a scoring token ("wheel"/pie). Place tokens on the central hub.
ON YOUR TURN: roll the die and move along the spokes/ring to any adjacent space. The space's colour sets the question CATEGORY (e.g. History, Science & Nature, Entertainment, Sport, Geography, Arts). An opponent reads the question; answer correctly to ROLL AGAIN and keep going. A wrong answer ends your turn.
WEDGES: the board's spokes have "category headquarters" spaces — answer correctly there to win a coloured WEDGE for your wheel (one per category).
WINNING: once you have collected all six wedges, make your way to the CENTRE hub; answer one final question of a category the other players choose. Correct = you win.
NOTE: editions vary in categories and colours — go by the board you are using.`,

  qi: `QI: THE BOARD GAME — the obvious answer is a trap.
PLAYERS 2-6 · ~45 min · based on the TV panel show.
SPIRIT: this is a quirky trivia/party game. As on the show, the GLARINGLY OBVIOUS answer is usually wrong and is penalised, while a genuinely interesting, surprising or clever answer is rewarded ("Quite Interesting" points).
BROAD FLOW: on your turn you face a question or task. Give an interesting/correct answer to score; blurt the clichéd "obvious" answer and you lose points (a "klaxon" penalty), just like the show.
WINNING: the player with the most points at the end wins.
NOTE: this is a party edition rather than a deep strategy game, and exact scoring values and card types differ between the printed versions — check the rulebook in the box for the precise point values. The core idea to tell players: reward curiosity, punish the knee-jerk obvious answer.`,

  "shut-the-box": `SHUT THE BOX — flip down tiles to match your dice.
PLAYERS 1-4+ (take turns) · ~5-15 min · a box with tiles numbered 1-9 (some sets 1-12).
ON YOUR TURN: roll both dice. You may flip down any combination of standing tiles that ADDS UP to the dice total (e.g. a roll of 8 could shut 8, or 5+3, or 6+2, or 1+3+4). Then roll again and repeat, each time shutting tiles summing to your new roll.
ONE DIE RULE: once tiles 7, 8 and 9 are all down, many sets let you roll just ONE die.
END OF TURN: your turn ends when you cannot shut tiles to match your roll. Your score is the SUM of the tiles still standing.
WINNING: lowest score wins. "Shutting the box" (flipping every tile down) is an instant win. Over several rounds, the lowest total wins.
NOTE: it is also a good solo game — try to shut the box.`,

  dixit: `DIXIT — give a clue that is not too obvious and not too obscure.
PLAYERS 3-6 · ~30 min · beautiful illustrated cards.
SETUP: each player takes a hand of 6 picture cards and a set of numbered voting tokens. Place scoring rabbits on the track.
EACH ROUND: the active player is the STORYTELLER. They secretly pick one card from their hand and say a CLUE about it (a word, phrase, sound or song). Every other player then chooses one card from THEIR hand that best fits that clue and passes it face down. The storyteller shuffles all submitted cards (including their own) and lays them face up, numbered. Everyone EXCEPT the storyteller secretly votes for which card they think was the storyteller's.
SCORING (the clever bit): if EVERYONE or NO ONE finds the storyteller's card, the storyteller scores 0 and all others score 2. Otherwise the storyteller and each player who found the right card score 3. Players also score 1 for each vote their own submitted card received.
WINNING: first to 30 points (around the track) wins. So the storyteller's clue must be subtle — not everyone should get it, but someone should.`,

  "bad-medicine": `BAD MEDICINE — invent and pitch a ridiculous cure.
PLAYERS 3-7 · ~30 min · a quick, silly word/pitch game.
BROAD FLOW: each round one player is the JUDGE and reveals an AILMENT card (a daft illness). The other players use the word cards in their hands to NAME and PITCH a new wonder-drug that cures it — combining prefix/root/suffix word parts into a silly drug name and making the best (funniest, most convincing) sales pitch.
JUDGING: the judge picks their favourite pitch; that player wins the round (keeps the ailment card as a point). The role of judge passes on.
WINNING: first to the target number of rounds won (check the box) wins.
NOTE: it is a party/pitch game in the spirit of Snake Oil — success is about creativity and performance, not fixed rules. Exact card counts and the winning target are on the rulebook in the box.`,

  "lego-minotaurus": `LEGO MINOTAURUS — a build-and-race LEGO game.
PLAYERS 2-4 · ~20-30 min.
SETUP: build the modular board and the maze walls from the LEGO pieces as the instructions show, and build the LEGO die. Each player has heroes (pawns) starting at the outer corners; the Minotaur sits in the centre.
ON YOUR TURN: roll the custom LEGO die and act on the result — typically move one of your heroes that many spaces toward the centre, move the MINOTAUR to block or send a hero back, or add/move a WALL to block opponents' paths. (The die faces set exactly what you may do.)
GOAL: be the first to get one (or more, per the chosen rules) of your heroes safely into the CENTRE temple past the maze and the Minotaur.
NOTE: it is a kids/family LEGO game and you can rebuild the board differently each time. Exact die faces and win condition are in the booklet — check the box for specifics.`,

  catan: `CATAN (The Settlers of Catan) — trade and build to 10 victory points.
PLAYERS 3-4 · ~60-90 min.
SETUP: build the hex island (resource tiles: brick, wood, wheat, ore, sheep, plus desert), place number tokens, and each player places 2 settlements and 2 roads. You collect starting resources from your second settlement.
ON YOUR TURN: 1) ROLL two dice — every hex with that number produces its resource for anyone with a settlement (1) or city (2) touching it. 2) TRADE with other players or with the bank (4:1, or better at ports). 3) BUILD: road (brick+wood), settlement (brick+wood+wheat+sheep, on an empty intersection connected to your road, two spaces from any settlement), city (upgrade a settlement for 2 wheat+3 ore), or buy a development card (ore+wheat+sheep).
THE ROBBER: roll a 7 and no one produces; anyone holding MORE THAN 7 cards discards half; the roller moves the robber onto a hex (blocking it) and steals one card from a player there.
SCORING: settlement 1 pt, city 2 pts, Longest Road (5+) 2 pts, Largest Army (3+ knight cards) 2 pts, plus victory-point dev cards.
WINNING: first to 10 victory points, announced on your turn, wins.`,

  "ticket-to-ride": `TICKET TO RIDE — claim train routes between cities.
PLAYERS 2-5 · ~30-60 min.
SETUP: each player takes 45 train pieces and a matching scoring marker. Deal 4 train-car cards each and 3 destination tickets (keep at least 2). Lay out 5 face-up train-car cards beside the deck.
ON YOUR TURN, do ONE of three things: 1) DRAW train-car cards — take 2 (from the 5 face-up or the deck); a face-up locomotive/wild counts as your whole turn if taken from the display. 2) CLAIM A ROUTE — discard a set of matching-colour cards equal to the route's length and place your trains on it; score immediately by length (longer routes score more). 3) DRAW new destination tickets (keep at least 1).
DESTINATION TICKETS: each shows two cities and a points value — COMPLETED (connected by your routes) at game end it ADDS those points; UNFINISHED it SUBTRACTS them. Keep them secret.
GAME END: triggered when a player has 2 or fewer trains left; everyone takes one final turn.
SCORING: route points + completed tickets - unfinished tickets, plus a bonus for the Longest Continuous Path. Most points wins.`,

  carcassonne: `CARCASSONNE — lay tiles and place meeples to score features.
PLAYERS 2-5 · ~30-45 min.
SETUP: each player takes 7 meeples. Place the starting tile. Shuffle the rest face down.
ON YOUR TURN: 1) DRAW and PLACE a tile so its edges match adjacent tiles (fields to fields, roads to roads, city to city). 2) Optionally PLACE ONE MEEPLE from your hand onto a feature on the tile you just laid — as a KNIGHT (city), THIEF (road), MONK (monastery) or FARMER (field) — but only if no one already occupies that feature. 3) SCORE any feature that is now COMPLETED and return those meeples.
SCORING: completed road = 1 point per tile; completed city = 2 points per tile and 2 per pennant; completed monastery = 9 (its tile + 8 surrounding). Whoever has the most meeples on a feature scores it (ties: all tied players score full).
GAME END: when the last tile is placed. Then score INCOMPLETE features (roads/cities 1 per tile, monasteries 1 per surrounding tile) and FARMERS: 3 points for each completed city a field touches.
WINNING: most points wins.`,

  azul: `AZUL — draft tiles to build a mosaic wall.
PLAYERS 2-4 · ~30-45 min.
SETUP: fill each round's factory displays with 4 tiles each (number of displays depends on player count). Each player has a board with 5 pattern-lines (sizes 1-5), a 5x5 wall, and a floor line.
ON YOUR TURN: take ALL tiles of ONE COLOUR from any one factory display (the rest slide to the central area), OR take all tiles of one colour from the CENTRE. Place those tiles on ONE pattern-line on your board (all tiles in a pattern-line must be the same colour, and you cannot use a colour already placed on that row of your wall). Tiles that do not fit go to your FLOOR LINE (penalty). The first player to take from the centre each round takes the 1st-player marker to their floor (a penalty but sets next-round order).
WALL-TILING (end of round): any pattern-line that is FULL moves ONE tile to the matching spot on your wall and scores; leftover tiles in that line are discarded. Floor-line tiles LOSE points.
SCORING: a placed tile scores 1, plus 1 for each tile in an unbroken horizontal/vertical line it joins. Bonuses at game end for completed rows (2), columns (7) and all-five-of-a-colour (10).
GAME END: when any player completes a horizontal row of 5 on their wall. Most points wins.`,

  jaipur: `JAIPUR — a fast two-player market-trading duel.
PLAYERS 2 · ~30 min.
SETUP: 5 cards form the market between you. Goods are diamonds, gold, silver, cloth, spice, leather, and camels. Stacks of goods tokens (worth more the earlier they are taken) and bonus tokens sit by the board. Camels taken go into your own "herd" in front of you.
ON YOUR TURN do ONE of: 1) TAKE goods — take ONE card from the market, OR take ALL the camels from the market (into your herd), OR EXCHANGE: swap several market cards for an equal number from your hand and/or herd. 2) SELL goods — play a set of same-good cards from your hand, take that many goods tokens (highest-value first). Selling 3/4/5 of a good also earns a face-down BONUS token. Expensive goods (diamond, gold, silver) must be sold in sets of at least 2.
HAND LIMIT: 7 cards (camels don't count). Refill the market to 5 after taking.
ROUND END: when 3 goods token stacks are empty. Score tokens + bonus tokens + 5 to whoever has the LARGEST herd of camels. Higher score wins a "seal of excellence".
WINNING: first to win 2 rounds wins the game.`,

  splendor: `SPLENDOR — build a gem engine to 15 prestige.
PLAYERS 2-4 · ~30 min.
SETUP: lay out gem-token piles (emerald, sapphire, ruby, diamond, onyx, plus gold=wild) and three rows of development cards (levels 1-3), 4 face up per row. Reveal noble tiles (one more than the player count).
ON YOUR TURN do ONE of: 1) TAKE 3 gem tokens of DIFFERENT colours. 2) TAKE 2 gem tokens of the SAME colour (only if that pile has 4+). 3) RESERVE a card (take it into hand, face down, and take 1 gold/wild) — max 3 reserved. 4) BUY a face-up or reserved card by paying its gem cost (gold substitutes for any colour).
CARDS/BONUSES: bought cards sit in front of you and give a PERMANENT discount of their gem colour toward future purchases, plus any prestige points printed on them.
TOKEN LIMIT: if you hold more than 10 tokens at turn's end, return down to 10.
NOBLES: at the end of your turn, if your card bonuses meet a noble's requirement, that noble visits you (worth 3 prestige) — automatic, one per turn.
WINNING: when a player reaches 15 PRESTIGE points, finish the round so everyone has had equal turns; highest prestige wins (ties broken by fewest cards).`,

  "7-wonders-duel": `7 WONDERS DUEL — a two-player head-to-head card drafting game.
PLAYERS 2 · ~30 min · three Ages.
SETUP: each Age lays out cards in a set pyramid shape, some face up, some face down. Each player drafts 4 Wonders to build during the game. Tokens track military and science.
ON YOUR TURN: take one AVAILABLE card (one not covered by others) and either: PLAY it (pay its cost; gain its effect), DISCARD it for coins, or use it to BUILD one of your Wonders (pay the Wonder's cost). Taking a card may uncover others.
CARD TYPES: brown/grey = resources; blue = victory points; yellow = commerce/coins; red = MILITARY (advances the military pawn toward your opponent's capital); green = SCIENCE (collect matching symbols; a pair of the same symbol earns a progress token, and collecting 6 DIFFERENT symbols wins instantly).
TWO INSTANT WINS: 1) MILITARY SUPREMACY — push the military pawn all the way into the opponent's city. 2) SCIENTIFIC SUPREMACY — collect 6 different science symbols.
OTHERWISE: after Age III, compare total VICTORY POINTS (blue cards, wonders, coins, tokens, military position). Most points wins.`,

  cluedo: `CLUEDO (Clue) — deduce the murderer, weapon and room.
PLAYERS 2-6 · ~30-60 min.
SETUP: shuffle the three card types separately (suspects, weapons, rooms); put one of EACH, unseen, into the "solution" envelope. Deal the remaining cards out to players (these are cards that are NOT the answer). Place suspect tokens and weapons on the board.
ON YOUR TURN: roll and move around the mansion into a ROOM. There, make a SUGGESTION naming a suspect + weapon + the room you are in (the named suspect and weapon are moved into that room). Starting with the player on your left, each player in turn who holds ANY ONE of the three named cards must privately show you ONE of them (just to you). This tells you that card is not in the envelope. The first player who can show a card stops the process.
ACCUSATION: when you think you know all three, on your turn make an ACCUSATION and secretly check the envelope. CORRECT = you win and reveal it. WRONG = you are out of the guessing (you keep answering suggestions) but cannot win.
WINNING: the first correct accusation wins.`,

  monopoly: `MONOPOLY — buy property and bankrupt your rivals.
PLAYERS 2-8 · ~60-180 min.
SETUP: each player gets starting cash (standard: 1500) and a token on GO. Pick a banker.
ON YOUR TURN: roll two dice, move clockwise. On an UNOWNED property you may BUY it at its printed price; if you decline, by the official rule it goes to AUCTION to the highest bidder. On an OWNED property, pay the owner RENT (rent is higher with more of that colour set, and much higher with houses/hotels). Draw Chance/Community Chest when you land there and do as it says.
HOUSES/HOTELS: once you own a full colour SET you may build houses EVENLY across that set (and then a hotel), raising the rent. You buy from the bank.
DOUBLES: roll doubles and go again — but three doubles in a row sends you to JAIL. Also go to Jail via the "Go to Jail" space or card. Get out by paying, using a card, or rolling doubles.
GO: collect 200 each time you pass.
BANKRUPTCY: if you cannot pay, you are out; your assets go to the creditor or bank.
WINNING: last player left solvent wins.
NOTE: "Free Parking jackpot" and skipping auctions are HOUSE RULES, not official.`,

  labyrinth: `LABYRINTH (The aMAZEing Labyrinth) — slide the maze to reach your treasures.
PLAYERS 2-4 · ~20-30 min.
SETUP: fill the board with the movable maze tiles, leaving ONE spare tile. Scatter the treasure tiles into the maze. Deal each player a secret stack of treasure cards; each player starts a pawn in a corner.
ON YOUR TURN, two steps IN ORDER: 1) SHIFT the maze — push the spare tile into any marked arrow on the edge, sliding that whole row or column across; the tile that pops out the other side becomes your new spare for next time. (You may not immediately reverse the exact push the previous player just made.) 2) MOVE your pawn any distance along the connected open corridors (or stay put).
COLLECTING: you must reach the treasure that matches the TOP card of your secret stack; reaching it lets you turn that card over and start hunting the next one. You can also move other pawns/treasures around by sliding rows.
WINNING: be the first to collect ALL your treasures AND return your pawn to its starting corner.`,

  coup: `COUP — bluff your way to being the last player standing.
PLAYERS 2-6 · ~15 min.
SETUP: each player gets 2 coins and 2 secret CHARACTER cards (face down) = their two "influences". The characters are Duke, Assassin, Captain, Ambassador and Contessa.
ON YOUR TURN take ONE action: INCOME (take 1 coin), FOREIGN AID (take 2, unless blocked by a Duke), COUP (pay 7 to force a player to lose an influence — unblockable; if you start your turn with 10+ coins you MUST coup). Or a CHARACTER action: Duke=Tax (take 3), Assassin=Assassinate (pay 3, target loses an influence), Captain=Steal (take 2 from a player), Ambassador=Exchange (swap cards with the deck).
BLUFFING: you may claim ANY character whether or not you hold it. Others may CHALLENGE: if you cannot show the claimed card, you lose an influence; if you can, the challenger loses one (and you reshuffle that card). Certain actions can be BLOCKED by claiming the right card (e.g. Contessa blocks assassination, Duke blocks foreign aid, Captain/Ambassador block stealing) — blocks can also be challenged.
LOSING INFLUENCE: flip one of your cards face up. Lose both and you are out.
WINNING: last player with an influence wins.`,

  avalon: `THE RESISTANCE: AVALON — hidden-role deduction of good vs evil.
PLAYERS 5-10 · ~30 min.
TEAMS: loyal servants of Arthur (GOOD) versus minions of Mordred (EVIL). Evil players know each other. MERLIN (good) secretly knows who the evil players are — but if evil can identify Merlin at the end, evil wins. The ASSASSIN and other special roles add bluffing.
NIGHT SETUP: with eyes closed, the relevant players reveal themselves per the script (e.g. evil players see each other; Merlin sees evil; Percival sees Merlin).
QUESTS: the game is 5 quests. Each round the current LEADER proposes a team of a set size to go on the quest. ALL players VOTE (openly) to approve or reject that team; if rejected, leadership passes and a new team is proposed (5 rejections in a round = evil wins that quest).
THE QUEST: approved team members secretly play a SUCCESS or FAIL card. Good must play Success; evil may play Fail. Any Fail (some quests need two) fails the quest.
WINNING: GOOD wins by succeeding 3 quests — BUT then the Assassin gets one guess at who Merlin is; a correct guess steals the win for EVIL. EVIL wins by failing 3 quests, or by assassinating Merlin.`,

  munchkin: `MUNCHKIN — a comedic race to Level 10, with backstabbing.
PLAYERS 3-6 · ~60-120 min.
SETUP: everyone starts at Level 1 with a hand of Door and Treasure cards. You raise your level and your "combat strength" (level + equipment bonuses).
ON YOUR TURN: 1) KICK DOWN THE DOOR — flip the top Door card. If it is a MONSTER, you must fight it. 2) FIGHT: compare your total combat strength to the monster's; if yours is HIGHER you win, take the Treasure reward and GO UP A LEVEL (defeating a monster is the main way to level, and you can only reach Level 10 by killing a monster). If you cannot beat it, you may ask another player to HELP (sharing the loot), play one-shot items, or try to RUN AWAY (roll the die; fail and suffer "Bad Stuff"). 3) If the door was not a monster, either LOOT THE ROOM (take a face-down Door card) or play a monster from your hand.
OTHER PLAYERS: can (and will) play cards to BUFF the monster against you, or Wandering Monster cards, to stop you winning — and can be bribed to help.
RULES: equip only sensible items (class/race restrictions), hand limits apply, Curses hit instantly.
WINNING: first to reach LEVEL 10 (via a monster kill) wins.`,

  "small-world": `SMALL WORLD — conquer a map that is too small, then decline.
PLAYERS 2-5 · ~40-80 min.
SETUP: use the map side for your player count. Lay out the race + special-power combos in a column (each turn the top combos are available, the lower ones cost coins to skip to).
PICK A RACE: take a Race banner + Special Power combo (pay 1 victory coin onto each combo you skip over; collect any coins sitting on the one you take). You get a number of race tokens = the race number + power number.
ON YOUR TURN: 1) CONQUER regions — to take a region you need 2 tokens plus 1 per enemy token/mountain/encampment there (a final conquest can be attempted with a die roll bonus). Redeploy leftover tokens among your regions. 2) SCORE: collect 1 victory coin per region you occupy (plus any race/power bonuses).
DECLINE: your race will run out of steam. On a later turn instead of conquering you put your race "IN DECLINE" (flip tokens), then next turn pick a NEW active race and keep scoring from BOTH your declining race's regions and your new one.
WINNING: play the set number of turns; most VICTORY COINS wins.`,

  quacks: `QUACKS OF QUEDLINBURG — a push-your-luck bag-building game.
PLAYERS 2-4 · ~45 min · played over 9 rounds.
SETUP: each player has a cauldron board and a bag with the same starting ingredient chips (mostly white "cherry bomb" chips plus a few others).
BREWING (the main phase): simultaneously, players DRAW chips one at a time from their bag and place them on the cauldron's spiral, each chip moving the "drop" forward by the number on it. You may STOP whenever you like and bank your position — OR keep drawing to get further along the track (more points and money). THE RISK: the WHITE cherry-bomb chips add up — if the total value of white chips drawn exceeds 7, your pot EXPLODES, and you then get EITHER the victory points OR the money for your position, not both.
AFTER BREWING: in reverse score order, players take a bonus (the die), then SPEND the money earned to BUY new, better ingredient chips (blue, red, green, etc., each with its own effect) to add to their bag — this is the "building" — and score VICTORY POINTS for their position.
RAT TAILS: trailing players get a catch-up start each round.
WINNING: after round 9, most victory points wins.`,

  scrabble: `SCRABBLE — make interlocking words for points.
PLAYERS 2-4 · ~45-90 min.
SETUP: each player draws 7 lettered tiles onto their rack (tiles have point values; blanks are wild but score 0). Decide who starts.
ON YOUR TURN do ONE of: 1) PLAY a word — place tiles to form a word reading left-to-right or top-to-bottom. The FIRST word must cross the centre star. Every later word must connect to existing tiles and all new cross-words formed must also be valid. Score the turn, then draw back up to 7 tiles. 2) EXCHANGE tiles (swap some for new ones; costs your turn; only if 7+ tiles remain in the bag). 3) PASS.
SCORING: sum the tile values, applying board PREMIUM squares used THIS turn — Double/Triple LETTER multiply that tile; Double/Triple WORD multiply the whole word (word premiums apply after letter premiums). Using all 7 tiles in one turn ("bingo") scores a 50-point bonus.
CHALLENGES: a player may challenge a word's validity; the dictionary decides, and the loser of the challenge is penalised (rules vary).
GAME END: when the bag is empty and one player uses all their tiles (or the game is blocked). Subtract unplayed tiles; the player who went out adds opponents' leftovers. Most points wins.`,

  "men-at-work": `MEN AT WORK — a dexterity stacking game on a building site.
PLAYERS 2-5 · ~40 min.
SETUP: assemble the base/support. You have girders (beams), bricks/blocks, and little worker figures, plus a deck of challenge cards and "safety certificate" tokens.
ON YOUR TURN: draw/consult the top CHALLENGE card, which tells you exactly what to add to the structure and where (e.g. "place a worker on the end of a girder", "add a girder supported only by a worker's hands"). You must place that piece following the placement rules — using one hand, balancing it on the growing, wobbly structure.
IF SOMETHING FALLS: if any piece falls while you build (or you break a placement rule), you take a SAFETY VIOLATION: you lose/gain a safety certificate accordingly (a fallen WORKER is worse than a fallen material — a fallen worker goes to the "hospital"). Fallen materials are generally removed from play.
WINNING: you are trying to AVOID accidents. The game ends when the pieces run out (or too many workers are hospitalised); the player with the MOST safety certificates (fewest disasters) wins. Precise certificate numbers are on the rulebook in the box.`,

  "boss-monster": `BOSS MONSTER — build a dungeon to destroy heroes (a retro card game).
PLAYERS 2-4 · ~20-40 min.
SETUP: each player takes a BOSS card and a starting hand; you are the video-game villain luring heroes to their doom. Heroes are drawn into "town".
AIM: be the first Boss to collect 10 SOULS (from killed heroes). But beware: if a hero survives your whole dungeon and reaches your Boss room, it WOUNDS you — 5 wounds and you are out.
EACH TURN (rounds have phases): 1) heroes are revealed in town, each attracted to a type of TREASURE (sword, magic, holy, gold). 2) BUILD — each player may lay ONE room card to the right end of their dungeon (room types: MONSTER rooms deal damage; TRAP rooms deal damage/effects; you can also upgrade rooms by building advanced rooms over basic ones of the same type). 3) BAIT — heroes walk toward whichever player's dungeon offers the most of their desired treasure. 4) ADVENTURE — lured heroes walk through that dungeon room by room taking damage; if the total damage kills them, you collect their SOUL; if they survive to the end, they wound that Boss.
SPELLS: play instantly to mess with opponents or help your dungeon.
WINNING: first Boss to 10 souls wins; being wounded 5 times eliminates you.`,

  zombies: `ZOMBIES!!! — fight through a zombie-infested town.
PLAYERS 2-6 · ~60-90 min.
SETUP: start on the central town square tile. Each player has a figure, 3 life (bullet) tokens and 3 life points, plus a hand of event cards.
ON YOUR TURN: 1) place the next MAP tile (expanding the town), adding the zombies, bullets and health shown on it. 2) optionally play an EVENT card. 3) MOVE your figure up to your movement allowance. 4) COMBAT: when you move onto a space with a zombie you must fight it — roll a die; 4+ kills the zombie (you may spend bullet tokens to add +1 each to the roll). If you roll low and run out of bullets you LOSE A LIFE and are sent back to the town square (lose all 3 lives and, by the standard rule, you drop half your kills/cards and restart).
CARDS/ITEMS: pick up health and bullets from tiles; event cards help you or hinder rivals.
TWO WAYS TO WIN: 1) be the first to kill 25 ZOMBIES, OR 2) be the first to reach the HELIPAD tile (once it appears in the deck) and escape. Either wins the game.`,

  "pirates-cove": `PIRATE'S COVE — rival pirate captains chasing treasure and glory.
PLAYERS 3-5 · ~90 min · played over 12 months (rounds).
SETUP: each player has a ship with upgrade tracks (sails, cannons, hull, crew) and a home island. There are famous spots on the board: treasure islands, Pirate's Cove, and legendary ships (and the Royal Navy / Legendary Pirate as big threats).
EACH MONTH: 1) secretly PLAN where to sail (choose one of six island locations). 2) reveal destinations and move. 3) if two or more pirates arrive at the SAME island (and want to fight), they BATTLE: roll dice influenced by your cannon/sail/hull ratings, dealing damage to masts; the loser flees (or sinks) and the winner can plunder. 4) at islands with no fight, you gain that island's benefit: buy UPGRADES (cannons, sails, hull, crew), bury/collect TREASURE and gold at Treasure Island, repair at Pirate's Cove, or take on a Legendary Ship for big rewards.
FAME: you score FAME points for winning battles, controlling treasure, and defeating legendary foes.
WINNING: first pirate to reach the target FAME (commonly 17 glory/fame points) wins. Exact values are in the box.`,

  london: `THE LONDON BOARD GAME (Martin Wallace) — rebuild the city with cards.
PLAYERS 2-4 · ~45-60 min.
AIM: develop London across the eras for the most points, while keeping POVERTY under control.
YOUR HAND: cards show London buildings/institutions in colour suits.
ON YOUR TURN do ONE of four actions: 1) PLAY cards — lay one or more cards face up into your own "city" stacks (you may need to DISCARD a card to play into an area). 2) RUN YOUR CITY — activate all your played cards for their effects: gain money, victory points, or draw cards; activating generates POVERTY (poverty markers), and running the city "flips" used cards (they must be rebuilt to use again). 3) TAKE a card from the central display (or draw) and take the money/"borough" available. 4) BUILD A BOROUGH — take land to expand (needed to play more cards; costs money).
LOANS: you can borrow money (worth negative points at the end).
POVERTY: at game end (and when running your city) poverty is compared between players; whoever has the MOST poverty loses points for it.
WINNING: after the deck runs out and a final run, score victory points from cards minus loans and poverty penalties. Most points wins.`,

  chess: `CHESS — checkmate the opponent's king.
PLAYERS 2 · ~30-90 min (untimed can be any length).
SETUP: 8x8 board, light square in each player's bottom-right. White's back rank from the left: rook, knight, bishop, queen, king, bishop, knight, rook (the queen starts on her own colour); pawns on the second rank. White moves first, then players alternate.
HOW PIECES MOVE: Pawn = forward one (or two from its start), captures one square diagonally. Rook = any distance straight. Bishop = any distance diagonally. Queen = any distance straight or diagonal. Knight = an "L" (2+1), the only piece that jumps. King = one square any direction.
SPECIAL MOVES: CASTLING (king and rook move together, if neither has moved, the squares between are empty, and the king isn't moving through/into check); EN PASSANT (a pawn that just advanced two can be captured as if it moved one, immediately); PROMOTION (a pawn reaching the far rank becomes any piece, usually a queen).
CHECK/CHECKMATE: if your king is attacked ("check") you must get out of it. If you cannot, it is CHECKMATE and you lose.
DRAWS: stalemate (no legal move but not in check), insufficient material, threefold repetition, or the 50-move rule.`,

  draughts: `DRAUGHTS (Checkers) — capture all the opponent's pieces.
PLAYERS 2 · ~20-40 min · on an 8x8 board (12 pieces each), playing only on the dark squares. (The international game uses a 10x10 board with 20 pieces each.)
SETUP: each player's 12 pieces fill the dark squares of their first three rows. Darker side moves first (conventions vary).
MOVING: a normal piece moves one square DIAGONALLY FORWARD to an empty dark square.
CAPTURING: if an opponent's piece sits diagonally adjacent with an empty square just beyond, you JUMP over it, removing it. Captures can CHAIN (multiple jumps in one turn). In most rule sets capturing is COMPULSORY (and in some, you must take the maximum capture available).
KINGING: a piece that reaches the far back row becomes a KING (crowned with a second piece). A king may move and capture diagonally BOTH forwards and backwards.
WINNING: you win by capturing all your opponent's pieces OR leaving them with no legal move. If neither can force a win it is a draw.
NOTE: agree the variant (English draughts vs international) before starting, as board size and some capture rules differ.`,

  backgammon: `BACKGAMMON — race all your checkers home and bear them off.
PLAYERS 2 · ~20-40 min.
SETUP: each player has 15 checkers in the standard starting layout across the 24 points, moving in OPPOSITE directions around the board toward their own "home" (inner) board.
ON YOUR TURN: roll two dice and move checkers that many points toward home — one checker the sum, or two checkers (one per die). Rolling DOUBLES lets you make that move FOUR times. You must use both dice if legally possible.
HITTING: a point held by a SINGLE enemy checker (a "blot") can be landed on — that checker is HIT, put on the bar, and must re-enter in your opponent's home board before they do anything else. A point with TWO+ enemy checkers is blocked.
BEARING OFF: once ALL your checkers are in your home board, you remove them according to the dice. First to bear off all 15 wins.
THE DOUBLING CUBE: either player may, before their roll, offer to DOUBLE the stakes; the opponent either accepts (and takes the cube) or forfeits the current game. This is the game's famous strategic/gambling element.
WINNING: first to bear off all checkers wins (a "gammon" or "backgammon" scores extra).`,

  pandemic: `PANDEMIC — a fully CO-OPERATIVE game: all players win or lose together.
PLAYERS 2-4 · ~45 min.
AIM: as a team of specialists, discover CURES for all FOUR diseases before they spread out of control. You win together or lose together.
SETUP: place research station in Atlanta, seed initial infections, give each player a unique ROLE with a special ability and a hand of cards.
ON YOUR TURN: take 4 ACTIONS (any mix): move between cities, TREAT a disease (remove 1 cube, or all of a cured disease), BUILD a research station, SHARE a city card with another player in the same city, or DISCOVER A CURE (at a research station, discard 5 city cards of one colour). Then DRAW 2 player cards — EPIDEMIC cards ramp up infection and reshuffle discarded infections back on top. Then DRAW infection cards and add disease cubes.
OUTBREAKS: if a city would get a 4th cube of a colour, it OUTBREAKS, spreading one cube to each connected city (which can chain).
YOU ALL LOSE IF: too many outbreaks occur, any disease's cubes run out, or the player deck runs out. You WIN the moment all four diseases are CURED.`,

  "power-grid": `POWER GRID — build a network and power the most cities.
PLAYERS 2-6 · ~120 min.
AIM: own the power plants and resources to supply electricity to the most cities.
EACH ROUND has 5 phases in order: 1) DETERMINE ORDER by current network size. 2) AUCTION POWER PLANTS — in player order, nominate a plant from the current market and auction it; each player may buy at most one plant per round, discarding an old one if they would hold more than three. 3) BUY RESOURCES — in REVERSE order, buy the coal/oil/garbage/uranium your plants burn (prices rise as supply drops, so going later costs more). 4) BUILD — in REVERSE order, connect to new CITIES on the map by paying the city's connection cost plus the wires between; cities get more expensive as more players connect (Step 1 limits you to one player per city; later Steps allow sharing).
5) BUREAUCRACY — POWER your cities: for each plant you choose to run, spend its resources to power up to its capacity; earn money based on how many cities you actually powered. Then refill the plant market and resources.
GAME END: triggered when a player connects a set number of cities (depends on player count). Whoever can actually POWER the most cities that final round wins (money breaks ties).`,

  ludwig: `CASTLES OF MAD KING LUDWIG — build an eccentric castle room by room.
PLAYERS 1-4 · ~90 min.
AIM: score the most points by building a castle from room tiles, arranging them cleverly and completing room types and the King's bonus goals.
THE MARKET (the clever bit): each round ONE player is the MASTER BUILDER. They take the pool of room tiles and set a PRICE on each of the market's slots (cheap to expensive). Then every OTHER player, in turn, buys ONE room by paying that price TO THE MASTER BUILDER (so pricing is a bluffing tension — set prices too low and rivals get bargains from your money; too high and nobody buys and you earn nothing). The master builder then buys last, paying the BANK.
BUILDING: add your bought room to your castle adjacent to an existing room, matching DOORWAYS. Completing a room (all its doorways connected to other rooms) scores it and triggers its bonus effect; different room TYPES (colours) score in different ways.
KING'S FAVORS / BONUS CARDS: public goals give extra points for having the most of certain room types.
WINNING: when the tiles run out, total up room points + completed-type bonuses + King's favors. Most points wins.`,

  lotr: `LORD OF THE RINGS (Reiner Knizia co-op) — carry the Ring to Mount Doom together.
PLAYERS 2-5 · ~60-120 min · fully CO-OPERATIVE (you all win or lose together).
AIM: the hobbits work as a team to get the Ring-bearer (Frodo) to Mount Doom before Sauron catches him. Sauron's token advances up a corruption track toward the Ring-bearer's token; if Sauron ever reaches the Ring-bearer, everyone loses.
STRUCTURE: the journey runs across several SCENARIO BOARDS (Moria, Helm's Deep, Shelob's Lair, Mordor). On each board players spend the resources/EVENT cards in their hands to progress along ACTIVITY tracks (friendship, fighting, hiding, travelling) before the "corruption line" catches up.
ON YOUR TURN: move the Ring-bearer along the master line (which reveals event tiles that help or hurt), then play cards to advance the activity tracks on the current board. Reach the end of the board's tracks to move on; fail and the Ring-bearer takes corruption.
THE RING: in a crisis Frodo can put on the Ring to escape danger — but doing so advances Sauron.
WINNING: survive all the boards and destroy the Ring in Mount Doom = everyone wins. Sauron catching the Ring-bearer = everyone loses.`,

  "merchants-marauders": `MERCHANTS & MARAUDERS — trade or turn pirate in the Caribbean.
PLAYERS 2-4 · ~150-180 min (a long epic).
AIM: be the first to earn enough GLORY points — by trading, completing missions, winning sea battles, hunting rumoured treasure, or becoming a feared pirate.
YOUR CAPTAIN & SHIP: each player has a captain (with stats) and starts with a small ship; you can buy bigger ships (sloop, fluyt, frigate, galleon) and upgrade cannons, hull and crew.
EACH TURN (phases): 1) UPKEEP/rumours. 2) SAIL between sea zones (risking storms and encounters). 3) at a PORT you may buy/sell trade goods (the heart of honest play — buy cheap commodities in one port, sell dear in another), repair, recruit crew, buy upgrades, take missions, or spread/gather RUMOURS. 4) you can CHOOSE to attack other ships (players or NPC merchants/the Navy): combat is resolved with dice modified by your cannons, crew and captain skills, boarding for loot.
NOTORIETY: plundering makes you WANTED — bounty hunters and the Navy come after you, but piracy pays big and famous captures earn glory.
GLORY: earn glory points from trade profits banked, missions, defeating notable foes and treasure.
WINNING: first to the target GLORY (commonly 10) wins.`,

  sapiens: `SAPIENS — lead a prehistoric clan to survive and expand.
PLAYERS 2-4 · ~60 min.
AIM: as rival early-human tribes, settle the most favourable territory and develop faster than the others to score the most points by game end.
BROAD FLOW: the board represents a prehistoric landscape of regions with different resources and terrain. Over a series of turns you EXPLORE and MIGRATE your people across the map, SETTLE regions, and gather the resources those regions provide, developing your tribe. Positioning matters — the better land is contested, and you plan your moves to claim resource-rich areas before rivals.
SCORING: you earn points for the territory you control and the development/resources you accumulate.
WINNING: the tribe with the most points at the end wins.
NOTE: this is a less common title and its exact turn structure, actions and scoring values vary by the specific edition on the shelf — for precise rules (action counts, scoring numbers) check the rulebook in the box. The core to tell players: migrate and settle good land, gather resources, outdevelop your rivals.`,

  "rallyman-gt": `RALLYMAN GT — a press-your-luck motor-racing game.
PLAYERS 1-6 · ~45-60 min.
AIM: complete the set number of laps and cross the line first (or set the best time in time-trial play).
THE DICE ENGINE: your speed is set by GEAR dice (gears 1-6). Each turn you choose how far to push: play gear dice in sequence to move your car along the track spaces, generally going UP a gear to go faster or DOWN to slow for a corner. Higher gears cover more ground but add RISK.
THE RISK: as you push, you also roll WARNING dice (and gear dice can show warning symbols). Accumulate too many warning/skull results and you SPIN OUT or stall — losing your turn's progress, or worse. Corners have speed limits (a maximum gear you can enter them in); overcook a bend and you crash.
BRAKING/CORNERS: you must drop gears appropriately before tight corners; good drivers brake late but safely.
TURN ORDER: generally the car furthest back (or by track position) acts, so trailing cars can react.
WINNING: first to finish all laps wins. Exact gear/warning-die rules and track-specific limits are in the rulebook — check the box for the precise dice symbols.`,

  junta: `JUNTA: VIVA EL PRESIDENTE! — comedic banana-republic politics.
PLAYERS 3-6 · ~60 min · a faster, card/area game reworking of the classic Junta.
AIM: you are corrupt ministers in the Republic of Los Bananas. Grab as much of the foreign-aid money as you can and stash it safely in your Swiss bank account — the player with the most money SAFELY BANKED at the end wins (money on the table can be lost).
BROAD FLOW each round: a budget of foreign AID arrives and El Presidente decides how to divvy it up among the ministers (favouring friends, snubbing enemies). Ministers manoeuvre for position, deploy their influence/units around the city locations, and try to funnel money to themselves and move it to the bank.
COUPS & VIOLENCE: unhappy ministers can launch a COUP — a fight over control of the city's locations (resolved by the units/cards players commit) — and ASSASSINATIONS let you remove rivals. Surviving the chaos while your money reaches the bank is the trick.
WINNING: when the game ends, the player with the most money BANKED (not just held) wins — so timing your transfers before a coup or assassination hits is everything.
NOTE: it is a chaotic, negotiation-heavy party-strategy game; exact money and unit values are in the box.`,
};

// Return the curated sheet for a game id, or null if we don't have one.
export function rulesFor(id: string): string | null {
  if (!id) return null;
  return RULES[id] ?? null;
}
