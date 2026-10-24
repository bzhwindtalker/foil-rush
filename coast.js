// coast.js — the real Goulet de Brest and rade, built from OpenStreetMap.
//
// geo.js carries the surveyed coastline (45 polylines, ~1460 points, 5 m
// simplification) in the game frame: +z down the course, +x to port. This file
// turns that survey into land: cliff bands that follow the surveyed shore, the
// seabed, the surf, the props and the landmarks.
//
// The physics samples the SAME functions that build the geometry, so what you
// crash into is exactly what you see.
import * as THREE from './three.module.js';
import {
  COAST, COAST_SIDE, TRACK, FINISH_Z, COURSE_LENGTH, LIGHTHOUSE, BRIDGE, BEACH, PIERS, LANDMARKS,
} from './geo.js';

export { FINISH_Z, COURSE_LENGTH, LANDMARKS, TRACK, BEACH, BRIDGE, PIERS, LIGHTHOUSE };

// ---------------------------------------------------------------- segment index
const HC = 160;                       // hash cell, metres
const SEG = [];
const GRID = new Map();
const key = (cx, cz) => (cx * 73856093) ^ (cz * 19349663);

COAST.forEach((line, li) => {
  const sgn = (COAST_SIDE && COAST_SIDE[li]) || 1;     // land side, decided from SRTM
  for (let i = 0; i + 3 < line.length; i += 2) {
    const ax = line[i], az = line[i + 1], bx = line[i + 2], bz = line[i + 3];
    const dx = bx - ax, dz = bz - az;
    const L = Math.hypot(dx, dz);
    if (L < 0.05) continue;
    const s = { ax, az, ux: dx / L, uz: dz / L, L, sgn };
    SEG.push(s);
    const c0 = Math.floor(Math.min(ax, bx) / HC), c1 = Math.floor(Math.max(ax, bx) / HC);
    const r0 = Math.floor(Math.min(az, bz) / HC), r1 = Math.floor(Math.max(az, bz) / HC);
    for (let cx = c0; cx <= c1; cx++) {
      for (let cz = r0; cz <= r1; cz++) {
        const k = key(cx, cz);
        let a = GRID.get(k);
        if (!a) GRID.set(k, a = []);
        a.push(s);
      }
    }
  }
});

// Nearest surveyed shore. Positive distance is inland, negative is at sea.
// land normal is (uz, -ux): the OSM coastline keeps land on that side.
export function coastQuery(x, z, maxR = 420) {
  const cx = Math.floor(x / HC), cz = Math.floor(z / HC);
  let best = null, bestD = Infinity;
  for (let r = 0; r <= 4; r++) {
    for (let ix = cx - r; ix <= cx + r; ix++) {
      for (let iz = cz - r; iz <= cz + r; iz++) {
        if (Math.max(Math.abs(ix - cx), Math.abs(iz - cz)) !== r) continue;
        const arr = GRID.get(key(ix, iz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) {
          const s = arr[i];
          let t = ((x - s.ax) * s.ux + (z - s.az) * s.uz) / s.L;
          t = t < 0 ? 0 : (t > 1 ? 1 : t);
          const px = s.ax + s.ux * s.L * t, pz = s.az + s.uz * s.L * t;
          const d = Math.hypot(x - px, z - pz);
          if (d < bestD) {
            bestD = d;
            const cross = s.ux * (z - s.az) - s.uz * (x - s.ax);
            const inland = s.sgn > 0 ? cross < 0 : cross > 0;
            best = { d, land: inland, nx: s.sgn * s.uz, nz: -s.sgn * s.ux, px, pz };
          }
        }
      }
    }
    if (best && bestD <= r * HC) break;
  }
  if (!best) return { d: maxR, land: false, nx: 0, nz: 0, px: x, pz: z };
  return best;
}

// The course centreline, interpolated: AI riders and the minimap use it.
export function trackX(z) {
  let i = 0;
  while (i < TRACK.length - 2 && TRACK[i + 1][1] < z) i++;
  const a = TRACK[i], b = TRACK[Math.min(i + 1, TRACK.length - 1)];
  const dz = b[1] - a[1];
  const f = dz > 1e-6 ? Math.max(0, Math.min(1, (z - a[1]) / dz)) : 0;
  return a[0] + (b[0] - a[0]) * f;
}

export function coastDist(x, z) {
  const q = coastQuery(x, z);
  return q.land ? q.d : -q.d;
}

// ---------------------------------------------------------------- relief
// Value noise, cheap and deterministic: the same in JS and in the shader.
function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return (hash2(ix, iy) * (1 - ux) + hash2(ix + 1, iy) * ux) * (1 - uy)
       + (hash2(ix, iy + 1) * (1 - ux) + hash2(ix + 1, iy + 1) * ux) * uy;
}
function fbm(x, y) {
  let a = 0.5, s = 0;
  for (let i = 0; i < 4; i++) { s += a * vnoise(x, y); x *= 2.07; y *= 2.07; a *= 0.5; }
  return s;
}

