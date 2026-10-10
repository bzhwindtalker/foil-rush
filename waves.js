// waves.js — shared Gerstner wave field. One table drives BOTH the GPU shader and the
// CPU physics, so what you see is exactly what you ride.
//
// Reference: Atlantic wind-swell off the Crozon peninsula (Finistère). Deep-water
// dispersion c = sqrt(g*L/2pi) + current drift. 8 components: a long groundswell
// train running downwind (+Z) plus spread cross-chop.
export const G = 9.81;

// dir = unit (x,z) the wave travels toward. length = metres. amp = metres.
// q = steepness (0..1 per wave, keeps crests from looping).
export const WAVES = [
  // ---- groundswell train (from behind, running +Z) ----
  { dx:  0.00, dz: 1.00, length: 52.0, amp: 1.30, q: 0.62, phase: 0.0  },
  { dx:  0.06, dz: 0.998, length: 38.0, amp: 0.95, q: 0.60, phase: 1.9  },
  { dx: -0.05, dz: 0.999, length: 27.0, amp: 0.62, q: 0.58, phase: 3.4  },
  { dx:  0.09, dz: 0.996, length: 18.5, amp: 0.34, q: 0.55, phase: 5.1  },
  // ---- wind chop / cross sea ----
  { dx:  0.42, dz: 0.91, length: 12.5, amp: 0.19, q: 0.50, phase: 0.8  },
  { dx: -0.36, dz: 0.93, length:  8.6, amp: 0.12, q: 0.48, phase: 2.6  },
  { dx:  0.66, dz: 0.75, length:  5.7, amp: 0.075, q: 0.45, phase: 4.0 },
  { dx: -0.72, dz: 0.69, length:  3.9, amp: 0.05, q: 0.42, phase: 5.7  },
];

// wind-driven surface current along the swell (m/s) — adds to every crest speed
export const CURRENT = 1.35;

export function waveParams(w) {
  const k = (2 * Math.PI) / w.length;
  const c = Math.sqrt(G / k) + CURRENT;   // deep-water phase speed + drift
  return { k, om: k * c, c };
}

// Frozen per-wave constants used by both worlds.
export const WP = WAVES.map(w => {
  const { k, om, c } = waveParams(w);
  return { ...w, k, om, c };
});

// ---------------------------------------------------------------- GLSL
export function glslWaveUniforms() {
  return `
uniform float uTime;
uniform float uAmp;   // set modulation: long-period groups of bigger swell
const int NW = ${WP.length};
uniform vec4 uWaveA[NW]; // x=dx z=dz y=k w=omega   (y unused slot kept for clarity)
uniform vec4 uWaveB[NW]; // x=amp y=q z=phase w=length
`;
}

export function glslWaveGen(name) {
  // Writes: float ${name}_y(vec2 p)  surface height
  //         vec3  ${name}_n(vec2 p, float lod)  surface normal
  //         vec3  ${name}_orb(vec2 p)  orbital (particle) velocity at surface
  return `
float ${name}_y(vec2 p){
  float y = 0.0;
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
    float th = A.z * dot(vec2(A.x, A.y), p) - A.w * uTime + B.z;
    y += B.x * uAmp * sin(th);
  }
  return y;
}
vec3 ${name}_n(vec2 p, float lod){
  // analytic Gerstner normal; lod scales the chop contribution so distant water stays calm
  float dYdx = 0.0, dYdz = 0.0, dX = 1.0, dZ = 1.0, dZdx = 0.0, dXdz = 0.0;
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
    float dx = A.x, dz = A.z, k = A.z, om = A.w;
    // A.z holds k (see packer) — recompute cleanly from length to avoid confusion
    k = 6.2831853 / B.w;
    float steep = B.y * (1.0 - smoothstep(0.55, 1.0, lod)) ; // calm the small stuff with distance
    float th = k * dot(vec2(dx, dz), p) - om * uTime + B.z;
    float ct = cos(th), st = sin(th);
    float qa = steep * B.x * uAmp;
    dX   -= qa * k * dx * dx * st;
    dZ   -= qa * k * dz * dz * st;
    dZdx -= qa * k * dz * dx * st;
    dXdz -= qa * k * dx * dz * st;
    dYdx += B.x * uAmp * k * dx * ct;
    dYdz += B.x * uAmp * k * dz * ct;
  }
  vec3 T = vec3(dX,  dYdx, dZdx);
  vec3 Bv = vec3(dXdz, dYdz, dZ);
  vec3 n = normalize(cross(Bv, T));
  if (n.y < 0.0) n = -n;
  return n;
}
float ${name}_jac(vec2 p){
  // Determinant of the horizontal Jacobian of the Gerstner map. It falls below 1
  // where the surface compresses and reaches 0 exactly where the crest folds over —
  // that is the physical onset of breaking, so it drives the whitewater.
  float dX = 1.0, dZ = 1.0, dZdx = 0.0, dXdz = 0.0;
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
    float k = 6.2831853 / B.w;
    float th = k * dot(vec2(A.x, A.y), p) - A.w * uTime + B.z;
    float st = sin(th);
    float qka = k * B.y * B.x * uAmp;
    dX   -= qka * A.x * A.x * st;
    dZ   -= qka * A.y * A.y * st;
    dZdx -= qka * A.y * A.x * st;
    dXdz -= qka * A.x * A.y * st;
  }
  return dX * dZ - dZdx * dXdz;
}
vec3 ${name}_orb(vec2 p){
  // first-order orbital velocity at the surface (deep water): particles move +dir on crests
  vec3 o = vec3(0.0);
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
    float k = 6.2831853 / B.w;
    float th = k * dot(vec2(A.x, A.y), p) - A.w * uTime + B.z;
    float v = B.x * uAmp * A.w * cos(th);
    o += vec3(A.x * v, -B.x * uAmp * A.w * sin(th), A.y * v);
  }
  return o;
}
`;
}

