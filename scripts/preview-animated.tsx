// 本番コンポーネントの動きをブラウザのプレビューで見るための、React Native Animated の最小の代用。
import { useEffect, useReducer, type ReactNode } from "react";

type Listener = () => void;
type Node = { get(): number | string; subscribe(l: Listener): () => void };
const isNode = (v: any): v is Node => typeof v?.get === "function" && typeof v?.subscribe === "function";
const read = (v: any) => isNode(v) ? v.get() : v;

class Value implements Node {
  private listeners = new Set<Listener>();
  constructor(private value: number) {}
  get() { return this.value; }
  setValue(value: number) { this.value = value; this.listeners.forEach(l => l()); }
  subscribe(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  interpolate({ inputRange: [a, b], outputRange: [from, to] }: { inputRange: number[]; outputRange: (string | number)[] }): Node {
    const unit = String(from).replace(/^[-\d.]+/, "");
    return { subscribe: l => this.subscribe(l), get: () => { const v = parseFloat(String(from)) + (parseFloat(String(to)) - parseFloat(String(from))) * (this.value - a) / (b - a); return unit ? `${v}${unit}` : v; } };
  }
}
const combine = (f: (a: number, b: number) => number) => (a: Node | number, b: Node | number): Node => ({
  get: () => f(Number(read(a)), Number(read(b))),
  subscribe: l => { const offs = [a, b].filter(isNode).map(n => n.subscribe(l)); return () => offs.forEach(off => off()); },
});

type Animation = { start(done?: () => void): void; stop(): void };
const timing = (value: Value, { toValue, duration = 300 }: { toValue: number; duration?: number }): Animation => {
  let frame = 0;
  return {
    start(done) {
      const from = value.get(), began = performance.now();
      const tick = () => {
        const t = duration ? Math.min(1, (performance.now() - began) / duration) : 1;
        value.setValue(from + (toValue - from) * t * (2 - t));
        if (t < 1) frame = requestAnimationFrame(tick); else done?.();
      };
      tick();
    },
    stop() { cancelAnimationFrame(frame); },
  };
};
const delay = (ms: number): Animation => { let id: ReturnType<typeof setTimeout>; return { start(done) { id = setTimeout(() => done?.(), ms); }, stop() { clearTimeout(id); } }; };
const parallel = (items: Animation[]): Animation => ({ start(done) { let left = items.length; items.forEach(i => i.start(() => { if (!--left) done?.(); })); }, stop() { items.forEach(i => i.stop()); } });
const sequence = (items: Animation[]): Animation => {
  let stopped = false;
  return { start(done) { stopped = false; const run = (i: number) => { if (stopped) return; if (i === items.length) done?.(); else items[i].start(() => run(i + 1)); }; run(0); }, stop() { stopped = true; items.forEach(i => i.stop()); } };
};
const loop = (item: Animation): Animation => { let stopped = false; return { start() { stopped = false; const run = () => { if (!stopped) item.start(run); }; run(); }, stop() { stopped = true; item.stop(); } }; };

export function createAnimated(View: (props: any) => ReactNode) {
  function AnimatedView({ style, ...props }: any) {
    const [, update] = useReducer((n: number) => n + 1, 0);
    const { transform = [], ...rest } = style ?? {};
    const nodes = [...Object.values(rest), ...transform.flatMap((t: object) => Object.values(t))].filter(isNode);
    useEffect(() => { const offs = nodes.map(n => n.subscribe(update)); update(); return () => offs.forEach(off => off()); }, [style]); // eslint-disable-line react-hooks/exhaustive-deps
    const values = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, read(v)]));
    return <View {...props} style={{ ...values(rest), ...(transform.length ? { transform: transform.map(values) } : {}) }} />;
  }
  return { Value, View: AnimatedView, timing, delay, parallel, sequence, loop, add: combine((a, b) => a + b), subtract: combine((a, b) => a - b), divide: combine((a, b) => a / b) };
}
export const AccessibilityInfo = {
  isReduceMotionEnabled: async () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  addEventListener: () => ({ remove() {} }),
};