// How tall the shore is where it stands. The Iroise and the goulet are granite
// walls, the rade softens to slopes, Brest is quayed, the Moulin Blanc is dunes.
function cliffTop(z) {
  if (z > 18800) return 5.5 + 3.0 * Math.sin(z * 0.0041 + 0.7);          // dunes
  if (z > 13600) {
    const k = Math.min(1, (z - 13600) / 4200);
    return (3.5 + 26 * Math.sin(z * 0.0011 + 2.2) * 0.5 + 12) * (1 - k) + 6 * k;  // city quays
  }
  const base = 30 + 13 * Math.sin(z * 0.00042 + 1.1) + 9 * Math.sin(z * 0.00115 + 3.0);
  return Math.max(9, base);                                              // cliffs
}

const BEACH_SEG = [];
if (BEACH.length >= 4) {
  for (let i = 0; i + 3 < BEACH.length; i += 2) {
    const ax = BEACH[i], az = BEACH[i + 1], bx = BEACH[i + 2], bz = BEACH[i + 3];
    const L = Math.hypot(bx - ax, bz - az);
    if (L > 0.5) BEACH_SEG.push({ ax, az, ux: (bx - ax) / L, uz: (bz - az) / L, L });
  }
}
function beachNear(x, z) {
  let d = Infinity;
  for (const s of BEACH_SEG) {
    let t = ((x - s.ax) * s.ux + (z - s.az) * s.uz) / s.L;
    t = t < 0 ? 0 : (t > 1 ? 1 : t);
    d = Math.min(d, Math.hypot(x - (s.ax + s.ux * s.L * t), z - (s.az + s.uz * s.L * t)));
  }
  if (d === Infinity) return 0;
  return Math.max(0, Math.min(1, (620 - d) / 420));       // 0 outside, 1 on the sand
}

export function terrainH(x, z) {
  const q = coastQuery(x, z);
  const d = q.d;
  if (!q.land) return -1.3 - Math.min(d, 45) * 0.085;      // seabed shelf
  const beach = beachNear(x, z);
  const top = cliffTop(z) * (1 - 0.86 * beach);
  const sw = 8 + 74 * beach;                                // sand ramp width
  const cr = 6 + 24 * Math.min(1, top / 34);                // cliff run
  const sand = Math.min(d, sw) * (1.1 / Math.max(sw, 1));
  const t = Math.max(0, Math.min(1, (d - sw) / cr));
  const rise = top * (t * t * (3 - 2 * t));
  const plat = Math.max(0, d - sw - cr) * 0.055;
  let h = sand + rise + plat;
  const mask = Math.max(0, Math.min(1, d / 12));
  h += (fbm(x * 0.017, z * 0.017) - 0.5) * (3 + top * 0.34) * mask;
  h += (fbm(x * 0.062, z * 0.062) - 0.5) * 1.5 * mask;
  return h;
}

// Rendered land is a mesh, the analytic height can sit above it on a crest.
export function groundMin(x, z) {
  let h = terrainH(x, z);
  for (const [ox, oz] of [[2, 0], [-2, 0], [0, 4], [0, -4], [2, 4], [-2, -4], [2, -4], [-2, 4]]) {
    h = Math.min(h, terrainH(x + ox, z + oz));
  }
  return h;
}

