// 🎲 DICE GAMES — the six games from the founder's mini zine (6 Dec 2026),
// rebranded from Plonk to No Dice. ONE source for both the /dicegames page
// and the printable A4 zine at /dicegames-zine, so the two never disagree.
// Wording follows the original zine, tidied: they/their for the player, the
// 3 OR MORE scores made consistent (3 / 6 / 12), and ACES given its ending.

export type Block = { lead?: string; text: string };
export type DiceGame = {
  slug: string;
  title: string;
  faces: [number, number]; // the two dice drawn beside the title
  need: string; // one line: players + dice
  blocks: Block[];
};

export const DICE_GAMES: DiceGame[] = [
  {
    slug: "ship-captain-crew",
    title: "Ship, Captain, Crew",
    faces: [6, 5],
    need: "2+ players · 5 dice",
    blocks: [
      {
        lead: "Objective",
        text: "Roll a Ship (6), a Captain (5) and a Crew (4), plus the highest score you can on the other two dice — the Cargo. The catch? You must roll the 6, 5 and 4 in that order. After all, you can’t have a Captain without a Ship, or a Crew without a Captain!",
      },
      {
        lead: "Play",
        text: "Each player gets three rolls to get their Ship and Crew together. Roll all five dice. Roll a 6 and you can keep it — but you can only keep a 5 once you have the 6, and a 4 once you have the 6 and 5. Use your next rolls to get the rest. If, by the end of the third roll, you have 6-5-4, add up the other two dice for your Cargo score. No 6-5-4? You score nothing.",
      },
      {
        lead: "Example",
        text: "Roll 6-3-1-1-4: keep the 6, but not the 4 — there’s no 5 yet. Re-roll the other four and get 5-4-2-2: keep the 5 and 4. Now choose whether to re-roll the 2-2 — a Cargo of 4 isn’t much, so it might be wise to go for more.",
      },
    ],
  },
  {
    slug: "aces",
    title: "Aces",
    faces: [1, 2],
    need: "3+ players · 5 dice",
    blocks: [
      { lead: "Play", text: "The first player rolls all 5 dice at once. Any 1s go in the middle and are out of the game. Any 2s are passed to the player on their left, and any 5s to the player on their right." },
      { text: "They keep rolling the dice they have left until they’ve either given them all away or fail to roll a 1, 2 or 5. Then they pass their remaining dice to the player on their left, who takes their turn and rolls however many dice they have." },
      { lead: "Winning", text: "The first player to get rid of all their dice wins." },
    ],
  },
  {
    slug: "mafia",
    title: "Mafia",
    faces: [6, 1],
    need: "2+ players · 5 dice each",
    blocks: [
      { text: "Each player needs 5 dice of their own. It’s an easy-peasy dice game — and super quick, depending on how many rounds you play." },
      { lead: "Objective", text: "Be the first player to lose all your dice!" },
      { lead: "Play", text: "The first player rolls their dice, passes any 6s to the player on their left and takes any dice showing a 1 out of the game. Play moves to the player on the left, and carries on this way until one player has no dice left — and wins the game!" },
    ],
  },
  {
    slug: "21",
    title: "21",
    faces: [3, 4],
    need: "2+ players · 1 die",
    blocks: [
      { text: "A simple dice version of the card game — Blackjack in the USA, Pontoon in the UK, Vingt-et-un in France — played with a single die." },
      { lead: "Play", text: "Taking turns, each player aims to score 21, or as near as they can, by rolling the die as many times as they like and adding up the numbers. Go over 21 and you’re bust and out of the game. Once everyone has had a turn, the player nearest 21 wins. A tie? Play it off." },
      { lead: "Variations", text: "Use two dice to speed things up, dropping one once you reach 14 or more. Or play to 36 instead of 21." },
    ],
  },
  {
    slug: "plus-and-minus",
    title: "+ & −",
    faces: [6, 2],
    need: "2+ players · 5 dice · a pen",
    blocks: [
      { text: "Use a pen and the inside of this booklet for scoring!" },
      { lead: "Play", text: "Each player gets four rolls in a row on their turn. Roll 1: add up the two highest dice and set them aside, then roll the other three. Roll 2: take the lowest die, set it aside and subtract it. Roll 3: roll the last two dice, set the higher one aside and add it. Roll 4: roll the last die and subtract it to make your total. Then pass the dice to the left." },
      { lead: "Example", text: "Roll 6-4-2-4-1: keep 6-4 for 10. Roll 3-2-1: keep the 1, 10 − 1 = 9. Roll 4-2: keep the 4, 9 + 4 = 13. Roll 6: 13 − 6 = a final score of 7." },
      { text: "Play as many rounds as you like." },
    ],
  },
  {
    slug: "3-or-more",
    title: "3 or More",
    faces: [3, 3],
    need: "2+ players · 5 dice · a pen",
    blocks: [
      { lead: "Objective", text: "Have the highest score at the end of ten rounds." },
      { lead: "Play", text: "Take turns rolling all 5 dice. The goal is to roll at least 3 of a kind." },
      { text: "No matches? You score 0 and your turn is over. 3, 4 or 5 of a kind? Score 3 points for 3 of a kind, 6 for 4 of a kind or 12 for 5 of a kind, and pass the dice on." },
      { text: "Just 2 of a kind? Keep the pair and re-roll the other three dice once. Still no 3 of a kind? You score 0." },
      { lead: "Winning", text: "Whoever has the highest score after ten rounds wins." },
    ],
  },
];

// Dice runs like 6-5-4 must never break across a line ("5-4-2-" / "2"):
// a non-breaking hyphen between digits.
export const keepRuns = (t: string) => t.replace(/(\d)-(?=\d)/g, "$1\u2011");

// https://nodice.bar/dicegames — QR v3-Q (made with segno), printed on the
// back of the zine
export const DICE_GAMES_QR: string[] = [
  "11111110010110110000001111111",
  "10000010010001001001001000001",
  "10111010100010100100101011101",
  "10111010010011001010001011101",
  "10111010110010001010001011101",
  "10000010100000111111001000001",
  "11111110101010101010101111111",
  "00000000011010100111100000000",
  "01001010100101010010110110100",
  "11101100101101110110001111111",
  "10101011001000010100110010101",
  "01010101000101001110110100011",
  "00100010101000110100100101001",
  "11000100001000010010001010111",
  "00110110101000110100001010001",
  "10011101101111010101101101001",
  "10110111110001010010110000000",
  "10010101010010101010001110001",
  "00111010000101101000100001101",
  "00101001011000000110000111011",
  "11000010000010110101111111011",
  "00000000110110111111100010101",
  "11111110011101011011101010001",
  "10000010001101100001100011010",
  "10111010110101011001111110000",
  "10111010000001000010000100110",
  "10111010001011110111110000011",
  "10000010111001011110101101011",
  "11111110001001000110111011010"
];
