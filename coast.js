// coast.js — Presqu'île de Crozon shoreline (Finistère, Bretagne).
//
// Geology that drives the look (from real references):
//  * grès armoricain — ochre/rust sandstone, thick horizontal bedding planes,
//    standing as near-vertical cliff walls pierced by gullies (Pointe de Pen-Hir,
//    Cap de la Chèvre, Pointe de Dinan)
//  * granite boulders, grey and the pink of the Côte de Granit Rose
//  * plateau crowned with bruyère (heather, purple) and ajoncs (gorse, yellow)
//  * wide pale-sand coves with dunes and marram (Pors Péron, Pors Théolen)
//  * wind-bent maritime pines, slate-roof stone houses, Breton lighthouses
//  * offshore pinnacle stacks (Tas de Pois silhouette)
//
// The shoreline is a deterministic sum of sines evaluated identically in JS and
// GLSL, so what you crash into is exactly what you see.
import * as THREE from './three.module.js';

export const FINISH_Z = 16000;
export const START_Z = 0;

// ---------------------------------------------------------------- shared math
export const SHORE_GLSL = `
float shoreX(float z){
  return -175.0
       + 62.0 * sin(z * 0.00310 + 0.7)
       + 38.0 * sin(z * 0.00710 + 2.1)
       + 21.0 * sin(z * 0.01730 + 4.4)
       + 11.0 * sin(z * 0.03100 + 1.2);
}
float cliffAmt(float z){
  float a = 0.5 + 0.5 * sin(z * 0.000420 + 1.3);
  float b = 0.5 + 0.5 * sin(z * 0.001100 + 4.0);
  float c = 0.5 + 0.5 * sin(z * 0.002900 + 0.2);
  float v = clamp(a * 0.58 + b * 0.30 + c * 0.24, 0.0, 1.0);
  float cove0 = exp(-pow((z - 0.0) / 300.0, 2.0));
  float coveF = exp(-pow((z - FINZ) / 300.0, 2.0));
  return v * (1.0 - clamp(cove0 + coveF, 0.0, 1.0) * 0.93);
}
float sandWidth(float ca){ return 8.0 + 58.0 * (1.0 - ca); }
float cliffHeight(float ca){ return 6.0 + 44.0 * ca; }
float cliffRun(float ca){ return 5.0 + 27.0 * ca; }
float coastProfile(float d, float ca){
  float sw = sandWidth(ca);
  float ch = cliffHeight(ca);
  float cr = cliffRun(ca);
  float beach = min(d, sw) * (0.95 / max(sw, 1.0));
  float t = clamp((d - sw) / cr, 0.0, 1.0);
  float rise = ch * (t * t * (3.0 - 2.0 * t));
  float plateau = max(0.0, d - sw - cr) * 0.055;
  return beach + rise + plateau;
}
`;

export function shoreX(z) {
  return -175.0
    + 62.0 * Math.sin(z * 0.00310 + 0.7)
    + 38.0 * Math.sin(z * 0.00710 + 2.1)
    + 21.0 * Math.sin(z * 0.01730 + 4.4)
    + 11.0 * Math.sin(z * 0.03100 + 1.2);
}
export function cliffAmt(z) {
  const a = 0.5 + 0.5 * Math.sin(z * 0.000420 + 1.3);
  const b = 0.5 + 0.5 * Math.sin(z * 0.001100 + 4.0);
  const c = 0.5 + 0.5 * Math.sin(z * 0.002900 + 0.2);
  const v = Math.max(0, Math.min(1, a * 0.58 + b * 0.30 + c * 0.24));
  const cove0 = Math.exp(-Math.pow(z / 300.0, 2));
  const coveF = Math.exp(-Math.pow((z - FINISH_Z) / 300.0, 2));
  return v * (1 - Math.min(1, cove0 + coveF) * 0.93);
}


// ---- shared noise: identical, precision-stable in JS and GLSL ----
// "hash without sine": only fract/mul/add, so float32 (GLSL) and float64 (JS)
// agree to ~1e-6 and terrain height matches between the two exactly enough for
// prop placement to stay glued to the ground.
export const NOISE_GLSL = `
float hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  float a = hash12(i), b = hash12(i+vec2(1.0,0.0));
  float c = hash12(i+vec2(0.0,1.0)), d = hash12(i+vec2(1.0,1.0));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.07; a*=0.5;} return s; }
`;

