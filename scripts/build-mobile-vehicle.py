# 軽バン・軽トラのSTL（3D Buildsの書き出し、mm・Z上・前が-Y）から、アプリ用と対向車用のGLBを作る。
# 車種ごとの配置は scene/source/<id>.placement.json に置く（mm、CADと同じ軸）。
# メーカーのマークは、配置の emblems の位置と幅で vehicle_emblems.py の輪郭から作り、CADの旧マークと差し替える。
# 面の向きは広い面を優先して決める（細い三角形に引かれて塗装面の陰影が乱れないようにするため）。
# 部品の三角形上限は、配置の limits（例 {"badges": [1400, 260]}）で車種ごとに変えられる。
# Blender --background --factory-startup --python scripts/build-mobile-vehicle.py -- <stl-rawのパス> <placement.json>
import bmesh, bpy, json, math, os, sys
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import vehicle_emblems

RAW, PLACEMENT = sys.argv[sys.argv.index('--') + 1:][:2]
OUT, SPEC = os.path.dirname(os.path.abspath(PLACEMENT)), json.load(open(PLACEMENT))
OPTIONAL = {'badge_fill', 'tail_clear', 'slide_rail', 'cargo', 'cargo_metal', 'canvas', 'chassis', 'underbody'}  # 車種によって無い部品
RADIUS, WIDTH = SPEC['tire']['radius'], SPEC['tire']['width']
T = Matrix.Translation
FRONT_PLATE, REAR_PLATE = T(SPEC['plates']['front']), T(SPEC['plates']['rear']) @ Matrix.Rotation(math.pi, 4, 'Z')
WHEELS = SPEC['wheels']
MATERIALS = {  # 色, 不透明度, 粗さ, 金属感
    'Body White': ('#f1f2f1', 1, .42, .02), 'Window Rubber': ('#1a1c1d', 1, .8, 0), 'Glass': ('#8fa5a8', .35, .2, 0),
    'Panel Seam': ('#3a3e40', 1, .9, 0), 'Chrome': ('#a9adb0', 1, .35, .25), 'Headlight Lens': ('#c9ced1', 1, .3, .2),
    'Headlight Cover': ('#e6eef2', .16, .15, 0), 'Indicator': ('#f0932b', 1, .4, 0), 'Rear Red Lens': ('#b3161b', 1, .35, 0),
    'Rear Reverse Lens': ('#e9edee', 1, .35, 0), 'Cabin Interior': ('#2a2d30', 1, .9, 0), 'Mirror Glass': ('#aebcc4', 1, .2, .2),
    'Badge Fill': (SPEC.get('badge_fill', '#2a2d30'), 1, .5, .1),
    'Emblem': ('#b9bec2', 1, .3, .25), 'Emblem Ink': ('#1b1d1f', 1, .6, 0),
    'Canvas': ('#4b5138', 1, .95, 0), 'Underbody': ('#25282a', 1, .9, 0),  # 軽トラの幌と床下
    'Plate': ('#111213', 1, .6, 0), 'Tire': ('#1a1b1c', 1, .95, 0), 'Steel Wheel': ('#b3b9bd', 1, .45, .25)}
for part, color in SPEC.get('colors', {}).items(): MATERIALS['Paint ' + part] = (color, 1, .75, 0)  # 車種ごとの部品色
# STL, 配置, 自車の三角形上限, 対向車の上限(0=省く), 材質, 所属
# 座席とハンドルは、窓を不透明に塗るアプリでは映らないため入れない。ナンバーの文字は実行時に画像で重ねる。
PARTS = [
    ('body', None, 9000, 3400, 'Body White', 'body'), ('window_rubber', None, 1500, 480, 'Window Rubber', 'body'),
    ('window_glass', None, 600, 240, 'Glass', 'body'), ('panel_gaps', None, 1700, 0, 'Panel Seam', 'body'),
    ('slide_rail', None, 60, 0, 'Chrome', 'body'), ('lamp_bezel', None, 500, 0, 'Window Rubber', 'body'),
    ('lamp_reflector', None, 900, 120, 'Headlight Lens', 'body'), ('lamp_cover', None, 300, 0, 'Headlight Cover', 'body'),
    ('indicators', None, 48, 24, 'Indicator', 'body'), ('tail_red', None, 300, 80, 'Rear Red Lens', 'body'),
    ('tail_clear', None, 160, 0, 'Rear Reverse Lens', 'body'), ('interior', None, 1400, 100, 'Cabin Interior', 'body'),
    ('wipers', None, 480, 0, 'Window Rubber', 'body'), ('trim', None, 1500, 260, 'Window Rubber', 'body'),
    ('mirror_glass', None, 50, 0, 'Mirror Glass', 'body'), ('badges', None, 2400, 0, 'Chrome', 'body'),
    ('badge_fill', None, 300, 0, 'Badge Fill', 'body'),  # マークの地色。日産とスバルだけにある
    # 軽トラだけにある部品
    ('cargo', None, 3600, 900, 'Body White', 'body'), ('cargo_metal', None, 700, 0, 'Chrome', 'body'),
    ('canvas', None, 1500, 400, 'Canvas', 'body'), ('chassis', None, 900, 240, 'Body White', 'body'),
    ('underbody', None, 700, 240, 'Underbody', 'body'),
    ('plate_front', FRONT_PLATE, 40, 12, 'Plate', 'body'), ('plate_rear', REAR_PLATE, 40, 12, 'Plate', 'body'),
    ('tire', None, 960, 180, 'Tire', 'wheel'), ('left_front.rim', None, 1300, 220, 'Steel Wheel', 'wheel'),
    ('left_front.cap', None, 96, 0, 'Window Rubber', 'wheel')]

