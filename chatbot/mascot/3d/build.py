"""ปั้นน้องสำเภา 3D จากภาพต้นฉบับ → samphao.glb (เว็บ) และ samphao-full.glb (เปิดในโปรแกรม 3D ทั่วไป)
ใช้: python build.py <ภาพต้นฉบับ 1320x1320 พื้นใส> <โฟลเดอร์ผลลัพธ์>   ต้องมี numpy scipy pillow opencv-python-headless
หน่วยในโค้ดเป็นพิกเซลของภาพ แกน z ชี้เข้าหาผู้ชม · แยกชิ้น: ลำเรือ ตา ปาก แขน ใบเรือ 3 ใบ เก๋ง หัวเรือ คลื่น
"""
import io, json, struct, sys
import cv2
import numpy as np
from PIL import Image
from scipy import ndimage as nd

SRC, OUT = sys.argv[1], sys.argv[2]
img = np.array(Image.open(SRC).convert('RGBA'))
S = img.shape[0]
assert img.shape == (1320, 1320, 4)
rgb, solid = img[..., :3].copy(), img[..., 3] > 127
yy, xx = np.mgrid[0:S, 0:S]
CX, BASE, UNIT, AXIS = 660, 1280, 330.0, 663  # AXIS = แกนสมมาตรของลำเรือ


def poly(points):
    m = np.zeros((S, S), np.uint8)
    cv2.fillPoly(m, [np.array(points, np.int32)], 1)
    return m > 0


def largest(m):
    lab, n = nd.label(m)
    return lab == 1 + np.argmax(nd.sum(m, lab, range(1, n + 1))) if n else m


# ---------- แยกชิ้น ----------
arm = solid & (poly([(30, 870), (178, 870), (176, 960), (200, 985), (246, 995), (290, 1005), (298, 1050), (275, 1092), (30, 1092)]))
arm &= ~poly([(172, 860), (200, 945), (212, 992), (246, 1000), (246, 860)])
arm = largest(arm)
crest = [(274, 1300), (274, 1215), (285, 1185), (312, 1166), (345, 1167), (372, 1178), (394, 1199), (418, 1204), (450, 1215), (490, 1234), (530, 1241), (560, 1233), (590, 1205), (620, 1181), (655, 1170),
         (690, 1171), (720, 1182), (742, 1205), (750, 1230), (775, 1240), (805, 1240), (840, 1225), (870, 1208), (905, 1206), (925, 1184), (955, 1167), (985, 1162), (1015, 1168), (1040, 1192), (1050, 1220), (1050, 1300)]
wave = solid & poly(crest)
prow_l = solid & poly([(70, 680), (150, 680), (146, 752), (164, 775), (164, 810), (140, 826), (110, 826), (70, 790)])
prow_r = solid & poly([(1250, 672), (1190, 672), (1186, 752), (1168, 775), (1166, 806), (1190, 828), (1215, 828), (1260, 790)])
deck = [(140, 752), (175, 757), (205, 768), (232, 783), (255, 803), (285, 823), (325, 838), (370, 846), (450, 849), (520, 845), (600, 840), (660, 838), (720, 840), (800, 845), (870, 849), (950, 847), (1000, 838), (1040, 822), (1070, 800), (1095, 780), (1125, 765), (1160, 755), (1186, 752)]
hull_zone = poly(deck + [(1230, 830), (1230, 1300), (100, 1300), (100, 830)])
sail_zone = poly([(330, 20), (1010, 20), (1000, 420), (962, 560), (955, 716), (905, 712), (860, 686), (705, 664), (705, 702), (618, 702), (618, 664), (460, 686), (400, 702), (352, 706), (345, 560), (330, 410)])
side_l = poly([(100, 380), (345, 380), (346, 470), (352, 690), (376, 750), (292, 748), (292, 780), (242, 780), (242, 748), (100, 748)])
side_r = poly([(955, 716), (962, 560), (975, 440), (1010, 380), (1215, 380), (1215, 748), (1086, 748), (1086, 780), (1034, 780), (1034, 748), (944, 748)])
sail, left, right = solid & sail_zone, solid & side_l & ~sail_zone, solid & side_r & ~sail_zone
cabin = solid & ~sail & ~left & ~right & ~prow_l & ~prow_r & (yy > 680) & (yy < 862) & ~hull_zone
sail, left, right = largest(sail), largest(left), largest(right)

