# メーカーのマークの輪郭と、車体の曲面に沿わせた立体を作る処理。build-mobile-vehicle.py から使う。
# 輪郭の出典: 7社は Simple Icons（CC0）、ダイハツの D は Wikimedia Commons の Daihatsu_logo_1998.svg（パブリックドメイン表記）。
# 日産は2020年より前の、輪と横帯に NISSAN の旧マーク。マークは各社の商標で、車両の見分けのためにだけ使う。
import bmesh, bpy, math, re
import numpy as np
from mathutils import Matrix

PATHS = {
    'suzuki': 'M17.369 19.995C13.51 22.39 12 24 12 24L.105 15.705s5.003-3.715 9.186-.87l5.61 3.882.683-.453L.106 7.321s2.226-.65 6.524-3.315C10.49 1.609 12 0 12 0l11.895 8.296s-5.003 3.715-9.187.87L9.1 5.281l-.683.454L23.893 16.68s-2.224.649-6.524 3.315Z',
    'honda': 'M23.902 6.87c-.33-3.218-2.47-3.895-4.354-4.204-.946-.16-2.63-.3-3.716-.34-.946-.06-3.168-.09-3.835-.09-.657 0-2.89.03-3.835.09-1.076.04-2.77.18-3.716.34C2.563 2.985.42 3.66.092 6.87c-.08.877-.1 2.023-.09 3.248.03 2.031.2 3.406.3 4.363.07.657.338 2.62.687 3.636.478 1.395.916 1.803 1.424 2.222.937.757 2.471.996 2.79 1.056 1.733.31 5.24.368 6.784.368 1.544 0 5.05-.05 6.784-.368.329-.06 1.863-.29 2.79-1.056.508-.419.946-.827 1.424-2.222.35-1.016.628-2.979.698-3.636.1-.957.279-2.332.299-4.363.04-1.225.01-2.371-.08-3.248m-1.176 5.4c-.19 2.57-.418 4.104-.747 5.22-.29.976-.637 1.623-1.165 2.092-.867.787-2.063.956-2.76 1.056-1.514.23-4.055.3-6.057.3-2.002 0-4.543-.08-6.057-.3-.697-.1-1.893-.269-2.76-1.056-.518-.469-.876-1.126-1.155-2.093-.329-1.105-.558-2.65-.747-5.22-.11-1.543-.09-4.054.08-5.4.258-2.011 1.255-3.018 3.387-3.396.996-.18 2.34-.31 3.606-.37 1.016-.07 2.7-.1 3.636-.09.936-.01 2.62.03 3.636.09 1.275.06 2.61.19 3.606.37 2.142.378 3.139 1.395 3.388 3.397.199 1.345.229 3.856.11 5.4m-5.202-8.39c-.548 2.462-.767 3.588-1.216 5.37-.428 1.715-.767 3.298-1.335 4.065-.587.777-1.365.947-1.893 1.006-.279.03-.478.04-1.066.05-.596 0-.796-.02-1.075-.05-.528-.06-1.315-.229-1.892-1.006-.578-.767-.907-2.35-1.335-4.064-.47-1.773-.678-2.91-1.236-5.37 0 0-.548.02-.797.04-.329.02-.588.05-.867.09.343 5.372.692 11.079 1.126 16.13a21.983 21.983 0 002.39.169c.33-1.266.748-3.02 1.207-3.767.378-.608.966-.677 1.295-.717.518-.07.956-.08 1.165-.08.2-.01.637 0 1.165.08.33.05.917.11 1.295.717.47.747.877 2.5 1.206 3.766 0 0 .358-.01 1.165-.05.41-.018.82-.058 1.226-.12.458-5.39.785-10.728 1.126-16.128-.28-.04-.538-.07-.867-.09-.23-.02-.787-.04-.787-.04z',
    'mazda': 'M11.999 12.876c-.036 0-.105-.046-.222-.26a7.531 7.531 0 00-1.975-2.353A8.255 8.255 0 007.7 9.065a17.945 17.945 0 00-.345-.136c-1.012-.4-2.061-.813-3.035-1.377A8.982 8.982 0 014 7.362c.194-.34.42-.665.67-.962a6.055 6.055 0 011.253-1.131 7.126 7.126 0 011.618-.806c1.218-.434 2.677-.647 4.458-.649 1.783.002 3.241.215 4.459.65a7.097 7.097 0 011.619.805c.471.319.892.699 1.253 1.13.25.298.475.623.67.963-.103.064-.212.129-.32.192-.976.564-2.023.977-3.037 1.376l-.345.136a8.26 8.26 0 00-2.1 1.198 7.519 7.519 0 00-1.975 2.354c-.117.213-.187.259-.224.259m0 7.072c-1.544-.002-2.798-.129-3.83-.387-1.013-.252-1.855-.64-2.576-1.188a5.792 5.792 0 01-1.392-1.537 7.607 7.607 0 01-.81-1.768 10.298 10.298 0 01-.467-2.983c0-.674.047-1.313.135-1.901 1.106.596 2.153.895 3.08 1.16l.215.06c1.29.371 2.314.857 3.135 1.488.475.368.89.793 1.23 1.264.369.508.663 1.088.877 1.725.096.289.2.468.403.468.207 0 .308-.18.405-.468a6.124 6.124 0 012.107-2.988c.82-.632 1.845-1.118 3.135-1.489l.216-.06c.926-.265 1.973-.564 3.078-1.16.09.589.136 1.227.136 1.9 0 .458-.046 1.664-.465 2.984a7.626 7.626 0 01-.809 1.768 5.789 5.789 0 01-1.396 1.537c-.723.548-1.565.936-2.574 1.188-1.035.258-2.288.385-3.833.387m9.692-14.556c-1.909-2.05-4.99-2.99-9.692-2.995-4.7.005-7.781.944-9.69 2.994C.89 6.913 0 9.018 0 11.874c0 1.579.39 5.6 3.564 7.676 1.9 1.242 4.354 2.046 8.435 2.052 4.083-.006 6.536-.81 8.437-2.052C23.609 17.474 24 13.452 24 11.874c0-2.848-.897-4.968-2.31-6.483Z',
    'mitsubishi': 'M8 22.38H0l4-6.92h8zm8 0h8l-4-6.92h-8zm0-13.84l-4-6.92-4 6.92 4 6.92Z',
    'subaru': 'M1.431 10.415l4.597-.784 1.384-3.003L8.794 9.63l4.596.784-4.596.792-1.378 3.01-1.384-3.01zm10.106 2.289l2.028-.356.605-1.359.606 1.359 2.028.356-2.028.35-.606 1.36-.605-1.36zm4.196-3.621l2.028-.35.605-1.365.606 1.364 2.028.35-2.028.357-.606 1.36-.606-1.36zM13.57 15.51l2.02-.35.607-1.365.612 1.365 2.027.35-2.027.357-.612 1.36-.606-1.36zm-6.23.491l2.028-.35.612-1.366.605 1.366 2.028.35-2.028.357-.605 1.359-.612-1.359zm10.196-3.353l2.022-.357.605-1.359.612 1.359 2.028.357-2.028.35-.612 1.357-.606-1.357Z',
    'toyota': 'M12 3.848C5.223 3.848 0 7.298 0 12c0 4.702 5.224 8.152 12 8.152S24 16.702 24 12c0-4.702-5.223-8.152-12-8.152zm7.334 3.839c0 1.08-1.725 1.913-4.488 2.246-.26-2.58-1.005-4.279-1.963-4.913 2.948.184 6.45 1.227 6.45 2.667zM12 16.401c-.96 0-1.746-1.5-1.808-4.389.577.047 1.18.072 1.808.072.628 0 1.23-.025 1.807-.072-.061 2.89-.847 4.389-1.807 4.389zm0-6.308c-.59 0-1.155-.019-1.69-.054.261-1.728.92-3.15 1.69-3.15.77 0 1.428 1.422 1.689 3.15-.535.034-1.099.054-1.689.054zm-.882-5.075c-.956.633-1.706 2.333-1.964 4.915C6.391 9.6 4.665 8.767 4.665 7.687c0-1.44 3.504-2.49 6.453-2.669zM2.037 11.68a5.265 5.265 0 011.048-3.164c.27 1.547 2.522 2.881 5.972 3.37V12c0 3.772.879 6.203 2.087 6.97-5.107-.321-9.107-3.48-9.107-7.29zm10.823 7.29c1.207-.767 2.087-3.198 2.087-6.97v-.115c3.447-.488 5.704-1.826 5.972-3.37a5.26 5.26 0 011.049 3.165c-.004 3.81-4.008 6.969-9.109 7.29z',
    'daihatsu': 'M166.7,41.7c-14.6-6.3-39.2-10.4-63.5-12.5c-25.2-2.5-58.7-3.2-77.2-3l39.5,39.5c7.8-0.6,15.1-1.2,22.1-1.9L56,32.2h3.4l3.4,0l7.1,0.1l7.3,0.2l7.5,0.3l7.6,0.4l7.6,0.5l7.6,0.6l7.5,0.7l7.4,0.8l7.2,0.9l3.5,0.5l3.4,0.6l3.3,0.5L143,39l3.2,0.6l3.1,0.7l3,0.7l2.8,0.8l2.7,0.8l2.6,0.8l2.4,0.9l2.3,0.9c2.2,0.9,4,1.7,4,3.3c0,2.2-4.8,3.8-9.3,5.2c-17.5,5.5-48.8,11.8-94.6,15.1L22.6,26.2c-4.1,0.1-7.6,0.2-10.1,0.4l43.9,43.8L44.5,87.8c70.9-11.2,103-22.4,117.2-29c3.1-1.4,11.8-5.3,11.8-10.5C173.5,45.3,170.6,43.4,166.7,41.7z',
}
# 旧日産マークの文字。横1.5×縦1の枠に置いた線。
LETTERS = {'N': [[(0, 0), (0, 1), (1.5, 0), (1.5, 1)]], 'I': [[(0, 0), (0, 1)]], 'A': [[(0, 0), (.75, 1), (1.5, 0)], [(.36, .3), (1.14, .3)]],
           'S': [[(1.5, 1), (.12, 1), (0, .9), (0, .62), (.12, .52), (1.38, .52), (1.5, .4), (1.5, .1), (1.38, 0), (0, 0)]]}