// ---------------------------------------------------------------- land mesh
const RINGS = [1.2, 7, 20, 52, 130, 320];      // metres inland
const C_SAND = new THREE.Color(0xd8c8a2);
const C_ROCK = new THREE.Color(0x6d7073);
const C_OCHRE = new THREE.Color(0x9b7048);
const C_GRASS = new THREE.Color(0x59683c);
const C_HEATH = new THREE.Color(0x6b5a75);
const C_QUAY = new THREE.Color(0x8d8d88);

function ringColor(h, slope, beach, z) {
  if (beach > 0.45 && h < 3.2) return C_SAND;
  if (h < 1.2) return C_SAND;
  if (slope > 0.75) return (Math.sin(z * 0.004) > 0 ? C_ROCK : C_OCHRE);
  if (h < 6) return C_ROCK;
  if (z > 13600 && z < 18800) return C_QUAY;
  return Math.sin(z * 0.013 + h) > 0.35 ? C_GRASS : C_HEATH;
}

export function makeCoast(scene) {
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();

  COAST.forEach((line, li) => {
    if (line.length < 6) return;
    const side = (COAST_SIDE && COAST_SIDE[li]) || 1;
    const n = line.length / 2;
    const base = pos.length / 3;
    let prevH = 0;
    for (let i = 0; i < n; i++) {
      const x = line[i * 2], z = line[i * 2 + 1];
      // land normal from the neighbouring points
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
      const tx = line[i1 * 2] - line[i0 * 2], tz = line[i1 * 2 + 1] - line[i0 * 2 + 1];
      const tl = Math.hypot(tx, tz) || 1;
      const nx = side * tz / tl, nz = -side * tx / tl;          // land side
      const beach = beachNear(x, z);
      for (let r = 0; r < RINGS.length; r++) {
        const off = RINGS[r];
        const px = x + nx * off, pz = z + nz * off;
        const h = r === 0 ? -1.1 : terrainH(px, pz);
        const slope = Math.min(1, Math.abs(h - prevH) / Math.max(3, off));
        prevH = h;
        pos.push(px, h, pz);
        c.copy(ringColor(h, slope, beach, z));
        if (r === 0) c.multiplyScalar(0.72);      // wet rock at the waterline
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < n - 1; i++) {
      for (let r = 0; r < RINGS.length - 1; r++) {
        const a = base + i * RINGS.length + r;
        const b = a + 1;
        const cc = a + RINGS.length;
        const d = cc + 1;
        idx.push(a, cc, b, b, cc, d);
      }
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const land = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({
    vertexColors: true, flatShading: true, side: THREE.DoubleSide,
  }));
  land.frustumCulled = false;
  scene.add(land);

  // ---------- surf ribbon along the surveyed shore
  const spos = [], sidx = [];
  COAST.forEach((line, li) => {
    const side = (COAST_SIDE && COAST_SIDE[li]) || 1;
    const n = line.length / 2;
    if (n < 3) return;
    const b = spos.length / 3;
    for (let i = 0; i < n; i++) {
      const x = line[i * 2], z = line[i * 2 + 1];
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
      const tx = line[i1 * 2] - line[i0 * 2], tz = line[i1 * 2 + 1] - line[i0 * 2 + 1];
      const tl = Math.hypot(tx, tz) || 1;
      const nx = side * tz / tl, nz = -side * tx / tl;
      spos.push(x - nx * 3, 0.28, z - nz * 3);
      spos.push(x + nx * 13, 0.16, z + nz * 13);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = b + i * 2;
      sidx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  });
  const sgeo = new THREE.BufferGeometry();
  sgeo.setAttribute('position', new THREE.Float32BufferAttribute(spos, 3));
  sgeo.setIndex(sidx);
  sgeo.computeVertexNormals();
  const surf = new THREE.Mesh(sgeo, new THREE.MeshBasicMaterial({
    color: 0xeaf6fa, transparent: true, opacity: 0.38, depthWrite: false,
  }));
  surf.frustumCulled = false;
  surf.renderOrder = 2;
  scene.add(surf);

  // ---------- shoreline boulders and plateau cover
  const dummy = new THREE.Object3D();
  const boulders = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.MeshLambertMaterial({ flatShading: true }), 900);
  boulders.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(900 * 3), 3);
  boulders.frustumCulled = false;
  scene.add(boulders);

  const shrubs = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshLambertMaterial({ flatShading: true }), 2400);
  shrubs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(2400 * 3), 3);
  shrubs.frustumCulled = false;
  scene.add(shrubs);

  let bi = 0, si = 0;
  COAST.forEach((line, li) => {
    const side = (COAST_SIDE && COAST_SIDE[li]) || 1;
    const n = line.length / 2;
    for (let i = 0; i < n; i += 2) {
      const x = line[i * 2], z = line[i * 2 + 1];
      const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
      const tx = line[i1 * 2] - line[i0 * 2], tz = line[i1 * 2 + 1] - line[i0 * 2 + 1];
      const tl = Math.hypot(tx, tz) || 1;
      const nx = side * tz / tl, nz = -side * tx / tl;
      const beach = beachNear(x, z);
      // boulders at the waterline
      if (bi < 900 && beach < 0.5) {
        const off = 2 + hash2(i * 3.1, z * 0.7) * 12;
        const bx = x + nx * off + (hash2(z, i) - 0.5) * 6;
        const bz = z + nz * off + (hash2(i, z) - 0.5) * 6;
        const sc = 0.7 + hash2(bx, bz) * 2.4;
        dummy.position.set(bx, terrainH(bx, bz) + sc * 0.3, bz);
        dummy.scale.set(sc, sc * 0.75, sc);
        dummy.rotation.set(hash2(bx, bz) * 3, hash2(bz, bx) * 6, 0);
        dummy.updateMatrix();
        boulders.setMatrixAt(bi, dummy.matrix);
        c.setHSL(0.09, 0.06, 0.34 + hash2(bz, bx) * 0.18);
        boulders.setColorAt(bi, c);
        bi++;
      }
      // scrub on the slope behind
      if (si < 2400 && beach < 0.75) {
        const off = 14 + hash2(i * 1.7, z * 0.3) * 120;
        const sx2 = x + nx * off + (hash2(z * 0.5, i) - 0.5) * 22;
        const sz2 = z + nz * off + (hash2(i * 0.5, z) - 0.5) * 22;
        const h = terrainH(sx2, sz2);
        if (h > 2.2) {
          const sc = 0.5 + hash2(sx2, sz2) * 1.5;
          dummy.position.set(sx2, h + sc * 0.22, sz2);
          dummy.scale.set(sc * 1.5, sc * 0.55, sc * 1.5);
          dummy.rotation.set(0, hash2(sz2, sx2) * 6, 0);
          dummy.updateMatrix();
          shrubs.setMatrixAt(si, dummy.matrix);
          const purple = hash2(sx2 * 0.3, sz2 * 0.3) > 0.55;
          c.setHSL(purple ? 0.78 : 0.13, purple ? 0.22 : 0.42, purple ? 0.30 : 0.30);
          shrubs.setColorAt(si, c);
          si++;
        }
      }
    }
  });
  boulders.count = bi;
  shrubs.count = si;
  boulders.instanceMatrix.needsUpdate = true;
  shrubs.instanceMatrix.needsUpdate = true;

  // ---------- landmarks
  makeLandmarks(scene);
  const surfMat = surf.material;
  return {
    land, surf, reefs: [],
    update(t) {
      // the white water breathes with the sets, no per-frame geometry work
      surfMat.opacity = 0.26 + 0.16 * (0.5 + 0.5 * Math.sin(t * 0.7));
    },
  };
}

