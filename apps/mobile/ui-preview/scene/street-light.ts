import * as T from "three";
import { litPixels, streetTexture, surfaceNoise } from "./town-textures";

// 映り込みと灯り。環境マップ・影マップ・後処理は使わない。
// 通りの店先を横から見た小さな画像を起動時に1枚だけ焼き、車体・窓・濡れた路面の映り込みと、
// 夜に店から漏れる明かりのすべてに使う。画像は街と一緒に流れるので、映り込みも動く。
export const STREET = { length: 60, height: 9, front: -5.4, lampX: -2.51, lampY: 5.3, lampZ: 7.4, lampGap: 15 } as const;
const WIDTH = 512, HEIGHT = 64;
export type Reflect = "road" | "paving" | "wall" | "leaf" | "plain" | "paint" | "glass" | "metal" | "cloth";

/** 店先の画像を焼く。solidは陰影付きの面、glowは窓や看板。透過は「建物がない＝空」。 */
function bake(solid: T.BufferGeometry[], glow: T.BufferGeometry, night: boolean) {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4), depth = new Float32Array(WIDTH * HEIGHT).fill(-1e9), lit = litPixels(), out = new T.Color();
  const level = night ? .035 : .8;
  const draw = (g: T.BufferGeometry, shine: boolean) => {
    const { position: p, color: c, uv } = g.attributes;
    for (let i = 0; i < p.count; i += 3) {
      const x = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      if (x > -4.5 || x < -14) continue; // 街路樹・電柱と、奥の建物は除く
      const z = [0, 1, 2].map(k => p.getZ(i + k) / STREET.length * WIDTH), y = [0, 1, 2].map(k => p.getY(i + k) / STREET.height * HEIGHT);
      const area = (z[1] - z[0]) * (y[2] - y[0]) - (z[2] - z[0]) * (y[1] - y[0]);
      if (area > -1e-6) continue; // 道路側（+X）を向く面だけ
      for (let row = Math.max(0, Math.ceil(Math.min(...y) - .5)); row < Math.min(HEIGHT, Math.max(...y) + .5); row++) for (let col = Math.ceil(Math.min(...z) - .5); col < Math.max(...z) + .5; col++) {
        const u = col + .5, v = row + .5, b = ((u - z[0]) * (y[2] - y[0]) - (z[2] - z[0]) * (v - y[0])) / area, a = ((z[1] - z[0]) * (v - y[0]) - (u - z[0]) * (y[1] - y[0])) / area;
        if (a < -.001 || b < -.001 || a + b > 1.001) continue;
        const at = row * WIDTH + ((col % WIDTH) + WIDTH) % WIDTH, w = 1 - a - b, deep = p.getX(i) * w + p.getX(i + 1) * b + p.getX(i + 2) * a;
        if (deep <= depth[at]) continue; depth[at] = deep;
        out.setRGB(c.getX(i), c.getY(i), c.getZ(i));
        if (shine) {
          const s = Math.min(255, Math.floor((uv.getX(i) * w + uv.getX(i + 1) * b + uv.getX(i + 2) * a) * 256)), t = Math.min(255, Math.floor((uv.getY(i) * w + uv.getY(i + 1) * b + uv.getY(i + 2) * a) * 256)), q = (t * 256 + s) * 4;
          for (const [k, key] of (["r", "g", "b"] as const).entries()) out[key] *= Math.pow(lit[q + k] / 255, 2.2) * (night ? 1 : .8);
        } else out.multiplyScalar(level);
        out.convertLinearToSRGB();
        pixels[at * 4] = Math.min(255, out.r * 255); pixels[at * 4 + 1] = Math.min(255, out.g * 255); pixels[at * 4 + 2] = Math.min(255, out.b * 255); pixels[at * 4 + 3] = 255;
      }
    }
  };
  solid.forEach(g => draw(g, false)); draw(glow, true);
  return pixels;
}

