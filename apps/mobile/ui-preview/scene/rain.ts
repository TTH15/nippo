import * as T from "three";

// 雨粒・波紋・灯りのにじみ。どれも少ない描画回数で済むよう、まとめて1つの形にする。
const HEIGHT = 9, FALL = 8.5, DROPS = 620, RIPPLES = 54, LIFE = .55;
const noise = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

/** 雨。粒は落ちる向きに2周分並べ、1周落ちたら元へ戻すため継ぎ目が出ない。 */
export function createRain(night: boolean, moving: boolean, laneWidth: number) {
  const group = new T.Group(); group.name = "rain";
  // 車が前へ進む分だけ、雨は後ろへ流れて見える。
  const slope = [-.06, -1, moving ? -.24 : -.03], position: number[] = [], color: number[] = [], tint = new T.Color(night ? "#A9BEDA" : "#F4F9FF");
  for (let i = 0; i < DROPS * 2; i++) {
    const n = i % DROPS, back = i < DROPS ? 0 : HEIGHT, x = -8 + noise(n) * 16 - slope[0] * back, z = -14 + noise(n + .37) * 21 - slope[2] * back, y = noise(n + .71) * HEIGHT + back;
    const long = .3 + noise(n + .13) * .3, w = .009, strength = (night ? .36 : .72) * (.55 + noise(n + .53) * .45);
    // 横幅はどのカメラからも見えるよう、カメラの横方向（XとZの斜め）へ持たせる。
    const at = (side: number, t: number) => [x + side * w * .8 + slope[0] * long * t, y + slope[1] * long * t, z - side * w * .6 + slope[2] * long * t];
    for (const [side, t] of [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]]) { position.push(...at(side, t)); color.push(tint.r, tint.g, tint.b, t ? strength : 0); }
  }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(position, 3)); g.setAttribute("color", new T.Float32BufferAttribute(color, 4));
  const drops = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide, forceSinglePass: true, toneMapped: false, fog: false }));
  drops.name = "rain-drops"; drops.frustumCulled = false; drops.renderOrder = 5; group.add(drops);
  const ripples = new T.InstancedMesh(new T.RingGeometry(.8, 1, 12).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }), RIPPLES);
  ripples.name = "rain-ripples"; ripples.frustumCulled = false; ripples.renderOrder = 2; group.add(ripples);
  const matrix = new T.Matrix4(), shine = new T.Color();
  return {
    group,
    update(elapsed: number, distance: number) {
      const fall = elapsed * FALL % HEIGHT; drops.position.set(slope[0] * fall, slope[1] * fall, slope[2] * fall);
      for (let i = 0; i < RIPPLES; i++) {
        const time = elapsed / LIFE + noise(i + .9), turn = Math.floor(time), age = time - turn, seed = i * 17.3 + turn * 3.7;
        // 波紋は落ちた路面と一緒に流れる。
        const travelled = distance && elapsed ? distance / elapsed * age * LIFE : 0, size = .02 + age * .13;
        matrix.makeScale(size, 1, size).setPosition((noise(seed) - .5) * laneWidth, .03, -9 + noise(seed + .4) * 14 - travelled); ripples.setMatrixAt(i, matrix);
        ripples.setColorAt(i, shine.setScalar((night ? .16 : .3) * (1 - age)));
      }
      ripples.instanceMatrix.needsUpdate = true; if (ripples.instanceColor) ripples.instanceColor.needsUpdate = true;
    },
  };
}

/** 中心ほど明るい丸。灯りのにじみと路面の明かりに使う。 */
export function glowTexture() {
  const size = 64, pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.min(1, Math.hypot(x - 31.5, y - 31.5) / 31.5), v = Math.round(255 * Math.pow(1 - r, 2.2)); pixels.set([v, v, v, 255], (y * size + x) * 4);
  }
  const t = new T.DataTexture(pixels, size, size, T.RGBAFormat); t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; return t;
}

/** 前照灯・尾灯の光。前向き・後ろ向きの面と、路面に落ちる明かりを1回で描く。 */
export function createLampGlow(lamps: { head: number[]; tail: number[] }, night: boolean, wet: boolean, texture: T.Texture) {
  const position: number[] = [], uv: number[] = [], color: number[] = [];
  const quad = (corners: number[][], tint: string, strength: number) => { const c = new T.Color(tint); for (const i of [0, 1, 2, 0, 2, 3]) { position.push(...corners[i]); uv.push(...[[0, 0], [1, 0], [1, 1], [0, 1]][i]); color.push(c.r * strength, c.g * strength, c.b * strength); } };
  const facing = (x: number, y: number, z: number, size: number, tint: string, strength: number, way: number) => quad([[x - size * way, y - size, z], [x + size * way, y - size, z], [x + size * way, y + size, z], [x - size * way, y + size, z]], tint, strength);
  const pool = (x: number, near: number, far: number, width: number, tint: string, strength: number) => { const [front, back] = [Math.max(near, far), Math.min(near, far)]; quad([[x - width, .035, front], [x + width, .035, front], [x + width, .035, back], [x - width, .035, back]], tint, strength); };
  for (const side of [-1, 1]) {
    const [hx, hy, hz] = lamps.head, [tx, ty, tz] = lamps.tail;
    facing(side * hx, hy, hz + .03, night ? .4 : .26, "#FFEBC2", night ? .55 : .4, 1); facing(side * hx, hy, hz + .035, .13, "#FFFFFF", .8, 1);
    facing(side * tx, ty, tz - .03, night ? .2 : .15, "#FF3A24", night ? .38 : .22, -1);
    if (night) pool(side * hx * 1.25, hz - .5, hz + 7.5, 1.35, "#FFE2AE", .5);
    // 濡れた路面には、前照灯だけが縦に長く映る。尾灯は弱いので映さない。
    if (wet) pool(side * hx, hz - .3, hz + 3.4, .3, "#FFF0D2", night ? .55 : .3);
  }
  const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(position, 3)); g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2)); g.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  const mesh = new T.Mesh(g, new T.MeshBasicMaterial({ map: texture, vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }));
  mesh.name = "lamp-glow"; mesh.renderOrder = 3; return mesh;
}
