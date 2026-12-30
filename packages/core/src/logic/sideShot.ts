// 側面写真を真横から撮れているかの判定。端末の回転と重力だけを使い、写真は見ない。
// 「前」を撮ったときの向きを基準に、車のまわりを90度回り込んだかを測る。
// 方位磁石は車体の鉄で狂うため使わない。
export type SideAngle = "left" | "right";
type Vec = readonly [number, number, number];
/** 端末座標（x=右、y=上、z=画面の手前）。gravity は下向き、rate は rad/s、at は秒。 */
export type MotionSample = { gravity: Vec; rate: Vec; at: number };
export type SideCheck =
  | { ok: true }
  /** turn: 撮る人が車に向かって動く方向 */
  | { ok: false; reason: "front" | "level" | "tilt" | "yaw" | "wrong-side"; turn?: "left" | "right" };

export const SIDE_LIMITS = { yaw: 12, level: 8, tilt: 15, slack: 4, gapSec: 0.5 };

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a: Vec, b: Vec, k: number): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const unit = (a: Vec): Vec | null => { const n = Math.sqrt(dot(a, a)); return Number.isFinite(n) && n > 1e-6 ? [a[0] / n, a[1] / n, a[2] / n] : null; };
const deg = (rad: number) => rad * 180 / Math.PI;
const wrap = (value: number) => ((value + 180) % 360 + 360) % 360 - 180;
const LENS: Vec = [0, 0, -1];

export class SideShotTracker {
  private up: Vec | null = null;
  /** 地面に固定した水平の向きを、端末座標で持ち続ける */
  private north: Vec | null = null;
  private last: MotionSample | null = null;
  private front: number | null = null;
  private passed = false;

  push(sample: MotionSample) {
    const up = unit([-sample.gravity[0], -sample.gravity[1], -sample.gravity[2]]);
    if (!up || !sample.rate.every(Number.isFinite)) return;
    const dt = this.last ? sample.at - this.last.at : 0;
    if (this.last && (dt < 0 || dt > SIDE_LIMITS.gapSec)) this.reset(); // 途切れた間の回転は分からない
    if (this.north && this.last) {
      const rate: Vec = [(sample.rate[0] + this.last.rate[0]) / 2, (sample.rate[1] + this.last.rate[1]) / 2, (sample.rate[2] + this.last.rate[2]) / 2];
      const axis = unit(rate), turn = -Math.sqrt(dot(rate, rate)) * dt; // 端末が回った分だけ、地面の向きは逆へ回る
      if (axis) {
        const n = this.north, c = Math.cos(turn);
        this.north = add(add([n[0] * c, n[1] * c, n[2] * c], cross(axis, n), Math.sin(turn)), axis, dot(axis, n) * (1 - c));
      }
    }
    const flat = this.north && unit(add(this.north, up, -dot(this.north, up)));
    this.north = flat || unit(cross(up, Math.abs(up[0]) < .8 ? [1, 0, 0] : [0, 1, 0]));
    this.up = up; this.last = sample;
  }
  reset() { this.north = null; this.last = null; this.up = null; this.front = null; this.passed = false; }

  /** レンズが向く水平の角度（上から見て反時計回り） */
  private heading() {
    if (!this.up || !this.north) return null;
    const lens = unit(add(LENS, this.up, -dot(LENS, this.up)));
    return lens && deg(Math.atan2(dot(this.up, cross(this.north, lens)), dot(this.north, lens)));
  }
  /** 前の写真を撮った瞬間に呼ぶ */
  markFront() { this.front = this.heading(); this.passed = false; }

  /** frontTaken: 前の写真がもうあるか。あるのに基準が無い（中断した・撮り直しだけ）ときは、傾きだけ見る。 */
  check(side: SideAngle, frontTaken: boolean): SideCheck {
    if (!this.up) return { ok: true };
    const slack = this.passed ? SIDE_LIMITS.slack : 0; // 境目でシャッターがちらつかないように
    const result = this.judge(side, frontTaken, slack);
    this.passed = result.ok;
    return result;
  }
  private judge(side: SideAngle, frontTaken: boolean, slack: number): SideCheck {
    const up = this.up!;
    if (this.front === null && !frontTaken) return { ok: false, reason: "front" };
    if (Math.abs(deg(Math.asin(Math.max(-1, Math.min(1, dot(LENS, up)))))) > SIDE_LIMITS.tilt + slack) return { ok: false, reason: "tilt" };
    const roll = deg(Math.atan2(up[0], up[1]));
    if (Math.abs(roll - Math.round(roll / 90) * 90) > SIDE_LIMITS.level + slack) return { ok: false, reason: "level" };
    const heading = this.heading();
    if (this.front === null || heading === null) return { ok: true };
    // 前から車の右側へ回ると、上から見て時計回りに90度
    const off = wrap(heading - this.front - (side === "right" ? -90 : 90));
    if (Math.abs(off) <= SIDE_LIMITS.yaw + slack) return { ok: true };
    if (Math.abs(off) > 120) return { ok: false, reason: "wrong-side" };
    return { ok: false, reason: "yaw", turn: off > 0 ? "left" : "right" };
  }
}

export function sideCheckMessage(check: SideCheck, side: SideAngle) {
  if (check.ok) return null;
  if (check.reason === "front") return "先に車の前を撮る";
  if (check.reason === "level") return "スマホを水平に";
  if (check.reason === "tilt") return "スマホを車にまっすぐ向ける";
  if (check.reason === "wrong-side") return `車の${side === "right" ? "右" : "左"}側へ`;
  return `${check.turn === "left" ? "左" : "右"}へ動いて真横から`;
}