// ---------------------------------------------------------------- landmarks
function makeLandmarks(scene) {
  const stone = new THREE.MeshLambertMaterial({ color: 0x9a9a94, flatShading: true });
  const dark = new THREE.MeshLambertMaterial({ color: 0x3b3f42, flatShading: true });
  const white = new THREE.MeshLambertMaterial({ color: 0xe8e6df, flatShading: true });
  const red = new THREE.MeshLambertMaterial({ color: 0xa8402f, flatShading: true });
  const steel = new THREE.MeshLambertMaterial({ color: 0x8f9aa2, flatShading: true });
  const conc = new THREE.MeshLambertMaterial({ color: 0xb3b0a6, flatShading: true });

  // Phare du Petit Minou: white squat tower, black gallery, red lantern
  if (LIGHTHOUSE.length) {
    const [lx, lz] = LIGHTHOUSE;
    const g = new THREE.Group();
    const base = groundMin(lx, lz);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.5, 18, 10), white);
    tower.position.y = 9;
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 1.1, 10), dark);
    gallery.position.y = 18.4;
    const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.0, 2.6, 8), red);
    lamp.position.y = 20.2;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.6, 8), dark);
    cap.position.y = 22.2;
    const house = new THREE.Mesh(new THREE.BoxGeometry(7, 4, 5.5), white);
    house.position.set(6.5, 2, 1);
    g.add(tower, gallery, lamp, cap, house);
    g.position.set(lx, Math.max(base, 1) - 0.4, lz);
    scene.add(g);
  }

  // Pont de Recouvrance: lifting bridge, two stone piers + steel deck
  if (BRIDGE.length >= 4) {
    const ax = BRIDGE[0], az = BRIDGE[1], bx = BRIDGE[2], bz = BRIDGE[3];
    const L = Math.hypot(bx - ax, bz - az);
    const ang = Math.atan2(bx - ax, bz - az);
    const g = new THREE.Group();
    g.position.set((ax + bx) / 2, 7, (az + bz) / 2);
    g.rotation.y = ang;
    const pier = new THREE.BoxGeometry(6, 16, 9);
    const p1 = new THREE.Mesh(pier, stone); p1.position.set(-L * 0.28, 0, 0);
    const p2 = new THREE.Mesh(pier, stone); p2.position.set(L * 0.28, 0, 0);
    const towerH = 26;
    const t1 = new THREE.Mesh(new THREE.BoxGeometry(4.5, towerH, 5), steel);
    t1.position.set(-L * 0.28, towerH / 2, 0);
    const t2 = new THREE.Mesh(new THREE.BoxGeometry(4.5, towerH, 5), steel);
    t2.position.set(L * 0.28, towerH / 2, 0);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(L, 1.6, 11), conc);
    deck.position.y = 0;
    const top = new THREE.Mesh(new THREE.BoxGeometry(L * 0.62, 1.4, 4), steel);
    top.position.y = towerH;
    g.add(p1, p2, t1, t2, deck, top);
    scene.add(g);
  }

  // marina and harbour furniture: every pier polygon becomes a low concrete arm
  for (const line of PIERS) {
    if (line.length < 4) continue;
    const n = line.length / 2;
    for (let i = 0; i < n - 1; i++) {
      const ax = line[i * 2], az = line[i * 2 + 1], bx = line[i * 2 + 2], bz = line[i * 2 + 3];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 8 || L > 900) continue;
      const ang = Math.atan2(bx - ax, bz - az);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(6, 1.4, L), conc);
      arm.position.set((ax + bx) / 2, 1.1, (az + bz) / 2);
      arm.rotation.y = ang;
      arm.frustumCulled = false;
      scene.add(arm);
    }
  }

  // Moulin Blanc sands: a ribbon inside the surveyed beach polygon
  if (BEACH.length >= 6) {
    const pts = [];
    for (let i = 0; i < BEACH.length; i += 2) pts.push([BEACH[i], BEACH[i + 1]]);
    let cx = 0, cz = 0;
    for (const p of pts) { cx += p[0]; cz += p[1]; }
    cx /= pts.length; cz /= pts.length;
    const pos = [], idx = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      pos.push(p[0], 0.55, p[1]);
      pos.push(cx, 0.55, cz);
    }
    for (let i = 0; i < pts.length - 1; i++) idx.push(i * 2, i * 2 + 2, i * 2 + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const sand = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xdccba4 }));
    sand.frustumCulled = false;
    scene.add(sand);
  }
}