def linear(c): return ((c + .055) / 1.055) ** 2.4 if c > .04045 else c / 12.92

def tire(sides):  # 溝を省いた断面と、穴の奥に見える暗い円盤
    profile = [(-60, 176), (-72.5, 205), (-71, 240), (-58, 263), (-44, 268.5), (44, 268.5), (58, 263), (71, 240), (72.5, 205), (60, 176)]
    profile = [(x * WIDTH / 145, r if r < 200 else 176 + (r - 176) * (RADIUS - 176) / 92.5) for x, r in profile]
    ring = lambda x, r: [(x, r * math.cos(2 * math.pi * j / sides), r * math.sin(2 * math.pi * j / sides)) for j in range(sides)]
    v = [p for x, r in profile for p in ring(x, r)]; k = len(profile); f = []
    for i in range(k):
        for j in range(sides):
            n = (j + 1) % sides; f.append((i * sides + j, i * sides + n, (i + 1) % k * sides + n, (i + 1) % k * sides + j))
    base = len(v); v += ring(-18, 178); f.append(tuple(base + j for j in range(sides)))
    mesh = bpy.data.meshes.new('tire'); mesh.from_pydata(v, [], f); mesh.update()
    o = bpy.data.objects.new('tire', mesh); bpy.context.scene.collection.objects.link(o); return o

def skin(part):  # 部品の外側を向いた面だけの、向き(面積つき)・中心・三角形
    bpy.ops.wm.stl_import(filepath=os.path.join(RAW, part + '.stl')); o = bpy.context.object
    co, ix = vehicle_emblems.triangles(o.data); bpy.data.objects.remove(o); t = co[ix]; n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); c = t.mean(1)
    outward = n[:, 0] * c[:, 0] + n[:, 2] * (c[:, 2] - 900) + n[:, 1] * np.sign(c[:, 1]) * np.maximum(0, abs(c[:, 1]) - 900)
    return n[outward > 0], c[outward > 0], t[outward > 0]

def surface(part):
    _, _, t = skin(part); return BVHTree.FromPolygons([tuple(p) for p in t.reshape(-1, 3)], [(i, i + 1, i + 2) for i in range(0, len(t) * 3, 3)])

def raise_seams(mesh, distance):  # 溝の底の線を外板すれすれへ出し、斜めから見ても消えないようにする
    n, c, _ = skin('body'); tree = KDTree(len(c)); [tree.insert(p, i) for i, p in enumerate(c)]; tree.balance()
    rail = surface('slide_rail') if os.path.exists(os.path.join(RAW, 'slide_rail.stl')) else None  # レールの下の溝は動かさず、銀色を残す
    for v in mesh.vertices:
        if rail and rail.find_nearest(v.co)[3] < 14: continue
        w = n[[i for _, i, _ in tree.find_range(v.co, 45)] or [tree.find(v.co)[1]]].sum(0); v.co += Vector(w / np.linalg.norm(w) * distance)
    mesh.update()

def fill_reflector(mesh):  # 反射板に深い段を彫った車（配置の fill_lamp）だけ、段を浅くして灯体の縁が櫛状に見えないようにする
    tree = surface('lamp_cover'); near = [tree.find_nearest(v.co) for v in mesh.vertices]
    for v, (point, _, _, depth) in zip(mesh.vertices, near):
        if depth > 10.5: v.co -= (v.co - point) / depth * (depth - 10.5) * .85  # 前後の順は変えない
    mesh.update()
    n, _, t = skin('lamp_cover'); n = n / np.linalg.norm(n, axis=1)[:, None]  # 段の切れ目はカバーに沿った面で塞ぐ
    keys = [tuple(np.round(p, 2)) for p in t.reshape(-1, 3)]; ids = {k: i for i, k in enumerate(dict.fromkeys(keys))}; lean = np.zeros((len(ids), 3))
    for k, w in zip(keys, np.repeat(n, 3, 0)): lean[ids[k]] += w
    back = np.array(list(ids)) - lean / np.maximum(np.linalg.norm(lean, axis=1), 1e-6)[:, None] * 11.5
    faces = [tuple(ids[k] for k in keys[i:i + 3]) for i in range(0, len(keys), 3)]; plate = bpy.data.meshes.new('plate')
    plate.from_pydata(back.tolist(), [], [f for f in faces if len(set(f)) == 3]); bm = bmesh.new(); bm.from_mesh(mesh); bm.from_mesh(plate); bm.to_mesh(mesh); bm.free(); mesh.update()