const PARS = /* glsl */`
varying vec3 vSpot;
uniform sampler2D uStreet, uNoise;
uniform vec3 uLow, uHigh, uFloor, uLamp, uOther, uHead, uOtherHead;
uniform float uShift, uGlow, uWet, uCar, uBeam;
// 車を箱とみなした映り込み。白い車体と暗い窓だけを分ける。
vec4 carIn(vec3 p, vec3 d, vec3 at) {
  vec3 q = 1. / (abs(d) + .0001) * sign(d + .00001), n = (p - at) * q, k = abs(q) * vec3(.72, .84, 1.68), a = -n - k, b = -n + k;
  float near = max(max(a.x, a.y), a.z), far = min(min(b.x, b.y), b.z), y = p.y + d.y * max(near, 0.);
  vec3 body = mix(uFloor * .3, uLow * .55 + uHigh * .3 + uLamp * .05, smoothstep(.15, .75, y));
  return vec4(mix(body, uHigh * .2, smoothstep(1., 1.15, y) * (1. - smoothstep(1.6, 1.72, y))), smoothstep(-.12, .3, far - near) * step(0., far));
}
vec3 around(vec3 p, vec3 d, float blur) {
  vec3 sky = mix(uLow, uHigh, pow(clamp(d.y, 0., 1.), .6));
  // 右側はカメラの後ろで見えない。同じ並びをずらして使う。
  float left = step(d.x, 0.), wall = mix(9., ${STREET.front.toFixed(1)}, left), t = (wall - p.x) / (abs(d.x) < .001 ? .001 : d.x);
  vec3 hit = p + d * max(t, 0.);
  vec4 s = textureLod(uStreet, vec2((hit.z - uShift) / ${STREET.length.toFixed(1)} + (1. - left) * .37, clamp(hit.y / ${STREET.height.toFixed(1)}, .01, 1.)), blur);
  s *= (1. - smoothstep(8.2, 9., hit.y)) * (1. - smoothstep(18., 46., t));
  vec3 c = sky * (1. - s.a) + s.rgb * uGlow;
  return mix(c, uFloor, (1. - smoothstep(-.3, .02, hit.y)) * step(d.y, 0.));
}
// 街灯。15mごとに並ぶので、いちばん近い1本だけを数える。右側は画面の外の1列。
vec3 lampOn(vec3 p, vec3 n, vec3 lamp, float start) {
  float z = mod(p.z - uShift - start + ${(STREET.lampGap / 2).toFixed(1)}, ${STREET.lampGap.toFixed(1)}) - ${(STREET.lampGap / 2).toFixed(1)};
  vec3 l = vec3(lamp.x - p.x, lamp.y - p.y, -z); float d = dot(l, l); l /= sqrt(d);
  return uLamp * (max(dot(n, l), 0.) * .85 + .15) * pow(max(l.y, 0.), 1.5) * 26. / (d + 5.) * (1. - smoothstep(34., 56., z * z));
}
// 前照灯。左右のランプから扇形に広がり、上は水平で切れ、遠いほど弱まる。wayは車の向き。
float headOn(vec3 p, vec3 n, vec3 car, vec3 head, float way) {
  float c = 0.;
  for (int i = 0; i < 2; i++) {
    vec3 v = p - vec3(car.x + (i == 0 ? head.x : -head.x), head.y, car.z + way * head.z); float ahead = v.z * way;
    if (ahead <= .05) continue;
    vec2 a = v.xy / ahead;
    c += exp(-a.x * a.x * 5.) * (1. - smoothstep(-.06, .03, a.y)) * exp(-a.y * a.y * 5.) * (.35 + .65 * max(dot(n, -normalize(v)), 0.)) / (1. + ahead * ahead * .07) * (1. - smoothstep(14., 26., ahead));
  }
  return c;
}
// 濡れた路面に映るランプ。照らされた所ではなく、ランプと目の間に縦に伸びて見える。
float headIn(vec3 p, vec3 d, vec3 car, vec3 head, float way, float spread) {
  float c = 0.;
  for (int i = 0; i < 2; i++) {
    vec3 v = vec3(car.x + (i == 0 ? head.x : -head.x), head.y, car.z + way * head.z) - p; float gap = length(v); v /= gap;
    vec2 flat2 = normalize(v.xz), look = normalize(d.xz); float aside = flat2.x * look.y - flat2.y * look.x, up = d.y - v.y;
    c += exp(-aside * aside / (.0012 + spread * .006) - up * up / (.02 + spread * .13)) * step(0., dot(flat2, look)) * smoothstep(-.1, .5, -v.z * way) / (1. + gap * .12);
  }
  return c;
}
vec3 nightLight(vec3 p, vec3 n) {
  vec3 c = vec3(0.);
  if (uBeam > 0.) c += vec3(1., .88, .68) * uBeam * (headOn(p, n, vec3(1.55, 0., 0.), uHead, 1.) + headOn(p, n, uOther, uOtherHead, -1.) * step(-10., uOther.y));
  if (uLamp.r <= 0.) return c;
  c += lampOn(p, n, vec3(${STREET.lampX}, ${STREET.lampY}, 0.), ${STREET.lampZ}) + lampOn(p, n, vec3(5.6, 5.6, 0.), 14.9) * .7;
  // 店先から漏れる明かり
  vec3 shop = textureLod(uStreet, vec2((p.z - uShift) / ${STREET.length.toFixed(1)}, .15), 4.6).rgb;
  float away = max(p.x - (${STREET.front.toFixed(1)}), 0.);
  return c + shop * 2.6 * exp(-away * .5) * max(dot(n, vec3(-.8, .5, 0.)) * .8 + .2, 0.) * step(${(STREET.front - .3).toFixed(1)}, p.x) * (1. - smoothstep(2., 5., p.y));
}
`;
// 濡れた路面。くぼみの水たまりは鏡に近く、舗装の粒が出た所は縦にぼける。
const WET = /* glsl */`
{
  vec2 at = vec2(vSpot.x, vSpot.z - uShift);
  vec3 fine = texture2D(uNoise, at * 2.7).rgb, wide = texture2D(uNoise, at * .1).rgb, wave = texture2D(uNoise, at * .55).rgb;
  float pool = smoothstep(.5, .6, wide.b + (fine.b - .5) * .08) * uPool;
  vec2 tilt = mix((fine.rg - .5) * .16, (wave.rg - .5) * .03, pool);
  vec3 wn = normalize(vec3(tilt.x, 1., tilt.y)), toEye = normalize(cameraPosition - vSpot), d = reflect(-toEye, wn); d.y = abs(d.y) + .01;
  float edge = pow(1. - max(dot(toEye, wn), 0.), 3.), blur = mix(3.4, 1.2, pool);
  vec3 c = around(vSpot, d, blur) * .5 + around(vSpot, normalize(d * vec3(1., .62, 1.)), blur + .4) * .25 + around(vSpot, normalize(d * vec3(1., 1.5, 1.)), blur + .4) * .25;
  if (uCar > 0.) { vec4 v = carIn(vSpot, d, vec3(1.55, 1.05, 0.)); c = mix(c, v.rgb, v.a * .85); v = carIn(vSpot, d, uOther); c = mix(c, v.rgb, v.a * .85); }
  if (uBeam > 0.) c += vec3(1., .9, .72) * (uLamp.r > 0. ? 3. : 1.4) * uPool * (headIn(vSpot, d, vec3(1.55, 0., 0.), uHead, 1., 1. - pool) + headIn(vSpot, d, uOther, uOtherHead, -1., 1. - pool) * step(-10., uOther.y));
  outgoingLight = outgoingLight * mix(1., .55, pool) + c * uWet * mix(.12 + .6 * edge, .3 + .75 * edge, pool);
}`;
// 雨だれ・裾の汚れ・路面のむら。つるつるの面に年季を入れる。
const AGE = {
  road: `{ vec2 at = vec2(vSpot.x, vSpot.z - uShift); float old = texture2D(uNoise, at * vec2(.11, .05)).b, track = exp(-pow((abs(abs(vSpot.x) - 1.55) - .66) * 4.5, 2.)); diffuseColor.rgb *= (.8 + .42 * old) * (1. - .12 * track); }`,
  paving: `{ vec2 at = vec2(vSpot.x, vSpot.z - uShift); diffuseColor.rgb *= .8 + .4 * texture2D(uNoise, at * .17).b; }`,
  wall: `{ vec2 at = vec2(vSpot.z - uShift + vSpot.x, vSpot.y); float drip = texture2D(uNoise, at * vec2(.55, .05)).b; diffuseColor.rgb *= mix(vec3(1.), vec3(.8, .77, .72), smoothstep(.5, .78, drip) * .7) * mix(vec3(.74, .71, .66), vec3(1.), smoothstep(.1, .9, at.y + texture2D(uNoise, at * .3).b * .5)); }`,
};

