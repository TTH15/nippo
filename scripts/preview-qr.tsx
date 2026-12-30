import type { ReactNode } from "react";
// QRを写したカメラ映像の代わり。模様は飾りで、読み取れるQRではない。
const N = 21, finder = (x: number, y: number) => [[0, 0], [N - 7, 0], [0, N - 7]].some(([a, b]) => x >= a - 1 && x <= a + 7 && y >= b - 1 && y <= b + 7);
let seed = 7;
const dark = () => (seed = seed * 48271 % 2147483647) % 100 < 48;
const cells = Array.from({ length: N * N }, (_, i) => [i % N, Math.floor(i / N)]).filter(([x, y]) => !finder(x, y) && dark());
export function PreviewQr({ children, bottom = 16 }: { children?: ReactNode; bottom?: number }) {
  return <div style={{ position: "absolute", inset: 0, background: "linear-gradient(#59636e,#3c444d)", display: "grid", placeItems: "center" }}>
    <div style={{ background: "#fff", padding: 16, borderRadius: 6, boxShadow: "0 8px 24px #0006" }}><svg width="186" height="186" viewBox={`0 0 ${N} ${N}`} aria-hidden="true">
      {cells.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" />)}
      {[[0, 0], [N - 7, 0], [0, N - 7]].map(([x, y]) => <g key={`${x}${y}`}><rect x={x + .5} y={y + .5} width="6" height="6" fill="none" stroke="#000" /><rect x={x + 2} y={y + 2} width="3" height="3" /></g>)}
    </svg></div>
    {children && <div style={{ position: "absolute", left: 16, right: 16, bottom, zIndex: 5, display: "flex", flexWrap: "wrap", gap: 8, justifyContent: "center" }}>{children}</div>}
  </div>;
}