# ---------- ลำเรือเปล่า: เติมไม้ใต้แขน ใต้คลื่น ใต้ตาและปาก ----------
hull = rgb.copy()
flip = np.clip(2 * AXIS - xx, 0, S - 1)
gap = nd.binary_dilation(arm, iterations=9) & (yy > 860)
hull[gap] = rgb[yy, flip][gap]
hmask = solid & hull_zone & ~wave
hmask = np.where(gap | ((xx < 330) & (yy > 860)), hmask[yy, flip], hmask)
top, bottom = np.full(S, -1.0), np.full(S, -1.0)
for x in range(140, 1187):
    top[x] = np.interp(x, *zip(*deck))
    side = np.where(hmask[:, x])[0]
    if len(side): bottom[x] = side.max()
holes = np.zeros((S, S), np.uint8)
for cx, cy in ((440, 1004), (883, 1005)): cv2.circle(holes, (cx, cy), 62, 255, -1)
clean = cv2.inpaint(hull, holes, 7, cv2.INPAINT_TELEA)
patch = cv2.resize(hull[938:1022, 505:818], (330, 160), interpolation=cv2.INTER_CUBIC)
mouth_hole = np.zeros((160, 330), np.uint8)
cv2.ellipse(mouth_hole, (165, 10), (146, 142), 0, 0, 180, 255, -1)
hull = cv2.seamlessClone(patch, clean, mouth_hole, (660, 1099), cv2.NORMAL_CLONE)
keel = 1282 - 60 * (np.abs(np.arange(S) - AXIS) / 330.0) ** 2.6
near = nd.distance_transform_edt(~(nd.binary_erosion(hmask, iterations=4)), return_distances=False, return_indices=True)
hull = np.where((hmask & (yy < 1160))[..., None], hull, hull[near[0], near[1]])
for x in range(S):
    if 285 < x < 1041:
        e = int(np.interp(x, [c[0] for c in crest[1:-1]], [c[1] for c in crest[1:-1]])) - 8
        for y in range(e, min(S, 1300)): hull[y, x] = hull[max(870, 2 * e - y), x]
        bottom[x] = max(keel[x], e)

# ตรา อย. แยกเป็นแผ่นหน้าเดียว ด้านหลังใบเรือจึงเป็นผ้าเปล่า ไม่เห็นตรากลับด้าน
DISC = (655, 465, 153)
disc = (xx - DISC[0]) ** 2 + (yy - DISC[1]) ** 2 <= DISC[2] ** 2
cloth = rgb.copy()
xl, xr = DISC[0] - DISC[2] - 12, DISC[0] + DISC[2] + 12
for y in range(DISC[1] - DISC[2] - 10, DISC[1] + DISC[2] + 11):
    u = np.linspace(0, 1, xr - xl)[:, None]
    j = np.abs((np.arange(xr - xl) % 48) - 24)
    cloth[y, xl:xr] = rgb[y, xl - j] * (1 - u) + rgb[y, xr + j] * u

# ---------- ผืนภาพรวม (atlas) ----------
W, H = 1536, 1536
atlas, cells = np.zeros((H, W, 4), np.uint8), {}


def put(name, color, mask, ox, oy, pad=8):
    ys, xs = np.where(mask)
    x0, x1, y0, y1 = max(0, xs.min() - pad), min(S, xs.max() + pad + 1), max(0, ys.min() - pad), min(S, ys.max() + pad + 1)
    m, c = mask[y0:y1, x0:x1], color[y0:y1, x0:x1]
    core = nd.binary_erosion(m, iterations=2) if m.sum() > 4000 else m
    near = nd.distance_transform_edt(~core, return_distances=False, return_indices=True)
    a = np.clip(nd.gaussian_filter(m.astype(float), 0.8) * 255, 0, 255)
    h, w = m.shape
    assert oy + h <= H and ox + w <= W, (name, ox + w, oy + h)
    atlas[oy:oy + h, ox:ox + w, :3], atlas[oy:oy + h, ox:ox + w, 3] = c[near[0], near[1]], a
    cells[name] = (ox - x0, oy - y0)
    return w, h