// Pack the tables for upload as THREE.Vector4 arrays.
export function packWaves() {
  const A = WP.map(w => [w.dx, w.dz, w.k, w.om]);
  const B = WP.map(w => [w.amp, w.q, w.phase, w.length]);
  return { A, B };
}

// ---------------------------------------------------------------- CPU
// Mirrors the shader exactly. NOTE: Gerstner displaces horizontally, so the
// parametric point is not the world point; we sample at the base coordinate,
// which is accurate to a few cm at these steepnesses and is what the physics uses.
// swell "sets": long-period groups, the thing downwind riders wait for
export function setScale(t) {
  const s1 = 0.5 + 0.5 * Math.sin(t * 0.0410 + 1.1);
  const s2 = 0.5 + 0.5 * Math.sin(t * 0.0173 + 4.2);
  return 0.74 + 0.52 * (s1 * 0.62 + s2 * 0.38);
}

export function sampleWaves(x, z, t, amp = 1) {
  let y = 0, px = 0, pz = 0;
  let dYdx = 0, dYdz = 0, dXdx = 1, dZdz = 1, dZdx = 0, dXdz = 0;
  let vx = 0, vz = 0, vy = 0;
  for (let i = 0; i < WP.length; i++) {
    const w = WP[i];
    const th = w.k * (w.dx * x + w.dz * z) - w.om * t + w.phase;
    const ct = Math.cos(th), st = Math.sin(th);
    y += w.amp * amp * st;
    px += w.q * w.amp * amp * w.dx * ct;
    pz += w.q * w.amp * amp * w.dz * ct;
    const qa = w.q * w.amp * amp;
    dXdx -= qa * w.k * w.dx * w.dx * st;
    dZdz -= qa * w.k * w.dz * w.dz * st;
    dZdx -= qa * w.k * w.dz * w.dx * st;
    dXdz -= qa * w.k * w.dx * w.dz * st;
    dYdx += w.amp * amp * w.k * w.dx * ct;
    dYdz += w.amp * amp * w.k * w.dz * ct;
    const v = w.amp * amp * w.om * ct;      // horizontal orbital component
    vx += w.dx * v;
    vz += w.dz * v;
    vy += -w.amp * amp * w.om * st;         // vertical orbital component
  }
  // normal from the same tangents as the shader
  const tx = dXdx, ty = dYdx, tz = dZdx;
  const bx = dXdz, by = dYdz, bz = dZdz;
  let nx = by * tz - bz * ty;
  let ny = bz * tx - bx * tz;
  let nz = bx * ty - by * tx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
  return {
    y, nx, ny, nz,
    // surface slope (dz-normalised) — the "downhill" the rider pumps along
    slopeX: dYdx, slopeZ: dYdz,
    vx, vz, vy,
    px: x + px, pz: z + pz,
  };
}