def outline(d, steps):
    """SVGのパスを、上がプラスの折れ線の組にする。"""
    tokens = re.findall(r'[A-Za-z]|[-+]?(?:\d*\.\d+|\d+)(?:e[-+]?\d+)?', d); i = 0; loops = []; p = start = np.zeros(2); cmd = ''; last = None
    def flag():  # 円弧の2つの旗は区切りなしで続けて書かれる
        nonlocal i; t = tokens[i]
        if len(t) > 1: tokens[i:i + 1] = [t[0], t[1:]]
        i += 1; return t[0] == '1'
    def number(): nonlocal i; i += 1; return float(tokens[i - 1])
    def point(rel): v = np.array([number(), number()]); return p + v if rel else v
    while i < len(tokens):
        if tokens[i].isalpha(): cmd = tokens[i]; i += 1
        rel, c = cmd.islower(), cmd.upper()
        if c == 'Z': p = start; last = None; continue
        if c == 'M': p = start = point(rel); loops.append([p]); cmd = 'l' if rel else 'L'; last = None; continue
        if loops[-1][0] is not start and not np.allclose(loops[-1][0], start): loops.append([p])
        if c in 'LHV':
            q = point(rel) if c == 'L' else np.array([number() + (p[0] if rel else 0), p[1]]) if c == 'H' else np.array([p[0], number() + (p[1] if rel else 0)])
            loops[-1].append(q); last = None
        elif c in 'CS':
            a = point(rel) if c == 'C' else p if last is None else 2 * p - last; b, q = point(rel), None; q = point(rel)
            for t in np.linspace(0, 1, steps + 1)[1:]: loops[-1].append((1 - t) ** 3 * p + 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3 * q)
            last = b
        elif c == 'A':
            r = number(); number(); number(); large, sweep = flag(), flag(); q = point(rel); d2 = q - p; h = np.hypot(*d2) / 2; r = max(r, h)
            side = (1 if large != sweep else -1) * math.sqrt(max(0, r * r - h * h)); mid = (p + q) / 2 + side * np.array([-d2[1], d2[0]]) / (2 * h)
            s, e = (math.atan2(*(v - mid)[::-1]) for v in (p, q)); turn = (e - s) % (2 * math.pi); turn = turn if sweep else turn - 2 * math.pi
            for t in np.linspace(0, 1, max(2, steps // 2) + 1)[1:]: loops[-1].append(mid + r * np.array([math.cos(s + turn * t), math.sin(s + turn * t)]))
            last = None
        else: raise ValueError(cmd)
        p = q
    result = []
    for loop in loops:
        a = np.array(loop) * [1, -1]; keep = np.hypot(*(a - np.roll(a, 1, 0)).T) > 1e-4; result.append(a[keep])
    return result

def ellipse(w, h, n): t = np.linspace(0, 2 * math.pi, n, endpoint=False); return np.stack([w / 2 * np.cos(t), h / 2 * np.sin(t)], 1)
def fit(loops, width, center=(0, 0)):
    a = np.concatenate(loops); lo, hi = a.min(0), a.max(0); return [(v - (lo + hi) / 2) * width / (hi[0] - lo[0]) + center for v in loops]
def box(w, h): return np.array([(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)])
def stroke(points, w):  # 折れ線に太さを付ける。角は留め継ぎ。
    p = np.array(points, float); d = np.diff(p, axis=0); d /= np.hypot(*d.T)[:, None]; n = np.stack([-d[:, 1], d[:, 0]], 1); side = []
    for k in range(len(p)):
        a, b = n[max(k - 1, 0)], n[min(k, len(n) - 1)]; m = (a + b) / max(.35, 1 + a @ b); side.append(m * w / 2)
    side = np.array(side); return np.concatenate([p + side, (p - side)[::-1]])

def design(brand, w, detail):
    """(輪郭の組, 縁の幅, 面の高さmm, 材質) の並び。幅wはマーク全体の横幅mm。"""
    n = 72 if detail else 24; s = (14 if brand == 'toyota' else 8) if detail else 3; metal, dark, fill = 'Emblem', 'Emblem Ink', 'Badge Fill'
    if brand == 'daihatsu':
        h = w / 1.5; ring = w * .062
        return [([ellipse(w, h, n), ellipse(w - 2 * ring, h - 2 * ring, n)], ring * .3, 0, metal), (fit(outline(PATHS[brand], s), w * .74, (-w * .012, -w * .012)), w * .009, 0, metal)]
    if brand == 'nissan':
        d = w * .83; ring = d * .105; bar = w * .175; parts = [([ellipse(d, d, n), ellipse(d - 2 * ring, d - 2 * ring, n)], ring * .28, -.6, metal), ([box(w, bar)], bar * .1, .4, metal)]
        gap, x, cap = .42, 0, bar * .5; run = []
        for c in 'NISSAN':
            width = 0 if c == 'I' else 1.5
            for line in LETTERS[c]: run.append([(x + px, py - .5) for px, py in line])
            x += width + gap
        total = x - gap; k = w * .74 / total
        return parts + [([stroke([(px * k - total * k / 2, py * cap) for px, py in line], cap * .23)], 0, .75, dark) for line in run]
    if brand == 'subaru':
        h = w * .56; ring = w * .038; scale = (w - 2 * ring) / 22.4
        return [([ellipse(w, h, n), ellipse(w - 2 * ring, h - 2 * ring, n)], ring * .3, 0, metal), ([ellipse(w - ring, h - ring, n)], 0, -1.2, fill)] + [([(v - [12, -12]) * scale], 0, -.4, metal) for v in outline(PATHS[brand], s)]
    loops = fit(outline(PATHS[brand], s), w)
    if brand == 'mitsubishi': return [([v], w * .022, 0, metal) for v in loops]
    return [(loops, w * {'suzuki': .03, 'honda': .014, 'mazda': .016, 'toyota': .004}[brand], 0, metal)]

def solid(loops, bevel, thick, detail):
    """縁を丸めた板。表面は z=0、裏は z=-thick で、裏の面は作らない。"""
    curve = bpy.data.curves.new('mark', 'CURVE'); curve.dimensions = '2D'; curve.fill_mode = 'BOTH'
    curve.extrude = thick; curve.bevel_depth = bevel; curve.offset = -bevel; curve.bevel_resolution = 1 if detail else 0
    for loop in loops:
        s = curve.splines.new('POLY'); s.points.add(len(loop) - 1); s.use_cyclic_u = True
        for q, v in zip(s.points, loop): q.co = (*v, 0, 1)
    o = bpy.data.objects.new('mark', curve); bpy.context.scene.collection.objects.link(o)
    mesh = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); bpy.data.objects.remove(o)
    v = [tuple(x.co) for x in mesh.vertices]; top = max(z for _, _, z in v)
    faces = [tuple(f.vertices) for f in mesh.polygons if max(v[i][2] for i in f.vertices) > -thick * .5]  # 裏側は捨てる
    used = sorted({i for f in faces for i in f}); at = {i: k for k, i in enumerate(used)}
    return [(v[i][0], v[i][1], max(v[i][2] - top, -thick)) for i in used], [tuple(at[i] for i in f) for f in faces]

def triangles(mesh):
    mesh.calc_loop_triangles(); co = np.empty(len(mesh.vertices) * 3); mesh.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    ix = np.empty(len(mesh.loop_triangles) * 3, int); mesh.loop_triangles.foreach_get('vertices', ix); return co, ix.reshape(-1, 3)

def region(mesh, spec):  # 旧マークが占める三角形
    co, ix = triangles(mesh); c = co[ix].mean(1); rx, rz = spec['clear'][0] / 2 + 2, spec['clear'][1] / 2 + 2
    front = c[:, 1] < 0 if spec['side'] == 'front' else c[:, 1] > 0
    dx, dz = abs(c[:, 0] - spec['x']) / rx, abs(c[:, 2] - spec['z']) / rz
    return co, ix, front & (dx * dx + dz * dz < 1 if spec['brand'] in ('daihatsu', 'subaru') else (dx < 1) & (dz < 1))

def clear(mesh, spec):
    _, ix, hit = region(mesh, spec); bm = bmesh.new(); bm.from_mesh(mesh); bm.faces.ensure_lookup_table()
    if len(bm.faces) != len(hit): raise RuntimeError('三角形だけの部品ではない')
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.flatnonzero(hit)], context='FACES'); bm.to_mesh(mesh); bm.free()