export type Look = { sky: readonly string[]; night: boolean; wet: boolean; car: boolean; heads?: number[][] };
export type StreetLight = ReturnType<typeof createStreetLight>;
export function createStreetLight(look: Look, town?: { solid: T.BufferGeometry[]; glow: T.BufferGeometry }) {
  const street = streetTexture(town ? bake(town.solid, town.glow, look.night) : new Uint8Array(4), town ? WIDTH : 1, town ? HEIGHT : 1), noise = surfaceNoise();
  const [low, high] = look.sky, dim = look.night ? 1 : .95;
  const uniforms = {
    uStreet: { value: street }, uNoise: { value: noise }, uShift: { value: 0 }, uGlow: { value: look.night ? 1.5 : 1 }, uWet: { value: look.wet ? 1 : 0 }, uCar: { value: look.car ? 1 : 0 },
    uLow: { value: new T.Color(low).multiplyScalar(dim) }, uHigh: { value: new T.Color(high).multiplyScalar(dim) }, uFloor: { value: new T.Color(look.night ? "#0E1319" : look.wet ? "#5B6266" : "#8C8B86") },
    uLamp: { value: look.night && town ? new T.Color("#FFD9A0") : new T.Color(0, 0, 0) }, uOther: { value: new T.Vector3(0, -50, 0) },
    uHead: { value: new T.Vector3(...(look.heads?.[0] ?? [0, 0, 0])) }, uOtherHead: { value: new T.Vector3(...(look.heads?.[1] ?? [0, 0, 0])) }, uBeam: { value: look.heads ? look.night ? 18 : .8 : 0 },
  };
  /** 既存の材質へ、灯りと映り込みを足す。 */
  const apply = <M extends T.Material>(material: M, kind: Reflect): M => {
    const wet = look.wet && (kind === "road" || kind === "paving");
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSpot;").replace("#include <project_vertex>", `#include <project_vertex>
{ vec4 spot = vec4(transformed, 1.);
#ifdef USE_INSTANCING
spot = instanceMatrix * spot;
#endif
vSpot = (modelMatrix * spot).xyz; }`);
      const age = kind === "road" || kind === "paving" || kind === "wall" ? AGE[kind] : "";
      let light = "vec3 wn = inverseTransformDirection(normal, viewMatrix);\noutgoingLight += diffuseColor.rgb * nightLight(vSpot, wn) * .6;";
      // 葉は薄いので、裏から差す光が透ける。
      if (kind === "leaf") light += "\noutgoingLight += diffuseColor.rgb * vec3(1.1, 1.2, .5) * directionalLights[0].color * pow(max(dot(-normal, directionalLights[0].direction), 0.), 1.5) * .16;";
      // 傘は薄い布。上からの灯りと空が内側へ抜け、濡れた面は縁ほど光る。透明な傘は縁だけが見える。
      if (kind === "cloth") light += `\n{ vec3 toEye = normalize(cameraPosition - vSpot); float edge = pow(1. - clamp(dot(toEye, wn), 0., 1.), 3.), thin = 1. - diffuseColor.a; vec3 sheen = around(vSpot, reflect(-toEye, wn), 2.6) * (.05 + .5 * edge);
outgoingLight += diffuseColor.rgb * (nightLight(vSpot, -wn) * .5 + directionalLights[0].color * max(dot(-normal, directionalLights[0].direction), 0.) * .2) + sheen * (1. + thin);
diffuseColor.a = clamp(diffuseColor.a + thin * (edge * .5 + dot(sheen, vec3(.5))), 0., 1.); }`;
      const shine = { paint: ".035 + .42 * edge", glass: ".3 + .7 * edge", metal: ".45 + .4 * edge" }[kind as "paint"];
      if (shine) light += `\n{ vec3 toEye = normalize(cameraPosition - vSpot), d = reflect(-toEye, wn); float edge = pow(1. - clamp(dot(toEye, wn), 0., 1.), 4.); outgoingLight += around(vSpot, d, ${kind === "glass" ? "1.2" : "2.2"}) * (${shine}); }`;
      if (wet) light += WET.replaceAll("uPool", kind === "road" ? "1." : ".55");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>\n${PARS}`).replace("#include <color_fragment>", `#include <color_fragment>\n${age}`).replace("#include <opaque_fragment>", `${light}\n#include <opaque_fragment>`);
    };
    material.customProgramCacheKey = () => `street-${kind}-${wet}`; return material;
  };
  return {
    apply,
    /** 街の流れと対向車の位置に合わせる。 */
    update(shift: number, other?: T.Vector3) { uniforms.uShift.value = shift; if (other) uniforms.uOther.value.set(other.x, 1.05, other.z); else uniforms.uOther.value.y = -50; },
    dispose() { street.dispose(); noise.dispose(); },
  };
}

