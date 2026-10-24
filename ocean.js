// ocean.js — Atlantic swell surface for the Crozon downwind run.
// Infinite grid that follows the camera (snapped so the wave phase is world-stable),
// Gerstner displacement + analytic normals from waves.js, and a shading model built
// to read like real water:
//   * Fresnel mix against a *structured* sky (gradient + cloud banks + sun), so
//     grazing angles show wave shape instead of a flat mirror
//   * sharp sun glitter path with sparkle
//   * subsurface green on thin wave backs, self-shadowing in the troughs
//   * wind-driven whitecaps and wind streaks
//   * shore wash / breaking foam band and a shallow turquoise shelf
//   * board wake ribbon
import * as THREE from './three.module.js';
import { coastDist, FINISH_Z } from './coast.js';

// ---- signed distance to the surveyed shore, baked once into a small texture
const COAST_BOX = [-2800, -800, 5600, FINISH_Z + 2200];   // x0, z0, width, height
function makeCoastTexture() {
  const NX = 320, NZ = 160;
  const data = new Uint8Array(NX * NZ * 4);
  for (let j = 0; j < NZ; j++) {
    for (let i = 0; i < NX; i++) {
      const x = COAST_BOX[0] + (i + 0.5) / NX * COAST_BOX[2];
      const z = COAST_BOX[1] + (j + 0.5) / NZ * COAST_BOX[3];
      const d = coastDist(x, z);
      const v = Math.round(Math.max(0, Math.min(1, (d + 450) / 900)) * 255);
      const o = (j * NX + i) * 4;
      data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, NX, NZ, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
import { glslWaveUniforms, glslWaveGen, packWaves } from './waves.js';
import { SUN_DIR } from './sky.js';

const SIZE = 2400;
const SEG = 340;        // ~7.1 m cells: 45% fewer triangles, still crisp up close

const VERT = `
${glslWaveUniforms()}
uniform vec2  uOrigin;
varying vec3  vWorld;
varying vec3  vNorm;
varying float vDist;
varying float vSteep;
varying float vFold;
${glslWaveGen('wv')}
void main(){
  vec2 base = position.xz + uOrigin;
  float y = wv_y(base);
  vec2 disp = vec2(0.0);
  for (int i = 0; i < NW; i++) {
    vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
    float k = 6.2831853 / B.w;
    float th = k * dot(vec2(A.x,A.y), base) - A.w * uTime + B.z;
    disp += B.y * B.x * uAmp * vec2(A.x, A.y) * cos(th);
  }
  vec3 p = vec3(base.x + disp.x, y, base.y + disp.y);
  vWorld = p;
  vDist  = length(p - cameraPosition);
  vNorm  = wv_n(base, clamp(vDist/520.0, 0.0, 1.0));
  vSteep = length(disp) / 1.9;
  vFold  = wv_jac(base);          // <1 compressing, <=0 the crest is folding over
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const FRAG = `
precision highp float;
uniform float uTime;
uniform vec3  uSun;
uniform vec3  uDeep, uShallow, uFoam;
uniform sampler2D uCoast;      // R = signed distance to the surveyed shore (-450..+450 m)
uniform vec4  uCoastBox;      // x0, z0, width, height in world units
uniform vec3  uCamPos;
uniform float uWakeAmt;
uniform vec2  uWake[10];
uniform float uWakeT[10];
varying vec3  vWorld;
varying vec3  vNorm;
varying float vDist;
varying float vSteep;
varying float vFold;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y);
}
float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.07; a*=0.5;} return s; }
float fbm5(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5;} return s; }
// cellular (Worley) noise — curdled churn reads far more like whitewater than smooth fBm
float hash21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float cellular(vec2 p){
  vec2 i = floor(p), f = fract(p);
  float d = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = vec2(hash21(i+g), hash21(i+g+19.7));
    d = min(d, length(g + o - f));
  }
  return d;
}

// cheap analytic sky matching the dome: gradient + sun glow + cloud banks
vec3 skyAt(vec3 d, vec3 L){
  float y = max(d.y, 0.0);
  vec3 c = mix(vec3(0.80,0.87,0.93), vec3(0.17,0.42,0.70), pow(y, 0.52));
  float sd = max(dot(d, L), 0.0);
  c += vec3(1.0,0.90,0.72) * pow(sd, 16.0) * 0.42;
  c += vec3(1.0,0.96,0.86) * pow(sd, 420.0) * 2.2;
  // cloud bank structure: this is what gives water shape at grazing angles
  vec2 cuv = d.xz / max(y, 0.035);
  float cl = fbm(cuv*0.055 + vec2(uTime*0.0045, uTime*0.0022));
  float cl2 = fbm(cuv*0.16 - vec2(uTime*0.010, 0.0) + 21.0);
  float dens = smoothstep(0.50, 0.86, cl*0.72 + cl2*0.34);
  c = mix(c, vec3(0.96,0.965,0.975), dens * smoothstep(0.0, 0.10, y) * 0.80);
  return c;
}

