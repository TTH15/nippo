// 端末の回転センサーの代用。撮る向きに合わせて車のまわりを回り、ずれと傾きを足す。本体の判定コードはそのまま使う。
export type Aim = "ok" | "yaw" | "tilt" | "level";
let aim: Aim = "ok";
export const setAim = (value: Aim) => { aim = value; };
export const getAim = () => aim;
type M = number[][];
const rad = Math.PI / 180;
const mul = (a: M, b: M): M => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j]));
const rot = (axis: "x" | "z", d: number): M => { const c = Math.cos(d * rad), s = Math.sin(d * rad); return axis === "x" ? [[1, 0, 0], [0, c, -s], [0, s, c]] : [[c, -s, 0], [s, c, 0], [0, 0, 1]]; };
const pose = ([heading, pitch, roll]: number[]) => mul(mul(rot("z", heading), rot("x", 90 + pitch)), rot("z", roll));
const HEADING: Record<string, number> = { front: 0, right: -90, rear: -180, left: -270 };

/** angle: いま撮る向き。20msごとに端末座標の重力(g)と回転(度/秒)を渡す。 */
export function playMotion(angle: () => string, listener: (sample: { gravity: number[]; rate: number[]; at: number }) => void) {
  const start = angle(), at0 = performance.now();
  let now = [HEADING[start] ?? 0, 0, 0], at = at0;
  const id = setInterval(() => {
    const target = angle(), side = target === "right" || target === "left";
    const goal = [(HEADING[target] ?? now[0]) + (side && aim === "yaw" ? 28 : 0), side && aim === "tilt" ? -26 : 0, side ? 90 + (aim === "level" ? 14 : 0) : 0];
    for (const end = performance.now(); at + 20 <= end; at += 20) {
      const next = now.map((v, i) => v + Math.max(-6, Math.min(6, goal[i] - v))), a = pose(now), b = pose(next), d = mul(a[0].map((_, c) => a.map(r => r[c])), b);
      // 本体は前後の平均で積むので、同じ回転を区間の両端で渡す
      const rate = [d[2][1] - d[1][2], d[0][2] - d[2][0], d[1][0] - d[0][1]].map(v => v / 2 * 50 / rad), g = (m: M) => m[2].map(v => -v);
      listener({ gravity: g(a), rate, at: at / 1000 + 1e-6 }); listener({ gravity: g(b), rate, at: at / 1000 + .02 });
      now = next;
    }
  }, 20);
  return () => clearInterval(id);
}