/** 灯りのにじみと、雨や湿気の中の光の筋。加算の面を1つにまとめる。 */
export class Halos {
  private position: number[] = []; private uv: number[] = []; private color: number[] = [];
  private quad(corners: number[][], tint: string, strength: number) { const c = new T.Color(tint); for (const i of [0, 1, 2, 0, 2, 3]) { this.position.push(...corners[i]); this.uv.push(...[[0, 0], [1, 0], [1, 1], [0, 1]][i]); this.color.push(c.r * strength, c.g * strength, c.b * strength); } }
  /** 街のカメラは動かないので、面はあらかじめカメラへ向けておく。 */
  spot(x: number, y: number, z: number, width: number, height: number, tint: string, strength: number) {
    const side = [.707 * width, 0, -.707 * width], up = [-.15 * height, .98 * height, -.15 * height];
    this.quad([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [0, 1, 2].map(k => [x, y, z][k] + side[k] * a + up[k] * b)), tint, strength);
  }
  /** 通りに面した壁の灯り。壁と平行に置く。 */
  wall(x: number, y: number, z: number, width: number, height: number, tint: string, strength: number) { this.quad([[1, -1], [-1, -1], [-1, 1], [1, 1]].map(([a, b]) => [x, y + b * height, z + a * width]), tint, strength); }
  /** 根元(from)が明るく、先(to)へ広がって消える光。 */
  beam(from: number[], to: number[], start: number, end: number, tint: string, strength: number, eye: number[]) {
    const a = new T.Vector3(...from), b = new T.Vector3(...to), across = b.clone().sub(a).cross(new T.Vector3(...eye).sub(a)).normalize(), c = new T.Color(tint), steps = 6;
    const at = (t: number, side: number) => a.clone().lerp(b, t).addScaledVector(across, side * (start + (end - start) * t)).toArray(), power = (t: number, side: number) => strength * Math.pow(1 - t, 1.6) * Math.pow(Math.cos(side * Math.PI / 2), 2);
    for (let i = 0; i < steps; i++) for (let j = -4; j < 4; j++) { const [t, n, l, r] = [i / steps, (i + 1) / steps, j / 4, (j + 1) / 4]; for (const [k, side] of [[t, l], [t, r], [n, r], [t, l], [n, r], [n, l]]) { this.position.push(...at(k, side)); this.uv.push(.5, .5); const p = power(k, side); this.color.push(c.r * p, c.g * p, c.b * p); } }
  }
  build() { const g = new T.BufferGeometry(); g.setAttribute("position", new T.Float32BufferAttribute(this.position, 3)); g.setAttribute("uv", new T.Float32BufferAttribute(this.uv, 2)); g.setAttribute("color", new T.Float32BufferAttribute(this.color, 3)); return g; }
}
export function haloMaterial(texture: T.Texture) {
  const material = new T.MeshBasicMaterial({ map: texture, vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: T.DoubleSide, forceSinglePass: true });
  // 遠くの灯りは霧に沈む。
  material.onBeforeCompile = shader => { shader.vertexShader = shader.vertexShader.replace("#include <project_vertex>", "#include <project_vertex>\nvColor.rgb *= 1. - smoothstep(18., 44., -mvPosition.z);"); };
  return material;
}
