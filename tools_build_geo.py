import json, math, gzip, heapq, os, numpy as np

R = 6378137.0
LAT0, LON0 = 48.355, -4.55
def ll2en(lat, lon):
    return (math.radians(lon - LON0) * R * math.cos(math.radians(LAT0)),
            math.radians(lat - LAT0) * R)

START_LL = (48.3105, -4.6680)
FINISH_LL = (48.3966, -4.4295)
ae, an = ll2en(*START_LL)
be, bn = ll2en(*FINISH_LL)
TH = math.atan2(be - ae, bn - an)
COS, SIN = math.cos(TH), math.sin(TH)
def to_game(lat, lon):
    e, n = ll2en(lat, lon)
    de, dn = e - ae, n - an
    return (-de * COS + dn * SIN, de * SIN + dn * COS)
def to_ll(x, z):
    de = z * SIN - x * COS
    dn = x * SIN + z * COS
    return (LAT0 + math.degrees((an + dn) / R),
            LON0 + math.degrees((ae + de) / (R * math.cos(math.radians(LAT0)))))

raw = gzip.open("/tmp/N48W005.hgt.gz", "rb").read()
ND = 3601
dem = np.frombuffer(raw, dtype=">i2").reshape(ND, ND).astype(np.float32)
DSTEP = 1.0 / (ND - 1)
def elev(x, z):
    lat, lon = to_ll(x, z)
    r = (49.0 - lat) / DSTEP
    c = (lon + 5.0) / DSTEP
    if r < 0 or c < 0 or r > ND - 2 or c > ND - 2:
        return -40.0
    r0, c0 = int(r), int(c)
    fr, fc = r - r0, c - c0
    return float(dem[r0, c0] * (1 - fr) * (1 - fc) + dem[r0, c0 + 1] * (1 - fr) * fc +
                 dem[r0 + 1, c0] * fr * (1 - fc) + dem[r0 + 1, c0 + 1] * fr * fc)

def dp(p, tol):
    if len(p) < 3: return p
    keep = [False] * len(p); keep[0] = keep[-1] = True
    st = [(0, len(p) - 1)]
    while st:
        i, j = st.pop()
        ax, az = p[i]; bx, bz = p[j]
        dx, dz = bx - ax, bz - az
        L = math.hypot(dx, dz) or 1e-9
        best, bi = 0.0, -1
        for k in range(i + 1, j):
            px, pz = p[k]
            d = abs((px - ax) * dz - (pz - az) * dx) / L
            if d > best: best, bi = d, k
        if best > tol:
            keep[bi] = True; st += [(i, bi), (bi, j)]
    return [q for q, kk in zip(p, keep) if kk]

wide = json.load(open("/tmp/osm_coast_wide.json"))["elements"]
rawl = []
for w in wide:
    p = [to_game(q["lat"], q["lon"]) for q in (w.get("geometry") or [])]
    if len(p) > 1 and any(-4600 < x < 4600 and -2200 < z < 23200 for x, z in p):
        rawl.append(p)
lines = [dp(p, 5.0) for p in rawl]
lines = [[(x, z) for x, z in l if -4400 < x < 4400 and -2200 < z < 23200] for l in lines]
lines = [l for l in lines if len(l) > 1]