void main(){
  vec3 N = normalize(vNorm);
  vec3 V = normalize(uCamPos - vWorld);
  vec3 L = normalize(uSun);
  float lod = clamp(vDist/520.0, 0.0, 1.0);

  // --- micro ripple detail: two crossed scales so it never reads as a grid ---
  vec2 rp = vWorld.xz * 0.9 + vec2(uTime*0.9, uTime*0.45);
  float n1 = fbm5(rp*0.55);
  float n2 = fbm5(rp*0.55 + vec2(0.07,0.0));
  float n3 = fbm5(rp*0.55 + vec2(0.0,0.07));
  // second layer, rotated ~30 deg, finer and faster: capillary chop
  vec2 rq = vec2(vWorld.x*0.87 - vWorld.z*0.49, vWorld.x*0.49 + vWorld.z*0.87) * 2.35
          + vec2(uTime*1.25, -uTime*0.80);
  float n4 = fbm5(rq);
  float n5 = fbm5(rq + vec2(0.09, 0.05));
  vec3 micro = vec3((n1-n2)*3.0 + (n4-n5)*1.7, 1.0, (n1-n3)*3.0 + (n4-n5)*1.2);
  float mAmt = 0.30 * (1.0 - lod);
  N = normalize(mix(N, normalize(micro), mAmt));

  // --- fresnel (water reflectance is near zero at low angles: the sea goes dark) ---
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fres = clamp(0.018 + 0.982 * pow(1.0 - ndv, 5.0), 0.0, 1.0);

  // --- water body: strong crest/trough contrast, lit by slope ---
  vec2 cuv = vec2((vWorld.x - uCoastBox.x) / uCoastBox.z, (vWorld.z - uCoastBox.y) / uCoastBox.w);
  float inBox = step(0.0, cuv.x) * step(cuv.x, 1.0) * step(0.0, cuv.y) * step(cuv.y, 1.0);
  float cd = (texture2D(uCoast, clamp(cuv, 0.0, 1.0)).r * 900.0 - 450.0) * inBox;  // + inland
  float shoreD = -cd;                                           // >0 at sea
  float shallow = 1.0 - smoothstep(0.0, 70.0, max(shoreD, 0.0));
  vec3 body = mix(uDeep, uShallow, shallow);
  float hFac = clamp(vWorld.y / 3.4 * 0.5 + 0.5, 0.0, 1.0);   // 0 trough .. 1 crest
  body *= 0.70 + 0.78 * hFac;
  float diff = max(dot(N, L), 0.0);
  body *= 0.74 + 0.56 * diff;
  // wave-face shading: the face turned toward the swell's direction of travel
  // catches the sky, the back face falls into shadow
  float face = clamp(N.z * 0.5 + 0.5, 0.0, 1.0);
  body *= 0.86 + 0.30 * face;

  vec3 R = reflect(-V, N);
  vec3 skyCol = skyAt(R, L);
  vec3 col = mix(body, skyCol, fres);

  // --- sun glitter: a broad path plus sharp sparkle ---
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);
  float broad = pow(ndh, 34.0) * 0.22;
  float spec  = pow(ndh, 150.0) * 1.5;
  float glint = pow(ndh, 900.0) * 5.0 * step(0.42, fbm(vWorld.xz*2.4 + uTime*0.7));
  col += vec3(1.0,0.94,0.78) * (broad + spec * 0.72) * (1.0 - 0.6*lod);
  col += vec3(1.0,0.99,0.94) * glint * (1.0 - lod);

  // --- subsurface: light bleeding through thin backs of waves ---
  float sss = pow(clamp(dot(V, -L)*0.5 + 0.5, 0.0, 1.0), 3.0);
  col += vec3(0.06,0.34,0.30) * sss * smoothstep(-0.5, 3.4, vWorld.y) * 0.85;

  // --- wind-driven whitecaps ---
  float cap   = smoothstep(0.05, 0.34, vSteep);
  float crest = smoothstep(-1.4, 0.8, vWorld.y);
  float streak= smoothstep(0.36, 0.66, fbm(vWorld.xz*0.16 + vec2(0.0, uTime*0.06)));
  float fine2 = fbm(vWorld.xz*2.4 - vec2(uTime*0.55, uTime*0.22));
  float fine3 = fbm(vWorld.xz*6.2 + vec2(uTime*0.35, uTime*0.12));
  float foam  = clamp(cap * crest * (0.06 + 1.05 * streak), 0.0, 1.0);
  foam *= smoothstep(0.22, 0.78, fine2);
  foam *= 0.48 + 0.80 * fine3;

  // --- BREAKING CRESTS -------------------------------------------------
  // vFold is the Gerstner Jacobian: it drops toward 0 exactly where the crest folds
  // over. That is where a real swell breaks, so that is where the whitewater goes.
  float folding = 1.0 - smoothstep(0.30, 0.97, vFold);
  float highUp  = smoothstep(-0.3, 2.0, vWorld.y);
  float break0  = folding * highUp;
  float churn   = 1.0 - cellular(vWorld.xz * 1.75 + vec2(uTime*0.30, -uTime*0.18));
  float curd    = 1.0 - cellular(vWorld.xz * 4.60 - vec2(uTime*0.48,  uTime*0.24));
  float white   = smoothstep(0.34, 0.80, churn) * break0
                + smoothstep(0.38, 0.84, curd) * break0 * 0.75;
  // foam spilling down the face behind a break
  float slip    = smoothstep(0.42, 0.90, fbm(vec2(vWorld.x*1.05, vWorld.z*0.30 - uTime*0.55)));
  float faceDn  = smoothstep(2.2, -0.8, vWorld.y);
  float spill   = break0 * faceDn * slip;
  // a thin bright lip on the very top of the fold
  float lip     = smoothstep(0.72, 1.0, folding) * smoothstep(1.1, 2.2, vWorld.y);
  foam = clamp(max(foam, max(max(white, spill), lip)), 0.0, 0.94);
  // churn the brightness inside the whitewater so it is not a flat slab
  foam *= 0.62 + 0.55 * curd;
  // large-scale variation so the whitewater does not read as tiled
  foam *= 0.70 + 0.55 * fbm(vWorld.xz * 0.045 + vec2(uTime * 0.020, uTime * 0.011));
  col = mix(col, uFoam, clamp(foam, 0.0, 0.82));

  // --- shore wash ---
  float wash = smoothstep(20.0, 0.0, shoreD) * (0.55 + 0.45*sin(vWorld.z*0.5 - uTime*2.4));
  col = mix(col, uFoam, clamp(wash,0.0,1.0)*0.88);
  float dry = smoothstep(0.0, -7.0, shoreD);
  col = mix(col, uFoam*0.82, dry);

  // --- wake ribbon ---
  for (int i = 0; i < 10; i++) {
    float age = uWakeT[i];
    if (age <= 0.0) continue;
    float r = length(vWorld.xz - uWake[i]);
    float w = smoothstep(1.5 + age*1.0, 0.0, r) * (1.0 - age/6.0);
    col = mix(col, uFoam, clamp(w*uWakeAmt, 0.0, 0.85));
  }

  // --- aerial perspective ---
  float fogF = 1.0 - exp(-pow(vDist/1400.0, 2.2));
  col = mix(col, vec3(0.70,0.79,0.86), clamp(fogF, 0.0, 0.92));

  gl_FragColor = vec4(col, 1.0);
}`;

export function makeOcean(scene) {
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  geo.rotateX(-Math.PI / 2);
  const { A, B } = packWaves();
  const wakePos = []; const wakeT = [];
  for (let i = 0; i < 10; i++) { wakePos.push(new THREE.Vector2(0, 0)); wakeT.push(0); }

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime:  { value: 0 },
      uAmp:   { value: 1.0 },
      uWaveA: { value: A.map(v => new THREE.Vector4(...v)) },
      uWaveB: { value: B.map(v => new THREE.Vector4(...v)) },
      uSun:   { value: SUN_DIR.clone() },
      uOrigin:{ value: new THREE.Vector2(0, 0) },
      uCamPos:{ value: new THREE.Vector3() },
      uDeep:  { value: new THREE.Color(0x11485e) },
      uShallow:{ value: new THREE.Color(0x36b4a6) },
      uFoam:  { value: new THREE.Color(0xf0f7f9) },
      uCoast: { value: makeCoastTexture() },
      uCoastBox: { value: new THREE.Vector4(...COAST_BOX) },
      uWakeAmt:{ value: 0.0 },
      uWake:  { value: wakePos },
      uWakeT: { value: wakeT },
    },
    vertexShader: VERT, fragmentShader: FRAG,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  const cell = SIZE / SEG;
  return {
    mesh, mat,
    update(t, camPos, camFwd, _shoreX, wake, amp = 1) {
      mat.uniforms.uTime.value = t;
      mat.uniforms.uAmp.value = amp;
      const ox = Math.round(camPos.x / cell) * cell;
      const oz = Math.round(camPos.z / cell) * cell;
      mat.uniforms.uOrigin.value.set(ox, oz);
      mesh.position.set(ox, 0, oz);
      mat.uniforms.uCamPos.value.copy(camPos);
      // shore shading comes from uCoast now, no per-frame scalar
      if (wake && wake.length) {
        for (let i = 0; i < 10; i++) {
          const w = wake[i];
          if (!w) { wakeT[i] = 0; continue; }
          wakePos[i].set(w.x, w.z); wakeT[i] = w.age;
        }
        mat.uniforms.uWakeAmt.value = 1.0;
      }
    },
  };
}
