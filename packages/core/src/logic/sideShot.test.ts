import { describe, expect, it } from "vitest";
import { SideShotTracker, sideCheckMessage } from "./sideShot";

type V = [number, number, number];
type M = [V, V, V];
const rad = Math.PI / 180;
const mul = (a: M, b: M) => a.map(r => [0, 1, 2].map(j => r[0] * b[0][j] + r[1] * b[1][j] + r[2] * b[2][j])) as M;
const rot = (axis: "x" | "y" | "z", d: number): M => { const c = Math.cos(d * rad), s = Math.sin(d * rad); return axis === "x" ? [[1, 0, 0], [0, c, -s], [0, s, c]] : axis === "y" ? [[c, 0, s], [0, 1, 0], [-s, 0, c]] : [[c, -s, 0], [s, c, 0], [0, 0, 1]]; };
/** 端末→地面。heading: 上から見て反時計回り、pitch: レンズの上向き、roll: 画面の回転 */
const pose = (heading: number, pitch = 0, roll = 0) => mul(mul(mul(rot("z", heading), rot("x", 90)), rot("x", pitch)), rot("z", roll));
const gravity = (m: M): V => [-m[2][0], -m[2][1], -m[2][2]];
/** 2つの姿勢の間を、実際の端末と同じように細かい回転として流す */
function player(tracker: SideShotTracker, bias = 0) {
  let at = 100, now = pose(0);
  tracker.push({ gravity: gravity(now), rate: [0, 0, 0], at });
  return (from: V, to: V, seconds: number) => {
    const steps = Math.round(seconds * 50);
    for (let i = 1; i <= steps; i++) {
      const p = from.map((v, k) => v + (to[k] - v) * i / steps) as V, next = pose(...p), t = now[0].map((_, c) => now.map(r => r[c])) as M, d = mul(t, next);
      const rate = [d[2][1] - d[1][2], d[0][2] - d[2][0], d[1][0] - d[0][1]].map(v => v / 2 * 50 + bias * rad) as V;
      at += .02;
      // 本体は前後の平均を使うので、ここでは同じ値を2回に分けて渡す
      tracker.push({ gravity: gravity(now), rate, at: at - .02 + 1e-6 }); tracker.push({ gravity: gravity(next), rate, at });
      now = next;
    }
  };
}
/** 前を撮り、歩く間はスマホを下げ、横向きに構え直す */
function walk(tracker: SideShotTracker, heading: number, pitch = 0, tip = 0, bias = 0) {
  const play = player(tracker, bias);
  tracker.markFront();
  play([0, 0, 0], [0, -60, 0], .6); play([0, -60, 0], [heading, -60, 40], 6); play([heading, -60, 40], [heading, pitch, 90 + tip], 1);
  return play;
}

describe("側面を真横から撮れているか", () => {
  it.each([["right", -90], ["left", 90], ["left", -270]] as const)("%s は前から%d度回り込むと撮れる", (side, heading) => {
    const t = new SideShotTracker(); walk(t, heading);
    expect(t.check(side, true)).toEqual({ ok: true });
  });
  // 車の正面に立つと、車の右側は自分の左手側
  it.each([[-65, "left"], [-115, "right"]] as const)("右側で%d度しか合っていなければ止め、%sへ案内する", (heading, turn) => {
    const t = new SideShotTracker(); walk(t, heading);
    expect(t.check("right", true)).toEqual({ ok: false, reason: "yaw", turn });
  });
  it("反対の側面にいる", () => {
    const t = new SideShotTracker(); walk(t, 90);
    const check = t.check("right", true);
    expect(check).toEqual({ ok: false, reason: "wrong-side" });
    expect(sideCheckMessage(check, "right")).toBe("車の右側へ");
  });
  it("上下・左右の傾き", () => {
    const a = new SideShotTracker(); walk(a, -90, -25); expect(a.check("right", true)).toMatchObject({ reason: "tilt" });
    const b = new SideShotTracker(); walk(b, -90, 0, 14); expect(b.check("right", true)).toMatchObject({ reason: "level" });
  });
  it("センサーのずれが毎秒0.05度あっても、1分後に撮れる", () => {
    const t = new SideShotTracker(), play = walk(t, 0, 0, 0, .05);
    play([0, 0, 90], [-90, 0, 90], 60);
    expect(t.check("right", true)).toEqual({ ok: true });
  });
  it("前をまだ撮っていなければ止める。撮ったあとに基準を失ったら傾きだけ見る", () => {
    const t = new SideShotTracker(); player(t);
    expect(t.check("right", false)).toMatchObject({ reason: "front" });
    walk(t, -30); t.push({ gravity: gravity(pose(-30, 0, 90)), rate: [0, 0, 0], at: 9999 });
    expect(t.check("right", true)).toEqual({ ok: true });
  });
  it("一度合ったら、境目の揺れでは止めない", () => {
    const t = new SideShotTracker(), play = walk(t, -80);
    expect(t.check("right", true).ok).toBe(true);
    play([-80, 0, 90], [-76, 0, 90], .5); expect(t.check("right", true).ok).toBe(true);
    play([-76, 0, 90], [-70, 0, 90], .5); expect(t.check("right", true).ok).toBe(false);
    play([-70, 0, 90], [-76, 0, 90], .5); expect(t.check("right", true).ok).toBe(false);
  });
  it("センサーの値がまだ無いときは止めない", () => expect(new SideShotTracker().check("left", true)).toEqual({ ok: true }));
});
