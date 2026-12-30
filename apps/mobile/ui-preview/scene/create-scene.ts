import * as T from "three";
import { previewVehicle, previewTrafficVehicle } from "../vehicle";
import { lightsOn, type Weather } from "./conditions";
import { DEFAULT_VEHICLE_MODEL, oncomingModel, vehicleModel, type VehicleModelId } from "./vehicle-models";
import { unpackModel } from "./packed-model";
import { createLampGlow, createRain, glowTexture } from "./rain";
import { addVehiclePlates, type Plate } from "./vehicle-plate";
import { DRIVE_EYE, SUN, box, bush, bushTips, createParkTown, createSky, createTown, join, piece, surfaceMaterial, treeParts, treeTips } from "./town";
import { surfaceTexture } from "./town-textures";

export type SceneMode = "idle" | "working" | "moving" | "off";
export type SceneStats = { calls: number; triangles: number; geometries: number; textures: number };
export const SCENE_VERSION = "vehicles-3-weather-1";
const ROAD_WIDTH = 6.2;
// 前方+Zの左側通行。中央線は道路の原点、車は左車線の中央に置く。
const VEHICLE_LANE_X = ROAD_WIDTH / 4;
// 休みのカメラ。ベンチ越しに家並みの屋根まで入れる。
const REST_EYE = 2.7, REST_AIM = 1.45;

// 環境マップを使わず、上を向くガラスほど空色に、下端ほど車内の暗さに寄せる。
function reflectSky(geometry: T.BufferGeometry) {
  const { position, normal } = geometry.attributes, colors = new Float32Array(position.count * 3), low = new T.Color("#26343D"), high = new T.Color("#8DB1C6"), c = new T.Color();
  for (let i = 0; i < position.count; i++) { c.lerpColors(low, high, T.MathUtils.clamp(.12 + normal.getY(i) * .75 + (position.getY(i) - 1.05) * .75, 0, 1)).toArray(colors, i * 3); }
  geometry.setAttribute("color", new T.BufferAttribute(colors, 3));
}

// 空の色（地平線・天頂・雲）と、空・太陽の明るさ。
const DAY = {
  clear: { sky: ["#9FC9EA", "#4E92CF", "#FFFFFF"], ambient: ["#D6E8FF", "#9A9284", 1.75], sun: ["#FFEFD6", 3.3] },
  cloudy: { sky: ["#C3CDD5", "#93A3B1", "#E2E7EB"], ambient: ["#E1E9F0", "#97938A", 2.15], sun: ["#F3F4F2", 1.5] },
  rain: { sky: ["#A9B4BD", "#75838F", "#B4BDC5"], ambient: ["#CFDAE4", "#7C7F80", 1.95], sun: ["#E3EBF2", .8] },
} as const;
const NIGHT = {
  clear: { sky: ["#17283F", "#0B1526", "#2C3E58"], ambient: ["#8FB2E6", "#3C4654", 1.25], sun: ["#C5DAFF", 1.3] },
  cloudy: { sky: ["#1B2838", "#121B28", "#2A3647"], ambient: ["#8FA9CC", "#3C4654", 1.2], sun: ["#C5DAFF", .9] },
  rain: { sky: ["#19232F", "#0F1721", "#273240"], ambient: ["#8AA3C4", "#363F4B", 1.1], sun: ["#C5DAFF", .7] },
} as const;
const WIPE_SECONDS = 1.5;