full = np.zeros((S, S), bool)
for x in range(141, 1186):
    if bottom[x] > top[x]: full[int(top[x]):int(bottom[x]) + 1, x] = True
sizes = [put('hull', hull, full, 0, 0), put('sail', cloth, sail, 0, 545), put('cabin', rgb, cabin, 0, 1345), put('wave', rgb, wave, 690, 1195),
         put('left', rgb, left, 680, 545), put('right', rgb, right, 960, 545), put('arm', rgb, arm, 680, 960), put('prow_l', rgb, prow_l, 1090, 0), put('prow_r', rgb, prow_r, 1200, 0), put('badge', rgb, disc, 1200, 175)]
print(dict(zip(cells, sizes)))

# ---------- รูปทรง ----------
def world(p): return np.column_stack([(p[:, 0] - CX) / UNIT, (BASE - p[:, 1]) / UNIT, p[:, 2] / UNIT])


def uv(name, p): return np.column_stack([(p[:, 0] + cells[name][0] + 0.5) / W, (p[:, 1] + cells[name][1] + 0.5) / H])


def normals(v, f):
    n = np.zeros_like(v)
    c = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3): np.add.at(n, f[:, k], c)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def grid(nx, ny):
    a = np.arange(nx * ny).reshape(ny, nx)
    q = a[:-1, :-1].ravel(), a[1:, :-1].ravel(), a[1:, 1:].ravel(), a[:-1, 1:].ravel()
    return np.concatenate([np.column_stack([q[0], q[1], q[2]]), np.column_stack([q[0], q[2], q[3]])])


def relief(name, mask, high, round_, step, curve=lambda x, y: 0 * x, back=True):
    """ชิ้นนูนตามเงาของภาพ: ขอบบาง กลางหนา ทั้งหน้าและหลัง"""
    d = nd.distance_transform_edt(mask)
    t = np.clip(d / round_, 0, 1)
    z = nd.gaussian_filter(high * np.sqrt(1 - (1 - t) ** 2), 2)
    ys, xs = np.where(mask)
    gx, gy = np.arange(xs.min() - 3, xs.max() + step + 3, step), np.arange(ys.min() - 3, ys.max() + step + 3, step)
    X, Y = np.meshgrid(gx, gy)
    Z = z[np.clip(Y, 0, S - 1), np.clip(X, 0, S - 1)]
    f, near = grid(len(gx), len(gy)), nd.binary_dilation(mask, iterations=2)
    keep = np.array([near[max(0, y):y + step + 1, max(0, x):x + step + 1].any() for y in gy[:-1] for x in gx[:-1]])
    f = f[np.concatenate([keep, keep])]
    c = curve(X.ravel().astype(float), Y.ravel().astype(float))
    p = np.column_stack([X.ravel(), Y.ravel(), Z.ravel() + c])
    t0 = uv(name, p)
    if back:
        q = np.column_stack([X.ravel(), Y.ravel(), -Z.ravel() + c])
        p, t0, f = np.vstack([p, q]), np.vstack([t0, t0]), np.vstack([f, f[:, ::-1] + len(q)])
    used, inv = np.unique(f, return_inverse=True)
    return p[used], t0[used], inv.reshape(f.shape)


HULL_Z = 190.0
def hull_z(x, y):
    s = np.clip(np.abs(x - AXIS) / 524.0, 0, 1)
    t = np.interp(x, np.arange(141, 1186), top[141:1186]); b = np.interp(x, np.arange(141, 1186), bottom[141:1186])
    v = np.clip((y - t) / np.maximum(b - t, 1), 0, 1)
    return HULL_Z * (1 - s ** 2.4) ** 0.62 * (0.80 + 0.20 * np.sin(np.pi * np.minimum(v * 1.15, 1))) * (1 - 0.28 * v ** 6)