def only(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o

def build(name, column):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    link = bpy.context.scene.collection.objects.link
    materials = {}
    for key, (color, alpha, rough, metal) in MATERIALS.items():
        m = materials[key] = bpy.data.materials.new(key); m.use_nodes = True
        rgb = [linear(int(color[i:i + 2], 16) / 255) for i in (1, 3, 5)]
        b = m.node_tree.nodes['Principled BSDF'].inputs
        b['Base Color'].default_value = (*rgb, 1); b['Alpha'].default_value = alpha; b['Roughness'].default_value = rough; b['Metallic'].default_value = metal
        if alpha < 1: m.surface_render_method = 'BLENDED'
    root = {'body': bpy.data.objects.new('body', None)}; link(root['body'])
    for key, (x, y, turn) in WHEELS.items():
        e = root[key] = bpy.data.objects.new(key, None); link(e); e.location = (x / 1000, y / 1000, RADIUS / 1000)
    total, surfaces = 0, {}
    for part in PARTS:
        source, place, material, group = part[0], part[1], part[4], part[5]
        limit = SPEC.get('limits', {}).get(source, part[2:4])[column - 2]
        if not limit or source in OPTIONAL and not os.path.exists(os.path.join(RAW, source + '.stl')): continue
        if source == 'tire': o = tire(44 if column == 2 else 12)
        else: bpy.ops.wm.stl_import(filepath=os.path.join(RAW, source + '.stl')); o = bpy.context.object
        if place: o.data.transform(place)
        only(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=.01)
        bpy.ops.object.mode_set(mode='OBJECT')
        for mark in SPEC.get('emblems', []):
            if source not in ('badges', 'badge_fill', 'trim') or (source == 'trim') != bool(mark.get('ink')): continue
            if source != 'badge_fill': surfaces[id(mark)] = vehicle_emblems.seat(o.data, mark)
            vehicle_emblems.clear(o.data, mark)
        if not o.data.polygons: bpy.data.objects.remove(o); continue
        if source == 'panel_gaps' and 'drop_gaps' in SPEC:  # 溝ではなく壁の裏に広がった面を外す
            lo, hi = SPEC['drop_gaps']; bm = bmesh.new(); bm.from_mesh(o.data)
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if all(a < c < b for a, c, b in zip(lo, f.calc_center_median(), hi))], context='FACES'); bm.to_mesh(o.data); bm.free()
        if source == 'panel_gaps' and column == 2: raise_seams(o.data, 2.7)
        if source == 'lamp_reflector' and column == 2 and SPEC.get('fill_lamp'): fill_reflector(o.data)
        only(o); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        if source == 'tire': bpy.ops.mesh.normals_make_consistent(inside=False)
        else: bpy.ops.mesh.dissolve_limited(angle_limit=math.radians(.6))
        bpy.ops.mesh.quads_convert_to_tris(quad_method='BEAUTY', ngon_method='BEAUTY'); bpy.ops.object.mode_set(mode='OBJECT')
        count = len(o.data.polygons)
        if count > limit:
            d = o.modifiers.new('d', 'DECIMATE'); d.ratio = limit / count; bpy.ops.object.modifier_apply(modifier='d')
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(32))
        if source != 'tire':
            m = o.modifiers.new('n', 'WEIGHTED_NORMAL'); m.keep_sharp = True; m.weight = 50; bpy.ops.object.modifier_apply(modifier='n')
        o.data.transform(Matrix.Scale(.001, 4))
        o.data.materials.clear(); o.data.materials.append(materials['Paint ' + source if source in SPEC.get('colors', {}) else material]); o.name = source
        targets = [('body', 0)] if group == 'body' else [(k, w[2]) for k, w in WHEELS.items()]
        for key, turn in targets:
            q = o.copy(); q.data = o.data.copy(); q.data.transform(Matrix.Rotation(math.radians(turn), 4, 'Z')); link(q); q.parent = root[key]; q.name = f'{key}:{source}'
            total += len(q.data.polygons)
        bpy.data.objects.remove(o)
    for mark in SPEC.get('emblems', []):
        if id(mark) not in surfaces: continue  # 対向車ではマークの部品ごと省く車種が多い
        for k, (material, mesh) in enumerate(vehicle_emblems.emblem(mark, surfaces[id(mark)], column == 2)):
            mesh.transform(Matrix.Scale(.001, 4)); q = bpy.data.objects.new(f"body:emblem_{mark['side']}_{k}", mesh); link(q); q.parent = root['body']; mesh.materials.append(materials[material])
            only(q); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.quads_convert_to_tris(); bpy.ops.object.mode_set(mode='OBJECT')
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(14)); total += len(mesh.polygons)
    path = os.path.join(OUT, name); bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True, export_texcoords=False)
    print('BUILT', name, total, os.path.getsize(path))

build(SPEC['source'] + '.glb', 2)
build(SPEC['source'] + '-traffic.glb', 3)