function fract(x) { return x - Math.floor(x); }
export function jsHash12(x, y) {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
export function jsVnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = jsHash12(ix, iy), b = jsHash12(ix + 1, iy);
  const c = jsHash12(ix, iy + 1), d = jsHash12(ix + 1, iy + 1);
  return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy;
}
export function jsFbm(x, y) { let a = 0.5, s = 0; for (let i = 0; i < 4; i++) { s += a * jsVnoise(x, y); x *= 2.07; y *= 2.07; a *= 0.5; } return s; }

function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  return (hash2(ix, iy) * (1 - ux) + hash2(ix + 1, iy) * ux) * (1 - uy)
       + (hash2(ix, iy + 1) * (1 - ux) + hash2(ix + 1, iy + 1) * ux) * uy;
}


// The rendered terrain is a linear interpolation of a ~2 m x ~9 m grid, so the
// analytic height can sit several metres above the drawn surface on a crest.
// Sampling the cell corners and taking the minimum keeps props buried, never floating.
export function groundMin(x, z) {
  const dx = 2.0, dz = 4.5;
  let h = terrainH(x, z);
  for (const [ox, oz] of [[dx,0],[-dx,0],[0,dz],[0,-dz],[dx,dz],[-dx,-dz],[dx,-dz],[-dx,dz]]) {
    h = Math.min(h, terrainH(x + ox, z + oz));
  }
  return h;
}

export function terrainH(x, z) {
  const ca = cliffAmt(z);
  const d = shoreX(z) - x;
  if (d <= 0) return -1.2 + d * 0.13;
  const sw = 8 + 58 * (1 - ca), ch = 6 + 44 * ca, cr = 5 + 27 * ca;
  const beach = Math.min(d, sw) * (0.95 / Math.max(sw, 1));
  const t = Math.max(0, Math.min(1, (d - sw) / cr));
  const rise = ch * (t * t * (3 - 2 * t));
  const plat = Math.max(0, d - sw - cr) * 0.055;
  let h = beach + rise + plat;
  const mask = Math.max(0, Math.min(1, d / 14));
  h += (jsFbm(x * 0.019, z * 0.019) - 0.5) * 9.0 * ca * mask;
  h += (jsFbm(x * 0.058, z * 0.058) - 0.5) * 1.7 * mask;
  return h;
}

// ---------------------------------------------------------------- GLSL terrain
const COAST_VERT = `
uniform vec2  uOrigin;
uniform float uTime;
uniform float uFinZ;
${SHORE_GLSL.replace('FINZ', 'uFinZ')}
varying vec3  vWorld;
varying vec3  vNorm;
varying float vD;
varying float vCa;
${NOISE_GLSL}

float th(vec2 p){
  float ca = cliffAmt(p.y);
  float d  = shoreX(p.y) - p.x;
  if (d <= 0.0) return -1.2 + d * 0.13;
  float h = coastProfile(d, ca);
  float mask = clamp(d / 14.0, 0.0, 1.0);
  h += (fbm(p*0.019) - 0.5) * 9.0 * ca * mask;
  h += (fbm(p*0.058) - 0.5) * 1.7 * mask;
  return h;
}
void main(){
  vec2 base = position.xz + uOrigin;
  float e = 3.0;
  float h  = th(base);
  vec3 n = normalize(vec3(-(th(base+vec2(e,0.0))-th(base-vec2(e,0.0)))/(2.0*e), 1.0,
                         -(th(base+vec2(0.0,e))-th(base-vec2(0.0,e)))/(2.0*e)));
  vec3 p = vec3(base.x, h, base.y);
  vWorld = p; vNorm = n;
  vD = shoreX(base.y) - base.x;
  vCa = cliffAmt(base.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const COAST_FRAG = `
precision highp float;
uniform vec3 uSun, uSkyCol, uFogCol;
uniform float uTime;
varying vec3 vWorld; varying vec3 vNorm; varying float vD; varying float vCa;
${NOISE_GLSL}