nx, ny = 60, 16
hx = np.linspace(141, 1185, nx)
X = np.tile(hx, (ny, 1)); T = np.interp(hx, np.arange(S), top); B = np.interp(hx, np.arange(S), bottom)
V = np.linspace(0, 1, ny)[:, None]
Y = T + 1 + (B - T - 2) * V
front = np.column_stack([X.ravel(), Y.ravel(), hull_z(X.ravel(), Y.ravel())])
backp = front * [1, 1, -1]
hf = grid(nx, ny)
rim = np.arange(nx)
lid = np.concatenate([np.column_stack([rim[:-1], rim[1:], rim[1:] + nx]), np.column_stack([rim[:-1], rim[1:] + nx, rim[:-1] + nx])]) + 2 * nx * ny
lidp = np.vstack([front[:nx], backp[:nx]])
wood = np.tile(uv('hull', np.array([[660.0, 1140.0, 0]])), (2 * nx, 1)) + np.column_stack([np.tile((hx - 660) / 6000, 2), np.repeat([0, .01], nx)])
keelp = np.vstack([front[-nx:], backp[-nx:]])
keelf = np.concatenate([np.column_stack([rim[:-1], rim[1:] + nx, rim[1:]]), np.column_stack([rim[:-1], rim[:-1] + nx, rim[1:] + nx])]) + 2 * nx * ny + 2 * nx
hull_mesh = (np.vstack([front, backp, lidp, keelp]), np.vstack([uv('hull', front), uv('hull', front), wood, wood]), np.vstack([hf, hf[:, ::-1] + nx * ny, lid, keelf]))

def belly(x0, x1, y0, y1, k):
    return lambda x, y: k * np.clip(1 - ((x - (x0 + x1) / 2) / ((x1 - x0) / 2)) ** 2, 0, 1) * np.clip(1 - ((y - (y0 + y1) / 2) / ((y1 - y0) / 2)) ** 2, 0, 1)

parts = {
    'hull': hull_mesh,
    'sail': relief('sail', sail, 13, 14, 22, belly(350, 960, 190, 680, 62)),
    'left': relief('left', left, 10, 12, 19, belly(120, 360, 480, 735, 32)),
    'right': relief('right', right, 10, 12, 19, belly(955, 1200, 480, 735, 32)),
    'cabin': relief('cabin', cabin, 46, 26, 15),
    'prow_l': relief('prow_l', prow_l, 30, 34, 9), 'prow_r': relief('prow_r', prow_r, 30, 34, 9),
    'arm': relief('arm', arm, 34, 40, 11), 'wave': relief('wave', wave, 34, 34, 15),
}

r, a = np.meshgrid(np.linspace(0, DISC[2] + 4, 7), np.linspace(0, 2 * np.pi, 41))
bx, by = DISC[0] + (r * np.cos(a)).ravel(), DISC[1] + (r * np.sin(a)).ravel()
bp = np.column_stack([bx, by, belly(350, 960, 190, 680, 62)(bx, by) + 21])
bf = grid(7, 41)
parts['badge'] = (bp, uv('badge', bp), bf)

