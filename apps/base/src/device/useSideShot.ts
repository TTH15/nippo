import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { DeviceMotion } from "expo-sensors";
import { SideShotTracker, sideCheckMessage, type SideAngle } from "@repo/core/logic/sideShot";

/** 止めたままこの時間がたったら、本人の判断で撮れるようにする（壁ぎわ・センサーの不調）。 */
const ESCAPE_MS = 8000;

/** 車体を撮っている間だけ動かし、真横から撮れる向きになるまで理由を返す。写真も位置も使わない。 */
export function useSideShot(active: boolean, side: SideAngle | null, frontTaken: boolean) {
  const tracker = useRef(new SideShotTracker());
  const [message, setMessage] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const target = useRef({ side, frontTaken });
  target.current = { side, frontTaken };

  useEffect(() => {
    if (!active) return;
    let alive = true, subscription: ReturnType<typeof DeviceMotion.addListener> | undefined;
    const stop = () => { subscription?.remove(); subscription = undefined; tracker.current.reset(); setMessage(null); };
    const start = async () => {
      stop();
      // 使えない端末では止めない
      if (!await DeviceMotion.isAvailableAsync().catch(() => false) || !alive || subscription || AppState.currentState !== "active") return;
      DeviceMotion.setUpdateInterval(20);
      subscription = DeviceMotion.addListener(({ acceleration: a, accelerationIncludingGravity: g, rotationRate: r }) => {
        if (!a || !g || !r) return;
        const k = Math.PI / 180;
        tracker.current.push({ gravity: [g.x - a.x, g.y - a.y, g.z - a.z], at: r.timestamp, rate: Platform.OS === "ios" ? [r.gamma * k, r.beta * k, r.alpha * k] : [r.alpha * k, r.beta * k, r.gamma * k] }); // iOS は軸の名前が逆
        const { side, frontTaken } = target.current;
        setMessage(side && sideCheckMessage(tracker.current.check(side, frontTaken), side));
      });
    };
    void start();
    const app = AppState.addEventListener("change", state => { if (state === "active") void start(); else stop(); });
    return () => { alive = false; app.remove(); stop(); };
  }, [active]);

  const blocked = !!side && !!message && !allowed;
  useEffect(() => { setAllowed(false); }, [side]);
  useEffect(() => {
    setStuck(false);
    if (!blocked) return;
    const timer = setTimeout(() => setStuck(true), ESCAPE_MS);
    return () => clearTimeout(timer);
  }, [blocked, side]);

  return {
    /** 撮れない理由。null なら撮れる */
    message: blocked ? message : null,
    /** 長く止まったときだけ渡す */
    allow: blocked && stuck ? () => setAllowed(true) : undefined,
    markFront: useCallback(() => tracker.current.markFront(), []),
  };
}