export type SceneOptions = { dark?: boolean; immersive?: boolean; vehicleId?: VehicleModelId; weather?: Weather; plate?: Plate };
// 実アプリとブラウザで共用する、外部通信を持たないシーン。
export function createDrivingScene(mode: SceneMode, { dark = false, immersive = false, vehicleId = DEFAULT_VEHICLE_MODEL, weather = "clear", plate = previewVehicle }: SceneOptions = {}) {
  const vehicle = vehicleModel(vehicleId);
  const scene = new T.Scene();
  const look = (dark ? NIGHT : DAY)[weather], raining = weather === "rain" && mode !== "idle", lit = lightsOn(mode, dark, weather);
  const sky = mode === "idle" ? (dark ? "#121C2B" : "#F6F8FB") : mode === "off" && !dark && weather === "clear" ? "#E6F1EA" : look.sky[0];
  scene.background = new T.Color(sky); scene.fog = raining ? new T.Fog(sky, 15, 50) : new T.Fog(sky, 22, 58);
  // 屋外は低めの空の光と暖かい日差しで陰影を出す。ホームの車だけの表示は従来の均一な光。
  const outdoor = mode !== "idle";
  scene.add(outdoor ? new T.HemisphereLight(...look.ambient) : new T.HemisphereLight(dark ? "#9CBEED" : "#FFFFFF", "#758292", dark ? 1.3 : 2.1));
  const light = outdoor ? new T.DirectionalLight(...look.sun) : new T.DirectionalLight(dark ? "#C5DAFF" : "#FFF5E4", dark ? 2 : 2.8);
  if (outdoor) light.position.set(...SUN); else light.position.set(-3, 8, 5);
  scene.add(light);
  const camera = new T.PerspectiveCamera(34, 1, .1, 140);
  camera.position.set(...DRIVE_EYE); camera.lookAt(VEHICLE_LANE_X, 1, 0);
  const van = unpackModel(vehicle.van);
  van.visible = mode !== "off";
  van.position.x = VEHICLE_LANE_X;
  van.traverse(node => {
    if (!(node instanceof T.Mesh)) return;
    const material = node.material as T.MeshStandardMaterial;
    // 窓は不透明のまま、面の向きと高さで空の映り込みを付ける。灯火のカバーは元の透過を維持する。
    if (material.name === "Glass") {
      reflectSky(node.geometry); material.vertexColors = true; material.color.set("#FFFFFF"); material.opacity = 1; material.transparent = false;
      material.depthWrite = true; material.roughness = .38; material.metalness = .12;
    }
    if (lit && material.name === "Headlight Lens") { material.emissive.set("#FFF1CF"); material.emissiveIntensity = 1.6; }
    if (lit && material.name === "Rear Red Lens") { material.emissive.set("#FF2414"); material.emissiveIntensity = .45; }
    if (material.transparent) { material.depthWrite = false; material.forceSinglePass = true; }
    material.metalness = Math.min(material.metalness, .25);
  });
  scene.add(van);
  const body = van.getObjectByName("body")!;
  const wipers = ["left", "right"].map((side, i) => { const group = van.getObjectByName(`wiper-${side}`)!; body.add(group); return { group, poses: vehicle.wipers[i].map(q => new T.Quaternion().fromArray(q)) }; });
  const glow = lit ? glowTexture() : null;
  if (glow) body.add(createLampGlow(vehicle.lamps, dark, raining, glow));
  const wheels = ["left-front", "right-front", "left-rear", "right-rear"].map(name => van.getObjectByName(`wheel-${name}`)!);
  const staticObjects = new T.Group(); scene.add(staticObjects);
  const ground = new T.Mesh(new T.PlaneGeometry(240, 240), new T.MeshLambertMaterial({ color: dark ? "#354251" : mode === "off" ? "#93B27C" : "#B5B2A8" }));
  ground.name = "ground"; ground.rotation.x = -Math.PI / 2; ground.position.y = -.015; staticObjects.add(ground);
  if (mode === "off") { const grass = surfaceTexture("grass"); grass.repeat.set(120, 120); (ground.material as T.MeshLambertMaterial).map = grass; }
  const road = new T.Mesh(new T.PlaneGeometry(ROAD_WIDTH, 240), new T.MeshLambertMaterial({ color: dark ? "#3E4D61" : "#8798A6" }));
  road.name = "road"; road.rotation.x = -Math.PI / 2; staticObjects.add(road);
  if (mode === "off") {
    const path = new T.Mesh(new T.PlaneGeometry(1.95, 100), new T.MeshLambertMaterial({ color: dark ? "#667078" : "#CFC6B4" }));
    const gravel = surfaceTexture("asphalt"); gravel.repeat.set(.65, 33); path.material.map = gravel;
    path.name = "park-path"; path.rotation.x = -Math.PI / 2; path.position.y = .002; staticObjects.add(path);
  }
  // 接地影は縁のぼけた1枚。屋外では太陽の反対側（左・奥）へ少しずらす。影マップは使わない。
  const shadowGeometry = new T.BufferGeometry(), rings = [[.42, 1.2, .5], [.8, 1.72, .46], [1.05, 2.0, .16], [1.4, 2.4, 0]], sides = 28, points: number[] = [], alphas: number[] = [];
  const tint = dark ? [.004, .007, .014] : [.04, .06, .1];
  const drift = outdoor && weather === "clear" ? [-.42, -.24] : [0, 0];
  const corner = (ring: number, i: number) => {
    const [w, l, alpha] = rings[ring], a = i / sides * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), far = ring / 3;
    points.push(Math.sign(c) * Math.pow(Math.abs(c), .45) * w + drift[0] * far, .013, Math.sign(s) * Math.pow(Math.abs(s), .45) * l + drift[1] * far); alphas.push(...tint, alpha);
  };
  for (let i = 0; i < sides; i++) {
    for (let ring = 0; ring < 3; ring++) { corner(ring, i); corner(ring, i + 1); corner(ring + 1, i + 1); corner(ring, i); corner(ring + 1, i + 1); corner(ring + 1, i); }
    points.push(0, .013, 0); alphas.push(...tint, .5); corner(0, i + 1); corner(0, i);
  }
  shadowGeometry.setAttribute("position", new T.Float32BufferAttribute(points, 3)); shadowGeometry.setAttribute("color", new T.Float32BufferAttribute(alphas, 4));
  const shadow = new T.Mesh(shadowGeometry, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide, forceSinglePass: true }));
  shadow.name = "vehicle-shadow"; shadow.position.x = VEHICLE_LANE_X; shadow.position.y = .006; shadow.renderOrder = 1; shadow.visible = mode !== "off"; scene.add(shadow);
  const material = surfaceMaterial("plain");
  const transform = new T.Object3D();
  const traffic = new T.Group(); traffic.name = "oncoming-traffic"; traffic.visible = false;
  // 対向車は簡略版。頂点色で1meshにまとめる。
  // ホームの静止表示では追加の車geometryを作らない。
  if (mode === "working" || mode === "moving") {
    const oncoming = oncomingModel(vehicleId), source = unpackModel(oncoming.traffic), parts: T.BufferGeometry[] = [];
    source.updateMatrixWorld(true);
    source.traverse(node => {
      if (!(node instanceof T.Mesh)) return;
      const paint = node.material as T.MeshStandardMaterial;
      const color = paint.name === "Body White" ? "#90ADB6" : paint.name === "Glass" ? "#57788D" : `#${paint.color.getHexString()}`;
      parts.push(piece(node.geometry.clone().applyMatrix4(node.matrixWorld), color));
      node.geometry.dispose(); paint.dispose();
    });
    const car = new T.Mesh(join(parts), material); car.rotation.y = Math.PI; traffic.add(car);
    addVehiclePlates(car, previewTrafficVehicle, oncoming.plates);
    if (glow) car.add(createLampGlow(oncoming.lamps, dark, raining, glow));
    const contact = shadow.clone(); contact.position.x = 0; traffic.add(contact);
  }
  scene.add(traffic);
  const setPlate = addVehiclePlates(body, plate, vehicle.plates);
  const foliage = mode === "off" ? surfaceMaterial("leaves") : material, tips = mode === "off" ? surfaceMaterial("sprig") : material;
  type Prop = { mesh: T.InstancedMesh; positions: number[][]; speed: number };
  const props: Prop[] = [];
  function instances(name: string, geometry: T.BufferGeometry, positions: number[][], paint: T.Material = material, speed = 1) {
    const mesh = new T.InstancedMesh(geometry, paint, positions.length); mesh.name = name;
    // 描画範囲は固定の小さな舞台。移動後の古いbounding sphereによる消失を避ける。
    mesh.frustumCulled = false; scene.add(mesh); props.push({ mesh, positions, speed });
  }
  const town = mode === "working" || mode === "moving" ? createTown(dark, look.sky, weather) : null;
  const rain = raining ? createRain(dark, mode !== "off", mode === "off" ? 1.8 : ROAD_WIDTH) : null;
  if (rain) scene.add(rain.group);
  if (town) { scene.add(town.group); road.visible = false; }
  if (outdoor) scene.add(createSky([sky, look.sky[1], look.sky[2]]));
  if (mode === "off") {
    scene.add(createParkTown(dark, weather));
    const trees = [[-2.65, 0, .8], [2.65, 0, -3.8], [-3.5, 0, -9]], beds = [[-1.85, 0, 2], [1.9, 0, 1.5], [-1.75, 0, -2.5], [1.8, 0, -4.2], [-2, 0, -7], [2.2, 0, -8]];
    instances("tree-round", join(treeParts(0, 0, .62, 2)), trees, foliage); instances("tree-tips", join(treeTips(0, 0, .62, 2)), trees, tips);
    const shrub = () => join([bush(-.28, .3, 0, .42, "#5C8F50", 1), bush(.25, .36, .08, .45, "#74A75A", 2), bush(0, .52, -.12, .31, "#83B463", 3)]);
    instances("park-shrubs", shrub(), beds, foliage);
    instances("park-tips", join([bushTips(-.28, .3, 0, .38, "#5C8F50", 1), bushTips(.25, .36, .08, .4, "#74A75A", 2), bushTips(0, .52, -.12, .28, "#83B463", 3)]), beds, tips);
    const flowers = () => join([
      box("#7C9F7C", [0, .18, 0], [.025, .36, .025]),
      piece(new T.SphereGeometry(.05, 7, 4), "#E08F86", [0, .4, 0]),
      piece(new T.SphereGeometry(.045, 7, 4), "#E9C452", [.14, .3, .08]),
      piece(new T.SphereGeometry(.04, 7, 4), "#F1EFDC", [-.12, .34, -.05]),
    ]);
    instances("park-flowers", flowers(), [[-1.4, 0, 1.2], [1.5, 0, 2.6], [-1.4, 0, -1], [1.5, 0, -.7], [-2.1, 0, -3.5], [1.5, 0, -5.8]]);
  }
  const bench = new T.Mesh(join([
    ...[-.19, -.06, .07, .20].map(z => box("#9A7350", [0, .48, z], [1.85, .05, .105])),
    ...[.69, .81, .93].map(y => box("#A27C58", [0, y, -.25], [1.85, .105, .07])),
    ...[-.7, .7].flatMap(x => [box("#52666B", [x, .26, 0], [.07, .52, .42]), box("#52666B", [x, .72, -.25], [.07, .6, .07])]),
    box("#91714F", [0, .45, -.24], [1.75, .07, .07]),
  ]), material);
  bench.name = "bench"; bench.position.set(0, 0, 0); bench.rotation.y = -.25; bench.visible = mode === "off"; scene.add(bench);
  if (mode === "off") { road.visible = false; camera.position.set(5, REST_EYE, 7); camera.lookAt(0, REST_AIM, 0); }
  let restOrbit = 0;
  let restTouch: { name: string; index: number; elapsed: number } | null = null;
  const setRestOrbit = (angle: number) => {
    if (mode !== "off") return;
    restOrbit = T.MathUtils.clamp(angle, -.35, .35);
    const bearing = Math.atan2(5, 7) + restOrbit;
    camera.position.set(Math.sin(bearing) * Math.hypot(5, 7), REST_EYE, Math.cos(bearing) * Math.hypot(5, 7));
    camera.lookAt(0, REST_AIM, 0);
  };
  const activateRestAt = (x: number, y: number) => {
    if (mode !== "off") return false;
    scene.updateMatrixWorld(true);
    const ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2(x, y), camera);
    const hit = ray.intersectObjects([bench, ...props.filter(p => p.mesh.name === "tree-round").map(p => p.mesh)])[0];
    if (!hit) return false;
    restTouch = { name: hit.object.name, index: hit.instanceId ?? 0, elapsed: 0 };
    return true;
  };
  // 稼働前は割当車両だけを表示する。道路上に駐車している表現にしない。
  if (mode === "idle") {
    staticObjects.visible = false;
    props.forEach(prop => { prop.mesh.visible = false; });
    scene.fog = null;
  }
  let elapsed = 0;
  const update = (delta: number) => {
    elapsed += Math.min(delta, .1);
    if (restTouch) {
      restTouch.elapsed += Math.min(delta, .1);
      if (restTouch.elapsed >= 1.1) restTouch = null;
    }
    bench.position.y = restTouch?.name === "bench" ? .035 * Math.sin(Math.PI * restTouch.elapsed / 1.1) : 0;
    const moving = mode === "working" || mode === "moving";
    const distance = moving ? elapsed * 2.4 : 0;
    // 前方+Zの自車に対して対向車は-Zへ。カメラは自車の前にあるため手前から奥へ抜ける。
    // 一度に1台、22秒間隔。登場/退場位置は画角外と霧の奥に置く。
    const trafficTime = (elapsed - 3) % 22;
    traffic.visible = moving && elapsed >= 3 && trafficTime < 11;
    traffic.position.set(-VEHICLE_LANE_X, 0, 22 - trafficTime * 6);
    // タイヤと影は接地したまま、サスペンションの上の車体だけを小さく弾ませる。
    // delta=0（停止・視差効果を減らす）では姿勢も変えない。
    const phase = moving ? elapsed * Math.PI * 2 * 1.5 : 0;
    body.position.y = .018 * (1 - Math.cos(phase));
    body.rotation.set(.006 * Math.sin(phase), 0, .004 * Math.sin(phase / 2));
    wheels.forEach(w => { w.rotation.x = distance / vehicle.wheelRadius; });
    // ワイパーは払って戻る動きを繰り返す。止めたときはその場で止まる。
    const wipe = raining && moving ? (1 - Math.cos(elapsed / WIPE_SECONDS * Math.PI * 2)) / 2 : 0;
    for (const { group, poses } of wipers) { const at = wipe * (poses.length - 1), from = Math.min(Math.floor(at), poses.length - 2); group.quaternion.slerpQuaternions(poses[from], poses[from + 1], at - from); }
    rain?.update(elapsed, distance);
    town?.update(distance, elapsed);
    for (const p of props) {
      p.positions.forEach(([x, y, z], index) => {
        transform.position.set(x, y, p.speed === 0 ? z : ((z - distance * p.speed + 24) % 39 + 39) % 39 - 24);
        transform.rotation.set(0, 0, (restTouch?.name === p.mesh.name || restTouch?.name === "tree-round" && p.mesh.name === "tree-tips") && restTouch.index === index ? .08 * Math.sin(Math.PI * restTouch.elapsed / 1.1) : 0);
        transform.scale.set(1, 1, 1); transform.updateMatrix(); p.mesh.setMatrixAt(index, transform.matrix);
      });
      p.mesh.instanceMatrix.needsUpdate = true;
    }
  };
  update(0);
  return {
    scene, camera, update, setPlate, setRestOrbit, activateRestAt,
    resize(width: number, height: number) {
      camera.aspect = width / Math.max(height, 1);
      // 縦長シートでも車を切らず、上寄りに置いて下の操作領域を空ける。
      // 横並びの狭い車両枠でも、車体の左右を切らずに収める。
      camera.fov = immersive ? T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(34 / 2)) * 1.02 / camera.aspect)) : mode === "idle" ? T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(20 / 2)) * Math.max(1, 1.25 / camera.aspect))) : 34;
      if (immersive) camera.setViewOffset(width, height, 0, height * .13, width, height);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
    },
    dispose() {
      const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>();
      scene.traverse(node => { if (node instanceof T.Mesh) { geometries.add(node.geometry); (Array.isArray(node.material) ? node.material : [node.material]).forEach(m => materials.add(m)); if (node instanceof T.InstancedMesh) node.dispose(); } });
      const textures = new Set<T.Texture>();
      materials.forEach(m => { const map = (m as T.MeshBasicMaterial).map; if (map) textures.add(map); });
      textures.forEach(t => t.dispose());
      geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); scene.clear();
    },
  };
}
export type DrivingScene = ReturnType<typeof createDrivingScene>;