# ปาก: เนื้อเดียว มีท่า "หุบ" (morph) ให้ขยับตอนพูด
def mouth():
    def outline(u, close):
        x = 659 + 130 * u
        t = 1034 + 13 * (1 - u ** 2)
        return x, t, t + (120 * np.sqrt(np.clip(1 - np.abs(u) ** 2.3, 0, 1)) - 6 * (1 - u ** 2)) * (1 - 0.86 * close)
    def shape(close):
        u = np.sin(np.linspace(-1, 1, 41) * np.pi / 2)
        x, t, b = outline(u, close)
        rows = [np.column_stack([x, t + (b - t) * v, hull_z(x, t + (b - t) * v) + 3]) for v in np.linspace(0, 1, 9)]
        ring = np.vstack([np.column_stack([x, t]), np.column_stack([x, b])[::-1]])
        mid = ring.mean(0)
        out = [np.vstack(rows)]
        d = np.roll(ring, -1, 0) - np.roll(ring, 1, 0)
        n = np.column_stack([d[:, 1], -d[:, 0]]) / np.maximum(np.linalg.norm(d, axis=1, keepdims=True), 1e-6)
        for off, up in ((-3, 4), (2.5, 10), (8, 1)):
            r = ring + n * off
            out.append(np.column_stack([r, hull_z(r[:, 0], r[:, 1]) + up]))
        w = np.linspace(-1, 1, 21) * 0.62
        a, c, e = outline(w, close)
        hump = c + (e - c) * (0.60 + 0.38 * (np.abs(w) / 0.62) ** 2.2)
        for v in np.linspace(0, 1, 5):
            y = hump + (e - 5 * (1 - close) - hump) * v
            out.append(np.column_stack([a, y, hull_z(a, y) + 5 + 5 * np.sin(np.pi * min(v + .15, 1)) * (1 - close)]))
        return np.vstack(out)
    f, n0 = [grid(41, 9)], 41 * 9
    k, m = np.arange(82), (np.arange(82) + 1) % 82
    for r in range(2):
        a, b = n0 + r * 82, n0 + (r + 1) * 82
        f += [np.column_stack([a + k, b + k, b + m]), np.column_stack([a + k, b + m, a + m])]
    f.append(grid(21, 5) + n0 + 246)
    dark = np.repeat(np.linspace(0.55, 1.0, 9), 41)[:, None] * [0.16, 0.028, 0.02]
    col = np.vstack([dark, np.tile([0.72, 0.30, 0.09], (246, 1)), np.tile([0.62, 0.13, 0.10], (105, 1))])
    return shape(0), shape(1), np.vstack(f), col


def ball(r, squash, nu=28, nv=18):
    u, v = np.meshgrid(np.linspace(0, 2 * np.pi, nu), np.linspace(0, np.pi, nv))
    n = np.column_stack([(np.sin(v) * np.cos(u)).ravel(), np.cos(v).ravel(), (np.sin(v) * np.sin(u)).ravel()])
    return n * [r, r, r * squash], grid(nu, nv)[:, ::-1]