def seat(mesh, spec):
    """旧マークの表面に当てた曲面 y(x,z)。車体の丸みと傾きをそのまま使う。"""
    co, ix, hit = region(mesh, spec); t = co[ix[hit]]; n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]); length = np.linalg.norm(n, axis=1); sign = -1 if spec['side'] == 'front' else 1
    face = t[(sign * n[:, 1] > .75 * length) & (length > 0)].reshape(-1, 3)
    if len(face) < 12: raise RuntimeError(f"旧マークの面が見つからない: {spec}")
    basis = lambda x, z: np.stack([np.ones_like(x), x, z, x * x, z * z], 1)
    x, y, z = (face[:, 0] - spec['x']) / 50, face[:, 1], (face[:, 2] - spec['z']) / 50; use = np.ones(len(y), bool)
    for _ in range(6):  # 彫りの底など奥の面を外しながら当てる
        k = np.linalg.lstsq(basis(x[use], z[use]), y[use], rcond=None)[0]; off = sign * (y - basis(x, z) @ k); use = off > -.6 if (off > -.6).sum() > 12 else use
    return lambda px, pz: basis((px - spec['x']) / 50, (pz - spec['z']) / 50) @ k

def emblem(spec, surface, detail):
    """材質ごとの Blender メッシュ（mm、CADと同じ軸）。"""
    sign = -1 if spec['side'] == 'front' else 1; out = {}
    for loops, bevel, height, material in design(spec['brand'], spec['width'], detail):
        v, f = solid(loops, bevel, 5 + height, detail); v = np.array(v)
        x = spec['x'] - sign * v[:, 0]; z = spec['z'] + v[:, 1]; y = surface(x, z) + sign * (v[:, 2] + height + spec.get('lift', .6))
        if spec.get('ink') and material == 'Emblem': material = 'Emblem Ink'
        lists = out.setdefault(material, ([], [])); base = len(lists[0]); lists[0].extend(map(tuple, np.stack([x, y, z], 1))); lists[1].extend(tuple(base + i for i in q) for q in f)
    result = []
    for material, (v, f) in out.items():
        mesh = bpy.data.meshes.new('emblem ' + material); mesh.from_pydata(v, [], f); mesh.update(); result.append((material, mesh))
    return result