void main(){
  vec3 N = normalize(vNorm);
  vec3 L = normalize(uSun);
  vec3 V = normalize(cameraPosition - vWorld);
  float h = vWorld.y;
  float slope = 1.0 - clamp(N.y, 0.0, 1.0);

  float fine   = fbm(vWorld.xz * 0.9);
  float mid    = fbm(vWorld.xz * 0.14);
  // horizontal bedding planes of the grès armoricain: thick, slightly wavy strata
  float dir  = atan(N.z, N.x);
  float band = 0.5 + 0.5 * sin(h * 1.05 + mid * 6.0 + sin(vWorld.z * 0.02) * 1.4);
  float band2= 0.5 + 0.5 * sin(h * 3.30 + mid * 3.0);
  // vertical joints / gullies cutting the wall
  float joint = smoothstep(0.46, 0.60, fbm(vec2(vWorld.z * 0.28, h * 0.06)));

  vec3 sandstoneDark = vec3(0.36, 0.22, 0.14);
  vec3 sandstoneMid  = vec3(0.60, 0.36, 0.20);
  vec3 sandstoneWarm = vec3(0.82, 0.54, 0.30);
  vec3 graniteGrey   = mix(vec3(0.46,0.45,0.46), vec3(0.64,0.63,0.64), fine);
  vec3 granitePink   = mix(vec3(0.68,0.52,0.50), vec3(0.80,0.66,0.63), fine);

  vec3 strata = mix(sandstoneDark, sandstoneMid, band);
  strata = mix(strata, sandstoneWarm, smoothstep(0.55, 0.95, band2) * 0.55);
  vec3 granite = mix(graniteGrey, granitePink,
                     smoothstep(0.52, 0.78, 0.5 + 0.5*sin(vWorld.z*0.013 + mid*4.0)));
  vec3 rock = mix(granite, strata, smoothstep(0.30, 0.70, mid));
  rock *= 0.74 + 0.26 * band;                       // bedding shadows
  rock *= 1.0 - joint * 0.34;                       // dark gullies
  rock *= 0.88 + 0.24 * fine;                       // grain

  vec3 sand   = mix(vec3(0.88,0.80,0.63), vec3(0.79,0.71,0.53), fine);
  vec3 wetSand= vec3(0.52,0.47,0.37);
  vec3 heather= mix(vec3(0.36,0.24,0.44), vec3(0.26,0.17,0.33), fine);
  vec3 gorse  = mix(vec3(0.72,0.58,0.20), vec3(0.58,0.46,0.14), fine);
  vec3 grass  = mix(vec3(0.28,0.36,0.20), vec3(0.20,0.28,0.14), fine);

  // ---- masks ----
  float rockMask = smoothstep(0.16, 0.46, slope);
  float nearSea  = 1.0 - smoothstep(2.0, 26.0, vD);
  float veg      = (1.0 - rockMask) * smoothstep(1.6, 6.0, h) * smoothstep(6.0, 26.0, vD);
  float sandMask = (1.0 - rockMask) * (1.0 - veg) * (1.0 - vCa*0.35)
                 * smoothstep(4.0, 0.6, h) * (1.0 - smoothstep(30.0, 70.0, vD));

  vec3 col = rock;
  col = mix(col, mix(wetSand, sand, smoothstep(0.0, 1.6, h)), smoothstep(2.2, 0.2, h) * (1.0 - rockMask*0.7));
  col = mix(col, sand, clamp(sandMask, 0.0, 1.0));
  float flower = 0.5 + 0.5*sin(vWorld.z*0.0035 + vWorld.x*0.007 + mid*7.0);
  vec3 moor = mix(grass, mix(heather, gorse, smoothstep(0.30,0.80,flower)), smoothstep(0.10,0.70,flower));
  col = mix(col, moor, clamp(veg, 0.0, 1.0));

  // ambient occlusion in the creases
  col *= 0.80 + 0.20 * clamp(N.y, 0.0, 1.0);

  // ---- lighting ----
  float diff = max(dot(N, L), 0.0);
  float sky  = 0.5 + 0.5 * N.y;
  vec3 light = uSkyCol * sky * 0.62 + vec3(1.0,0.94,0.82) * diff * 1.05;
  col *= light;

  float dist = length(cameraPosition - vWorld);
  float fogF = 1.0 - exp(-pow(dist / 1300.0, 2.1));
  col = mix(col, uFogCol, clamp(fogF * 0.95, 0.0, 0.88));

  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- builder
export function makeCoast(scene) {
  const COAST_W = 900, COAST_L = 2800;
  const CX = -250;                                   // mesh centred here in X
  const geo = new THREE.PlaneGeometry(COAST_W, COAST_L, 230, 320);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uOrigin: { value: new THREE.Vector2(CX, 0) },
      uTime: { value: 0 }, uFinZ: { value: FINISH_Z },
      uSun: { value: new THREE.Vector3(0.32, 0.40, -0.86).normalize() },
      uSkyCol: { value: new THREE.Color(0xa6c8e2) },
      uFogCol: { value: new THREE.Color(0xbcd4e6) },
    },
    vertexShader: COAST_VERT, fragmentShader: COAST_FRAG,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  // ---------- instanced flora & loose rock ----------
  const dummy = new THREE.Object3D();
  const cInst = new THREE.Color();

  const boulderGeo = new THREE.IcosahedronGeometry(1, 0);
  const boulderMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const NB = 560;
  const boulders = new THREE.InstancedMesh(boulderGeo, boulderMat, NB);
  boulders.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NB * 3), 3);
  boulders.frustumCulled = false; scene.add(boulders);

  // low dense mats of heather / gorse — NOT boulder-shaped
  const matGeo = new THREE.IcosahedronGeometry(1, 1);
  const matMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const NS = 2200;
  const shrubs = new THREE.InstancedMesh(matGeo, matMat, NS);
  shrubs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NS * 3), 3);
  shrubs.frustumCulled = false; scene.add(shrubs);

  const trGeo = new THREE.CylinderGeometry(0.13, 0.26, 1, 6);
  const foGeo = new THREE.IcosahedronGeometry(1, 1);
  const treeMat = new THREE.MeshLambertMaterial({ flatShading: true });
  const NT = 300;
  const trunks = new THREE.InstancedMesh(trGeo, treeMat, NT);
  trunks.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NT * 3), 3);
  const crowns = new THREE.InstancedMesh(foGeo, treeMat, NT);
  crowns.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(NT * 3), 3);
  trunks.frustumCulled = crowns.frustumCulled = false;
  scene.add(trunks, crowns);

  // ---------- landmarks ----------
  const landmarks = new THREE.Group(); scene.add(landmarks);

  function lighthouse(x, z, scale) {
    const g = new THREE.Group();
    const white = new THREE.MeshStandardMaterial({ color: 0xf4f2ec, roughness: 0.75 });
    const red = new THREE.MeshStandardMaterial({ color: 0xb8352a, roughness: 0.70 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x1e2227, roughness: 0.60 });
    const glassM = new THREE.MeshStandardMaterial({ color: 0xffe9a6, emissive: 0x6a5410, roughness: 0.25 });
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 2.5, 17, 20), white);
    tower.position.y = 8.5; g.add(tower);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(1.48, 1.60, 3.0, 20), red);
    band.position.y = 15.0; g.add(band);
    const gallery = new THREE.Mesh(new THREE.CylinderGeometry(2.15, 2.15, 0.55, 20), dark);
    gallery.position.y = 17.3; g.add(gallery);
    const rail = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.06, 6, 20), dark);
    rail.rotation.x = Math.PI / 2; rail.position.y = 18.1; g.add(rail);
    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(1.30, 1.30, 2.3, 14), glassM);
    lantern.position.y = 18.6; g.add(lantern);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(1.62, 1.7, 14), dark);
    roof.position.y = 20.6; g.add(roof);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.4, 3.2, 18), red);
    base.position.y = 1.6; g.add(base);
    const bea = new THREE.Mesh(new THREE.ConeGeometry(2.2, 3.2, 10), white);
    bea.position.set(0, 3.0, 0); g.add(bea);
    g.position.set(x, terrainH(x, z) - 0.5, z);
    g.scale.setScalar(scale);
    landmarks.add(g);
    return g;
  }

  function stoneHouse(x, z, w, d, rot) {
    const g = new THREE.Group();
    const wallCol = [0xece7db, 0xdcd2be, 0xcabfa8, 0xc2c7c3][Math.floor(Math.random() * 4)];
    const wall = new THREE.MeshStandardMaterial({ color: wallCol, roughness: 0.85 });
    const slate = new THREE.MeshStandardMaterial({ color: 0x454b54, roughness: 0.8 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, 3.3, d), wall);
    body.position.y = 1.65; g.add(body);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.80, 2.3, 4), slate);
    roof.position.y = 4.45; roof.rotation.y = Math.PI / 4; g.add(roof);
    const chim = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.7, 0.6), slate);
    chim.position.set(w * 0.26, 5.2, 0); g.add(chim);
    g.position.set(x, terrainH(x, z), z);
    g.rotation.y = rot;
    landmarks.add(g);
    return g;
  }

  function jetty(x, z, len, rot) {
    const g = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: 0x6d6a63, roughness: 0.9 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(len, 3.4, 2.6), stone);
    wall.position.y = 1.0; g.add(wall);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(len, 0.35, 3.0), stone);
    cap.position.y = 2.8; g.add(cap);
    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 3.4, 8), stone);
      b.position.set(-len / 2 + 2 + i * (len - 4) / 4, 1.0, 1.0); g.add(b);
    }
    g.position.set(x, 0.2, z); g.rotation.y = rot;
    landmarks.add(g);
    return g;
  }

  // start hamlet (Pors Péron) + jetty, a headland lighthouse mid-course and
  // the finish lighthouse
  lighthouse(-345, 720, 1.30);
  lighthouse(-320, FINISH_Z - 780, 1.5);
  jetty(shoreX(120) + 22, 120, 34, 0.10);
  for (let i = 0; i < 11; i++) {
    const z = 20 + i * 42 + (Math.random() - 0.5) * 14;
    const x = shoreX(z) - 78 - Math.random() * 90;
    stoneHouse(x, z, 7 + Math.random() * 4.5, 6 + Math.random() * 3.5, Math.random() * 0.8 - 0.4);
  }
  for (let i = 0; i < 6; i++) {
    const z = 70 + i * 55 + Math.random() * 20;
    const x = shoreX(z) - 150 - Math.random() * 70;
    stoneHouse(x, z, 9 + Math.random() * 5, 7 + Math.random() * 4, Math.random() * 1.2);
  }

  // ---------- obstacles / reefs ----------
  const reefs = [];
  const reefGroup = new THREE.Group(); scene.add(reefGroup);
  const reefMat = new THREE.MeshLambertMaterial({ color: 0x6d7066, flatShading: true });
  const stackMat = new THREE.MeshLambertMaterial({ color: 0x797b70, flatShading: true });

  // ---------- start / finish gates ----------
  const markers = new THREE.Group(); scene.add(markers);
  const flagCanvas = (() => {
    const cv = document.createElement('canvas'); cv.width = 160; cv.height = 20;
    const cx = cv.getContext('2d');
    for (let i = 0; i < 160; i++) for (let j = 0; j < 20; j++) {
      cx.fillStyle = ((i + j) % 2) ? '#fff' : '#15181c'; cx.fillRect(i, j, 1, 1);
    }
    return new THREE.CanvasTexture(cv);
  })();
  function gate(z, checker, label) {
    const g = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0xf5b731, roughness: 0.7 });
    const x1 = shoreX(z) + 24, x2 = shoreX(z) + 330;
    for (const x of [x1, x2]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 13, 10), postMat);
      p.position.set(x, 6.5, z); g.add(p);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.55, 10, 8), postMat);
      ball.position.set(x, 13.3, z); g.add(ball);
    }
    if (checker) {
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(x2 - x1, 9),
        new THREE.MeshBasicMaterial({ map: flagCanvas, side: THREE.DoubleSide }));
      banner.position.set((x1 + x2) / 2, 10.6, z);
      g.add(banner);
    }
    markers.add(g);
  }
  gate(START_Z, false);
  gate(4000, true);
  gate(FINISH_Z, true);

  // ---------- recycle with the player ----------
  let builtCenter = null;

  function place(i, seed) { const r = hash2(i * 1.7 + seed, builtCenter * 0.13); return r; }

  function rebuildProps(centerZ) {
    builtCenter = centerZ;
    const Z0 = centerZ - 500, Z1 = centerZ + 2300;

    // ---- boulders: shore platforms, cliff feet, scattered on the moor ----
    for (let i = 0; i < NB; i++) {
      const r1 = place(i, 11), r2 = place(i, 37), r3 = place(i, 61), r4 = place(i, 83);
      const z = Z0 + (Z1 - Z0) * ((i + r1 * 0.9) / NB);
      const ca = cliffAmt(z), sx = shoreX(z);
      let x;
      if (r4 < 0.60) x = sx + (r2 < 0.62 ? -1 : 1) * (1.5 + r3 * 20);   // waterline platform
      else if (r4 < 0.85) x = sx - 25 - r3 * 60;                        // cliff foot
      else x = sx - 60 - r3 * 110;                                      // moor top
      const y = groundMin(x, z);
      const s = 0.6 + r2 * 2.4 + ca * 1.6;
      dummy.position.set(x, y - s * 0.34 + s * 0.22, z);
      dummy.rotation.set(r1 * 3, r2 * 6.28, r3 * 3);
      dummy.scale.set(s * (0.85 + r1 * 0.5), s * (0.55 + r2 * 0.4), s * (0.85 + r3 * 0.5));
      dummy.updateMatrix();
      boulders.setMatrixAt(i, dummy.matrix);
      if (r3 < 0.32) cInst.setRGB(0.58, 0.45, 0.44);          // pink granite
      else if (r3 < 0.80) cInst.setRGB(0.38, 0.38, 0.39);      // grey granite
      else cInst.setRGB(0.34, 0.26, 0.20);                     // sandstone slab
      cInst.multiplyScalar(0.72 + r2 * 0.26);
      boulders.setColorAt(i, cInst);
    }

    // ---- heather / gorse mats on the plateau ----
    for (let i = 0; i < NS; i++) {
      const r1 = place(i, 101), r2 = place(i, 103), r3 = place(i, 107), r4 = place(i, 127);
      const z = Z0 + (Z1 - Z0) * ((i + r1 * 0.8) / NS);
      const sx = shoreX(z);
      const x = sx - 22 - r2 * 140;
      const y = groundMin(x, z);
      if (y < 2.2) { dummy.position.set(0, -999, 0); dummy.scale.setScalar(0.001); dummy.updateMatrix(); shrubs.setMatrixAt(i, dummy.matrix); continue; }
      const s = 0.8 + r3 * 2.0;
      dummy.position.set(x, y - s * 0.22 + s * 0.10, z);
      dummy.rotation.set(r1 * 0.4, r2 * 6.28, 0);
      dummy.scale.set(s, s * (0.20 + r4 * 0.22), s * (0.8 + r1 * 0.4));
      dummy.updateMatrix();
      shrubs.setMatrixAt(i, dummy.matrix);
      if (r4 < 0.42) cInst.setRGB(0.34, 0.23, 0.42);           // bruyère
      else if (r4 < 0.68) cInst.setRGB(0.68, 0.55, 0.19);      // ajoncs en fleur
      else cInst.setRGB(0.24, 0.32, 0.16);                     // low scrub
      shrubs.setColorAt(i, cInst);
    }

    // ---- wind-bent maritime pines ----
    for (let i = 0; i < NT; i++) {
      const r1 = place(i, 201), r2 = place(i, 203), r3 = place(i, 207), r4 = place(i, 211);
      const z = Z0 + (Z1 - Z0) * ((i + r1 * 0.7) / NT);
      const sx = shoreX(z);
      const x = sx - 55 - r2 * 130;
      const y = groundMin(x, z);
      const skip = y < 6.5 || r3 < 0.34;
      if (skip) {
        dummy.position.set(0, -999, 0); dummy.scale.setScalar(0.001); dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix); crowns.setMatrixAt(i, dummy.matrix);
        continue;
      }
      const hgt = 6 + r3 * 7;
      const lean = 0.10 + r4 * 0.20;
      dummy.position.set(x, y - 0.9 + hgt * 0.5, z);
      dummy.rotation.set(0, r1 * 6.28, lean);
      dummy.scale.set(0.85 + r2 * 0.5, hgt, 0.85 + r2 * 0.5);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      cInst.setRGB(0.26, 0.19, 0.13); trunks.setColorAt(i, cInst);
      const cw = 2.2 + r4 * 2.2;
      dummy.position.set(x - Math.sin(lean) * hgt * 0.55, y - 0.9 + hgt * 0.90, z);
      dummy.rotation.set(0, r1 * 6.28, lean * 0.7);
      dummy.scale.set(cw * 1.15, cw * 0.85, cw * 1.15);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      const g2 = r2 * 0.20;
      cInst.setRGB(0.11 + g2 * 0.3, 0.21 + g2 * 0.4, 0.11 + g2 * 0.2);
      crowns.setColorAt(i, cInst);
    }
    for (const m of [boulders, shrubs, trunks, crowns]) {
      m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true;
    }

    // ---- reefs + pinnacle stacks ----
    while (reefGroup.children.length) { const c = reefGroup.children.pop(); reefGroup.remove(c); }
    reefs.length = 0;
    for (let z = Z0; z < Z1; z += 48) {
      const r1 = hash2(z * 0.7, 3.3), r2 = hash2(z * 1.3, 9.1), r3 = hash2(z * 2.1, 5.7), r4 = hash2(z * 3.7, 1.9);
      if (r1 < 0.44) continue;
      const g = new THREE.Group();
      const cx = shoreX(z) + 48 + r3 * 170;
      const baseR = 4 + r2 * 9;
      const n = 2 + Math.floor(r2 * 4);
      for (let i = 0; i < n; i++) {
        const rr = baseR * (0.45 + hash2(z + i * 7.7, 1.1) * 0.75);
        const m = new THREE.Mesh(new THREE.DodecahedronGeometry(rr, 0), reefMat);
        m.position.set((hash2(z + i, 2) - 0.5) * baseR * 1.5,
                       rr * 0.75 + hash2(z + i, 3) * baseR * 0.7,
                       (hash2(z + i, 4) - 0.5) * baseR * 1.5);
        m.rotation.set(hash2(z + i, 5) * 3, hash2(z + i, 6) * 6, hash2(z + i, 7) * 3);
        g.add(m);
      }
      // occasional tall stack (Tas de Pois)
      if (r4 > 0.80) {
        const sh = baseR * (2.4 + r1 * 1.6);
        const stack = new THREE.Mesh(new THREE.CylinderGeometry(baseR * 0.32, baseR * 0.68, sh, 7), stackMat);
        stack.position.set((hash2(z, 8) - 0.5) * baseR, sh * 0.5 - baseR * 0.5, (hash2(z, 9) - 0.5) * baseR);
        stack.rotation.y = hash2(z, 10) * 3;
        g.add(stack);
      }
      g.position.set(cx, -baseR * 0.85, z);
      reefGroup.add(g);
      reefs.push({ x: cx, z, r: baseR * 1.15 });
      if (baseR > 8.5) reefs.push({ x: cx + baseR * 1.5, z: z + baseR * 1.1, r: baseR * 0.7 });
    }
  }
  rebuildProps(600);

  return {
    mesh, mat, reefs, landmarks, markers,
    update(t, playerZ, dt) {
      mat.uniforms.uTime.value = t;
      const snapped = Math.round(playerZ / 10) * 10;
      const oz = snapped - 400;
      mat.uniforms.uOrigin.value.set(CX, oz);
      mesh.position.set(CX, 0, oz);
      mesh.updateMatrixWorld();
      if (builtCenter === null || Math.abs(playerZ - builtCenter) > 450) rebuildProps(playerZ);
    },
    shoreAt: shoreX, cliffA: cliffAmt, heightAt: terrainH,
  };
}
