// 🎲 Drawings shared by /dicegames and the printable zine (/dicegames-zine):
// a hand-drawn-feeling die in perspective, and the QR on the zine's back.
import { DICE_GAMES_QR } from "@/lib/diceGames";

// pip positions on a face, 0–1
const PIPS: Record<number, [number, number][]> = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.25, 0.25], [0.5, 0.5], [0.75, 0.75]],
  4: [[0.27, 0.27], [0.73, 0.27], [0.27, 0.73], [0.73, 0.73]],
  5: [[0.25, 0.25], [0.75, 0.25], [0.5, 0.5], [0.25, 0.75], [0.75, 0.75]],
  6: [[0.27, 0.22], [0.73, 0.22], [0.27, 0.5], [0.73, 0.5], [0.27, 0.78], [0.73, 0.78]],
};

// The three visible faces of a cube: front (n), top, right. Each face is a
// parallelogram; pips are placed in face space and mapped onto it.
type P = [number, number];
const face = (o: P, u: P, v: P) => (x: number, y: number): P => [o[0] + u[0] * x + v[0] * y, o[1] + u[1] * x + v[1] * y];

export function Die3D({
  n,
  top = 1,
  side = 2,
  size = 40,
  tilt = 0,
  color = "currentColor",
  paper = "#fff",
}: {
  n: number;
  top?: number;
  side?: number;
  size?: number;
  tilt?: number;
  color?: string;
  paper?: string;
}) {
  // front face square 60, depth offset (22, -16)
  const F = face([10, 34], [60, 0], [0, 60]);
  const T = face([10, 34], [22, -16], [60, 0]); // top: from front-top-left, depth then width
  const R = face([70, 34], [22, -16], [0, 60]); // right: from front-top-right, depth then height
  const poly = (f: (x: number, y: number) => P) => [f(0, 0), f(1, 0), f(1, 1), f(0, 1)].map((p) => p.join(",")).join(" ");
  // pips on top/right faces: x = along depth, y = along width/height
  const pips = (f: (x: number, y: number) => P, k: number, r: number, swap = false) =>
    (PIPS[k] || []).map(([x, y], i) => {
      const [cx, cy] = swap ? f(y, x) : f(x, y);
      return <ellipse key={i} cx={cx} cy={cy} rx={r} ry={r * 0.8} fill={color} />;
    });
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" style={{ transform: tilt ? `rotate(${tilt}deg)` : undefined, flexShrink: 0 }} aria-hidden>
      <g stroke={color} strokeWidth={4.5} strokeLinejoin="round" fill={paper}>
        <polygon points={poly(T)} />
        <polygon points={poly(R)} />
        <polygon points={poly(F)} />
      </g>
      {(PIPS[n] || []).map(([x, y], i) => {
        const [cx, cy] = F(x, y);
        return <circle key={i} cx={cx} cy={cy} r={6} fill={color} />;
      })}
      {pips(T, top, 3.6, true)}
      {pips(R, side, 3.6)}
    </svg>
  );
}

export function DiceGamesQR({ size = 120, color = "#000" }: { size?: number; color?: string }) {
  const n = DICE_GAMES_QR.length;
  const q = 4; // quiet zone
  const cells: JSX.Element[] = [];
  DICE_GAMES_QR.forEach((row, r) =>
    row.split("").forEach((b, c) => {
      if (b === "1") cells.push(<rect key={`${r}-${c}`} x={c + q} y={r + q} width={1.02} height={1.02} />);
    }),
  );
  return (
    <svg width={size} height={size} viewBox={`0 0 ${n + q * 2} ${n + q * 2}`} shapeRendering="crispEdges" aria-label="QR code to nodice.bar/dicegames">
      <rect width="100%" height="100%" fill="#fff" />
      <g fill={color}>{cells}</g>
    </svg>
  );
}