# ---------- เขียน glTF ----------
class Glb:
    def __init__(self): self.bin, self.views, self.acc = bytearray(), [], []
    def raw(self, b, target=None):
        while len(self.bin) % 4: self.bin.append(0)
        self.views.append({'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(b), **({'target': target} if target else {})})
        self.bin += b
        return len(self.views) - 1
    def add(self, a, kind, target=34962, minmax=False):
        a = np.asarray(a); index = target == 34963
        a = a.astype(np.uint16 if index else np.float32)
        d = {'bufferView': self.raw(a.tobytes(), target), 'componentType': 5123 if index else 5126, 'count': a.size if index or kind == 'SCALAR' else len(a), 'type': kind}
        if minmax: d['min'], d['max'] = np.atleast_1d(a.min(0)).tolist(), np.atleast_1d(a.max(0)).tolist()
        self.acc.append(d)
        return len(self.acc) - 1


def quat(axis, deg):
    r = np.radians(deg) / 2; q = np.zeros((len(np.atleast_1d(r)), 4)); q[:, 'xyz'.index(axis)] = np.sin(r); q[:, 3] = np.cos(r); return q


def export(path, webp, size):
    g, meshes, nodes = Glb(), [], []
    def mesh(name, v, f, mat, t=None, col=None, morph=None, nrm=None):
        n = normals(v, f) if nrm is None else nrm
        at = {'POSITION': g.add(v, 'VEC3', minmax=True), 'NORMAL': g.add(n, 'VEC3')}
        if t is not None: at['TEXCOORD_0'] = g.add(t, 'VEC2')
        if col is not None: at['COLOR_0'] = g.add(col, 'VEC3')
        pr = {'attributes': at, 'indices': g.add(f.ravel(), 'SCALAR', 34963), 'material': mat}
        out = {'name': name, 'primitives': [pr]}
        if morph is not None:
            pr['targets'] = [{'POSITION': g.add(morph - v, 'VEC3', minmax=True)}]
            out['weights'] = [0.0]
        meshes.append(out)
        return len(meshes) - 1
    def node(name, **k): nodes.append({'name': name, **k}); return len(nodes) - 1

    def part(name, z, pivot=(CX, BASE), mat=0, wind=None):
        p, t, f = parts[name]
        o = np.array([(pivot[0] - CX) / UNIT, (BASE - pivot[1]) / UNIT, 0])
        v = world(p) - o
        m = None
        if wind is not None:
            m = v.copy(); m[:, 2] += wind(p[:, 0], p[:, 1]) / UNIT
        return node(name, mesh=mesh(name, v, f, mat, t, morph=m), translation=[*o[:2].tolist(), z / UNIT])

    kids = [part('hull', 0, mat=1), part('cabin', 20), part('prow_l', 8), part('prow_r', 8),
            part('sail', 62, (660, 700), wind=belly(350, 960, 190, 680, 34)), part('left', 10, (267, 770), wind=belly(120, 360, 480, 735, 20)), part('right', 10, (1060, 770), wind=belly(955, 1200, 480, 735, 20))]
    kids.append(part('badge', 62, (660, 700), mat=5, wind=belly(350, 960, 190, 680, 34)))
    arm_n = part('arm', 118, (250, 1040)); kids.append(arm_n)
    a, b, f, col = mouth()
    va, vb = world(a), world(b)
    mo = node('mouth', mesh=mesh('mouth', va, f, 4, col=col, morph=vb)); kids.append(mo)
    eyes = []
    for name, cx, cy in (('eye_l', 440, 1004), ('eye_r', 883, 1005)):
        p, bf = ball(50, 0.62); gp, gf = ball(12, 0.5); sp, sf = ball(5, 0.5)
        z = float(hull_z(np.array([cx * 1.0]), np.array([cy * 1.0]))[0])
        shine = [node(name + '_shine', mesh=mesh(name + '_shine', gp * [1.25, 1, 1] / UNIT, gf, 3), translation=[-2 / UNIT, 27 / UNIT, 25 / UNIT]),
                 node(name + '_spark', mesh=mesh(name + '_spark', sp / UNIT, sf, 3), translation=[-20 / UNIT, -18 / UNIT, 27 / UNIT])]
        eyes.append(node(name, mesh=mesh(name, p / UNIT, bf, 2), translation=[(cx - CX) / UNIT, (BASE - cy) / UNIT, (z + 4) / UNIT], children=shine))
    kids += eyes
    boat = node('boat', children=kids, translation=[0, 0.16, 0])
    # หมุนรอบแนวน้ำ
    for n in kids: nodes[n]['translation'] = (np.array(nodes[n].get('translation', [0, 0, 0])) - [0, 0.16, 0]).tolist()
    w1 = part('wave', 186); nodes[w1]['name'] = 'wave_front'; nodes[w1]['translation'][1] += 0.05
    w2 = node('wave_back', mesh=nodes[w1]['mesh'], translation=[0.10, 0.04, -150 / UNIT], scale=[-1.02, 1, 1])
    root = node('samphao', children=[boat, w1, w2])

    im = Image.fromarray(atlas).resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=80, method=6, alpha_quality=80) if webp else im.save(buf, 'PNG', optimize=True)
    view = g.raw(buf.getvalue())

    def anim(name, tracks):
        ch, sm = [], []
        for n, what, t, v in tracks:
            t, v = np.asarray(t, float), np.asarray(v, float)
            sm.append({'input': g.add(t, 'SCALAR', None, True), 'output': g.add(v.ravel() if what == 'weights' else v, 'SCALAR' if what == 'weights' else 'VEC4' if what == 'rotation' else 'VEC3', None), 'interpolation': 'LINEAR'})
            ch.append({'sampler': len(sm) - 1, 'target': {'node': n, 'path': what}})
        return {'name': name, 'channels': ch, 'samplers': sm}
    t = np.linspace(0, 4, 33); c = 2 * np.pi * t / 4
    at = lambda n, dx, dy: np.array(nodes[n]['translation']) + np.column_stack([dx, dy, 0 * dx])
    sails = [(kids[k], 'weights', t, 0.5 + 0.5 * np.sin(c + p)) for k, p in ((4, 0), (5, .9), (6, 1.6), (7, 0))]
    idle = [(boat, 'rotation', t, quat('z', 2.2 * np.sin(c))), (boat, 'translation', t, at(boat, 0 * c, 0.022 * np.sin(2 * c))),
            (w1, 'translation', t, at(w1, 0.035 * np.sin(c + 1), 0.012 * np.cos(2 * c))), (w2, 'translation', t, at(w2, -0.05 * np.sin(c), 0.012 * np.sin(2 * c)))] + sails
    tw = np.linspace(0, 2.4, 25); env = np.sin(np.pi * tw / 2.4) ** .6
    tb = [0, .07, .11, .2]; sq = np.array([[1, 1, 1], [1.05, .08, 1], [1.05, .08, 1], [1, 1, 1]])
    tt = np.array([0, .09, .18, .28, .37, .48, .58, .70, .80, .92, 1.02, 1.14, 1.2]); mw = [.15, .75, .2, .9, .4, .85, .05, .7, .3, .95, .35, .8, .15]
    anims = [anim('idle', idle), anim('wave', [(arm_n, 'rotation', tw, quat('z', env * (-14 + 17 * np.sin(2 * np.pi * tw / .8))))]),
             anim('blink', [(e, 'scale', tb, sq) for e in eyes]), anim('talk', [(mo, 'weights', tt, mw)])]
    tex = {'sampler': 0, 'extensions': {'EXT_texture_webp': {'source': 0}}} if webp else {'sampler': 0, 'source': 0}
    pbr = lambda **k: {'metallicFactor': 0, **k}
    doc = {'asset': {'version': '2.0', 'generator': 'chatbot/mascot/3d/build.py'}, 'scene': 0, 'scenes': [{'nodes': [root]}], 'nodes': nodes, 'meshes': meshes, 'animations': anims,
           'materials': [{'name': 'cutout', 'pbrMetallicRoughness': pbr(baseColorTexture={'index': 0}, roughnessFactor=.6), 'alphaMode': 'MASK', 'alphaCutoff': .5, 'doubleSided': True},
                         {'name': 'wood', 'pbrMetallicRoughness': pbr(baseColorTexture={'index': 0}, roughnessFactor=.5), 'doubleSided': True},
                         {'name': 'eye', 'pbrMetallicRoughness': pbr(baseColorFactor=[.006, .005, .005, 1], roughnessFactor=.12)},
                         {'name': 'shine', 'pbrMetallicRoughness': pbr(baseColorFactor=[1, 1, 1, 1], roughnessFactor=1), 'emissiveFactor': [.9, .9, .9]},
                         {'name': 'mouth', 'pbrMetallicRoughness': pbr(roughnessFactor=.55), 'doubleSided': True},
                         {'name': 'badge', 'pbrMetallicRoughness': pbr(baseColorTexture={'index': 0}, roughnessFactor=.6), 'alphaMode': 'MASK', 'alphaCutoff': .5}],
           'textures': [tex], 'images': [{'mimeType': 'image/webp' if webp else 'image/png', 'bufferView': view}], 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 33071, 'wrapT': 33071}],
           'accessors': g.acc, 'bufferViews': g.views, 'buffers': [{'byteLength': 0}]}
    if webp: doc['extensionsUsed'] = doc['extensionsRequired'] = ['EXT_texture_webp']
    while len(g.bin) % 4: g.bin.append(0)
    doc['buffers'][0]['byteLength'] = len(g.bin)
    j = json.dumps(doc, separators=(',', ':'), ensure_ascii=False).encode()
    j += b' ' * (-len(j) % 4)
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, 28 + len(j) + len(g.bin)) + struct.pack('<II', len(j), 0x4E4F534A) + j + struct.pack('<II', len(g.bin), 0x004E4942) + g.bin)
    print(path, 28 + len(j) + len(g.bin), 'bytes, image', len(buf.getvalue()), 'triangles', sum(len(p[2]) for p in parts.values()) + len(f))


export(OUT + '/samphao.glb', True, 1024)
export(OUT + '/samphao-full.glb', False, 1536)
if len(sys.argv) > 3: Image.fromarray(atlas).save(sys.argv[3])