# land side of every polyline, decided by the DEM
sides = []
for l in lines:
    vote = 0
    for k in range(1, len(l) - 1, max(1, len(l) // 14)):
        ax, az = l[k - 1]; bx, bz = l[k + 1]
        tx, tz = bx - ax, bz - az
        tl = math.hypot(tx, tz) or 1
        nx, nz = tz / tl, -tx / tl
        x, z = l[k]
        vote += (1 if elev(x + nx * 30, z + nz * 30) > 1.0 else 0) - (1 if elev(x - nx * 30, z - nz * 30) > 1.0 else 0)
    sides.append(1 if vote >= 0 else -1)
print("coast", len(lines), "pts", sum(len(l) for l in lines), "sides +1", sides.count(1))

# segments + hash, land normal baked in
SEG = []
for li, l in enumerate(lines):
    s = sides[li]
    for i in range(len(l) - 1):
        ax, az = l[i]; bx, bz = l[i + 1]
        dx, dz = bx - ax, bz - az
        L = math.hypot(dx, dz)
        if L < 0.3: continue
        SEG.append((ax, az, dx / L, dz / L, L, s * dz / L, -s * dx / L))
HC = 160.0
GRID = {}
for s in SEG:
    ax, az, ux, uz, L, nx, nz = s
    bx, bz = ax + ux * L, az + uz * L
    for cx in range(int(math.floor(min(ax, bx) / HC)), int(math.floor(max(ax, bx) / HC)) + 1):
        for cz in range(int(math.floor(min(az, bz) / HC)), int(math.floor(max(az, bz) / HC)) + 1):
            GRID.setdefault((cx, cz), []).append(s)

def shore(x, z, maxr=1200.0):
    """(distance, inland?, seaward nx, nz)"""
    cx, cz = int(math.floor(x / HC)), int(math.floor(z / HC))
    best = None; bd = 1e18
    for r in range(0, int(maxr / HC) + 2):
        for ix in range(cx - r, cx + r + 1):
            for iz in range(cz - r, cz + r + 1):
                if max(abs(ix - cx), abs(iz - cz)) != r: continue
                for ax, az, ux, uz, L, nx, nz in GRID.get((ix, iz), ()):
                    t = ((x - ax) * ux + (z - az) * uz) / L
                    t = 0.0 if t < 0 else (1.0 if t > 1 else t)
                    px, pz = ax + ux * L * t, az + uz * L * t
                    d = math.hypot(x - px, z - pz)
                    if d < bd:
                        bd = d
                        cross = ux * (z - az) - uz * (x - ax)
                        inland = cross < 0
                        best = (d, inland, -nx, -nz)
        if best and bd <= r * HC: break
    return best if best else (maxr, False, 0.0, 0.0)

# ---------------- water grid from the SAME coast the game draws
X0, X1, Z0, Z1 = -4500.0, 4500.0, -2000.0, 23200.0
CELL = 60.0
NX = int((X1 - X0) / CELL) + 1
NZ = int((Z1 - Z0) / CELL) + 1
water = np.zeros((NZ, NX), dtype=bool)
clear = np.zeros((NZ, NX), dtype=np.float32)
for j in range(NZ):
    z = Z0 + j * CELL
    for i in range(NX):
        d, inland, nx, nz = shore(X0 + i * CELL, z)
        water[j, i] = (not inland) and d > 45
        clear[j, i] = d
print("grid", water.shape, "water", int(water.sum()), "of", water.size)

def cell(x, z):
    return (int(round((z - Z0) / CELL)), int(round((x - X0) / CELL)))

def nearest_water(cj, ci, want=150.0):
    best = None
    for rad in range(0, 80):
        for dj in range(-rad, rad + 1):
            for di in range(-rad, rad + 1):
                if max(abs(di), abs(dj)) != rad: continue
                j, i = cj + dj, ci + di
                if 0 <= j < NZ and 0 <= i < NX and water[j, i] and clear[j, i] >= want:
                    dd = dj * dj + di * di
                    if best is None or dd < best[0]: best = (dd, (j, i))
        if best: return best[1]
    return None

s = nearest_water(*cell(*to_game(*START_LL)), want=300)
f = nearest_water(*cell(*to_game(*FINISH_LL)), want=120)
print("start", s, "finish", f)

def astar(a, b):
    openq = [(0.0, a)]; gsc = {a: 0.0}; came = {}
    while openq:
        _, cur = heapq.heappop(openq)
        if cur == b: break
        cj, ci = cur
        for dj in (-1, 0, 1):
            for di in (-1, 0, 1):
                if dj == 0 and di == 0: continue
                j, i = cj + dj, ci + di
                if not (0 <= j < NZ and 0 <= i < NX) or not water[j, i]: continue
                step = math.hypot(di, dj) * CELL
                cost = step * (1.0 + 8.0 * math.exp(-clear[j, i] / 160.0))
                ng = gsc[cur] + cost
                if ng < gsc.get((j, i), 1e18):
                    gsc[(j, i)] = ng; came[(j, i)] = cur
                    heapq.heappush(openq, (ng + math.hypot(i - b[1], j - b[0]) * CELL, (j, i)))
    if b not in came: return None
    path = [b]
    while path[-1] != a: path.append(came[path[-1]])
    return path[::-1]

path = astar(s, f)
print("path cells", len(path) if path else None)
pts = [(X0 + i * CELL, Z0 + j * CELL) for j, i in path]

def smooth(p, k=4):
    return [((sum(q[0] for q in p[max(0, i - k):min(len(p), i + k + 1)]) / len(p[max(0, i - k):min(len(p), i + k + 1)])),
             (sum(q[1] for q in p[max(0, i - k):min(len(p), i + k + 1)]) / len(p[max(0, i - k):min(len(p), i + k + 1)])))
            for i in range(len(p))]
for _ in range(3): pts = smooth(pts)

def resample(p, step):
    out = [p[0]]
    for i in range(len(p) - 1):
        ax, az = p[i]; bx, bz = p[i + 1]
        L = math.hypot(bx - ax, bz - az); n = max(1, int(round(L / step)))
        for k in range(1, n + 1):
            out.append((ax + (bx - ax) * k / n, az + (bz - az) * k / n))
    return out
track = resample(pts, 40.0)
length = sum(math.hypot(track[i+1][0]-track[i][0], track[i+1][1]-track[i][1]) for i in range(len(track)-1))
print(f"track {len(track)} pts {length:.0f} m  z {track[0][1]:.0f}..{track[-1][1]:.0f}  x {min(p[0] for p in track):.0f}..{max(p[0] for p in track):.0f}")
bad = 0
for k in range(0, len(track), 20):
    x, z = track[k]
    d, inland, nx, nz = shore(x, z)
    if inland or d < 20: bad += 1
    print(f"  z {z:7.0f} x {x:7.0f} clear {d:6.0f} elev {elev(x,z):6.1f} {'BAD' if inland else ''}")
print("bad points", bad)

marks_raw = json.load(open("/tmp/osm_marks.json"))["elements"]
def pts_of(e):
    if e["type"] == "node": return [to_game(e["lat"], e["lon"])]
    return [to_game(q["lat"], q["lon"]) for q in (e.get("geometry") or [])]
def near_play(e):
    p = pts_of(e)
    return p if any(-3200 < x < 3200 and -1500 < z < 22500 for x, z in p) else None
lighthouse = [to_game(48.3366435, -4.614221)]
bridge = [p for p in (near_play(e) for e in marks_raw if "recouvrance" in (e.get("tags", {}).get("name","").lower())) if p]
beach = [p for p in (near_play(e) for e in marks_raw
                     if e.get("tags", {}).get("natural") == "beach"
                     and "moulin blanc" in (e.get("tags", {}).get("name","").lower())) if p]
piers = [p for p in (near_play(e) for e in marks_raw
                     if e.get("tags", {}).get("man_made") == "pier"
                     or e.get("tags", {}).get("harbour") is not None
                     or e.get("tags", {}).get("landuse") == "harbour"
                     or e.get("tags", {}).get("leisure") == "marina") if p]

# ---------------- land mask for the minimap: 192 x 384 bits over the play area
import base64
MW, MH = 288, 576
MX0, MX1 = -4400.0, 4400.0
MZ0, MZ1 = -2000.0, 23200.0
bits = bytearray()
acc = 0; nbit = 0
land_cells = 0
for j in range(MH):
    z = MZ0 + (j + 0.5) * (MZ1 - MZ0) / MH
    for i in range(MW):
        x = MX0 + (i + 0.5) * (MX1 - MX0) / MW
        d, inland, nx, nz = shore(x, z)
        # near the waterline the surveyed side is sharper; further out the DEM
        # is the only honest answer (a point 2 km inland is not "far from a
        # coast, therefore water")
        v = 1 if (inland if d < 250 else elev(x, z) > 0.5) else 0
        land_cells += v
        acc = (acc << 1) | v
        nbit += 1
        if nbit == 8:
            bits.append(acc); acc = 0; nbit = 0
if nbit:
    bits.append(acc << (8 - nbit))

# the course must never read as land on the map: clear a small corridor along it
def clear_cell(i, j):
    if 0 <= i < MW and 0 <= j < MH:
        k = j * MW + i
        bits[k >> 3] &= ~(1 << (7 - (k & 7))) & 0xFF

def bit(i, j):
    k = j * MW + i
    return (bits[k >> 3] >> (7 - (k & 7))) & 1

for (tx, tz) in track:
    ci = int((tx - MX0) / ((MX1 - MX0) / MW))
    cj = int((tz - MZ0) / ((MZ1 - MZ0) / MH))
    for dj in range(-2, 3):
        for di in range(-2, 3):
            clear_cell(ci + di, cj + dj)
MASK_B64 = base64.b64encode(bytes(bits)).decode()
print("mask", MW, "x", MH, "land cells", land_cells, "of", MW * MH, "b64", len(MASK_B64))

def flat(p): return [round(v, 1) for p in p for v in p]
def arr(n, ls): return f"export const {n} = [\n" + ",\n".join("["+",".join(f"{v:g}" for v in flat(l))+"]" for l in ls) + "\n];\n"
bx = sum(p[0] for p in bridge[0])/len(bridge[0]) if bridge else 0
bz = sum(p[1] for p in bridge[0])/len(bridge[0]) if bridge else 0
sx = sum(p[0] for p in beach[0])/len(beach[0]) if beach else 0
sz = sum(p[1] for p in beach[0])/len(beach[0]) if beach else 0
fin = track[-1]

js = ["// geo.js — GENERATED: OSM coastline + landmarks, SRTM land/water, A* water course.",
      "// build_geo7.py. +z down the course, +x to port.",
      "// Camaret/Plougonvelin -> Goulet de Brest -> rade -> Moulin Blanc.",
      f"export const COURSE_LENGTH = {length:.0f};",
      f"export const FINISH_Z = {fin[1]:.0f};",
      f"export const FINISH_X = {fin[0]:.1f};",
      f"export const BEARING = {math.degrees(TH):.3f};",
      "export const TRACK = [" + ",".join(f"[{x:.1f},{z:.1f}]" for x, z in track) + "];",
      arr("COAST", lines),
      "export const COAST_SIDE = [" + ",".join(str(x) for x in sides) + "];",
      "export const MASK = {w:" + str(MW) + ",h:" + str(MH) +
      ",x0:" + f"{MX0:.0f}" + ",z0:" + f"{MZ0:.0f}" +
      ",dx:" + f"{(MX1-MX0)/MW:.3f}" + ",dz:" + f"{(MZ1-MZ0)/MH:.3f}" +
      ',bits:"' + MASK_B64 + '"};',
      "export const LIGHTHOUSE = [" + ",".join(f"{v:.1f}" for v in lighthouse[0]) + "];",
      "export const BRIDGE = [" + ",".join(f"{v:.1f}" for v in flat(bridge[0])) + "];" if bridge else "export const BRIDGE = [];",
      "export const BEACH = [" + ",".join(f"{v:.1f}" for v in flat(beach[0])) + "];" if beach else "export const BEACH = [];",
      arr("PIERS", piers),
      "export const LANDMARKS = ["
      f'{{name:"PHARE DU PETIT MINOU",x:{lighthouse[0][0]:.1f},z:{lighthouse[0][1]:.1f}}},'
      f'{{name:"PONT DE RECOUVRANCE",x:{bx:.1f},z:{bz:.1f}}},'
      f'{{name:"PLAGE DU MOULIN BLANC",x:{sx:.1f},z:{sz:.1f}}}'
      "];"]
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "geo.js"), "w").write("\n".join(js) + "\n")
print("geo.js", len("\n".join(js)), "bytes")
