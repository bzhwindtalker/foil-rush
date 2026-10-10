// sky.js — Bretagne littoral sky: atmospheric gradient dome, sun disc + glow,
// two-layer drifting cloud deck, and a gull flock. All procedural, no textures.
import * as THREE from './three.module.js';

export const SUN_DIR = new THREE.Vector3(0.42, 0.40, 0.82).normalize(); // low Atlantic sun ahead-right: lights the seaward cliff faces and lays a glitter path down the swell

const SKY_VERT = `
varying vec3 vDir;
void main(){
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
}`;

const SKY_FRAG = `
uniform vec3 uSun;
uniform vec3 uZenith, uHorizon, uGround;
uniform float uTime;
varying vec3 vDir;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
float vnoise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y);
}
float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5; } return s; }

void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  // zenith -> horizon gradient with a soft ground half
  float t = pow(clamp(h, 0.0, 1.0), 0.42);
  vec3 col = mix(uHorizon, uZenith, t);
  if (h < 0.0) col = mix(uHorizon, uGround, clamp(-h*3.0, 0.0, 1.0));

  // sun: tight disc + wide mie glow
  float sd = max(dot(d, uSun), 0.0);
  col += vec3(1.0,0.93,0.78) * pow(sd, 800.0) * 3.0;
  col += vec3(1.0,0.85,0.62) * pow(sd, 24.0) * 0.55;
  col += vec3(1.0,0.78,0.55) * pow(sd, 5.0)  * 0.18;

  // cloud deck: project the ray onto a plane at h=1, two scrolling octave layers
  if (h > 0.002) {
    vec2 uv = d.xz / max(h, 0.002);
    vec2 w = vec2(uTime*0.0032, uTime*0.0016);
    float c1 = fbm(uv*0.055 + w*2.0);
    float c2 = fbm(uv*0.12  - w*1.2 + 13.0);
    float c3 = fbm(uv*0.34  + w*3.0 + 41.0);
    float dens = smoothstep(0.30, 0.72, c1*0.66 + c2*0.32 + c3*0.16);
    // clouds thin out toward the zenith as the ray plane stretches
    dens *= smoothstep(-0.02, 0.05, h) * (0.62 + 0.38*smoothstep(0.0,0.45,h));
    float lit = 0.72 + 0.45*max(dot(uSun, vec3(d.x, 0.30, d.z)), 0.0);
    vec3 cloudCol = mix(vec3(0.62,0.65,0.70), vec3(1.0,0.985,0.96), lit);
    col = mix(col, cloudCol, clamp(dens,0.0,1.0)*1.0);
  }

  // slight dither to kill banding in the gradient
  col += (hash(gl_FragCoord.xy) - 0.5) * 0.008;
  gl_FragColor = vec4(col, 1.0);
}`;

export function makeSky(scene) {
  const geo = new THREE.SphereGeometry(6000, 40, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      uSun:     { value: SUN_DIR.clone() },
      uTime:    { value: 0 },
      uZenith:  { value: new THREE.Color(0x2f6fb0) },  // deep Breton sky
      uHorizon: { value: new THREE.Color(0xc9dcea) },  // pale sea haze
      uGround:  { value: new THREE.Color(0x5e7f93) },
    },
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);

  // ---- sun glow sprite (bloom stand-in) ----
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const cx = cv.getContext('2d');
  const grd = cx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0.0, 'rgba(255,246,225,1)');
  grd.addColorStop(0.25, 'rgba(255,226,170,0.55)');
  grd.addColorStop(0.6, 'rgba(255,200,130,0.16)');
  grd.addColorStop(1.0, 'rgba(255,190,120,0)');
  cx.fillStyle = grd; cx.fillRect(0, 0, 128, 128);
  const sun = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(cv), transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 0.85,
  }));
  sun.scale.set(430, 430, 1);
  sun.position.copy(SUN_DIR).multiplyScalar(4200);
  scene.add(sun);

  // ---- gull flock: cheap articulated birds ----
  const birds = [];
  const mat2 = new THREE.MeshBasicMaterial({ color: 0xf2f5f8, fog: false });
  for (let i = 0; i < 14; i++) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.5, 3, 6), mat2);
    body.rotation.z = Math.PI / 2;
    const wl = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.30), mat2);
    const wr = wl.clone();
    wl.position.z = -0.75; wr.position.z = 0.75;
    wl.rotation.y = Math.PI / 2; wr.rotation.y = Math.PI / 2;
    g.add(body, wl, wr);
    g.scale.setScalar(1.0 + Math.random() * 0.5);
    g.userData = {
      r: 40 + Math.random() * 220, a: Math.random() * Math.PI * 2,
      h: 12 + Math.random() * 34, sp: 0.10 + Math.random() * 0.12,
      fl: 4.0 + Math.random() * 3.0, ph: Math.random() * 6.28,
      wl, wr, cx: 0, cz: 0,
    };
    scene.add(g); birds.push(g);
  }

  return {
    mesh, mat, sun, birds,
    update(t, dt, camPos, camFwd) {
      mat.uniforms.uTime.value = t;
      sun.position.copy(SUN_DIR).multiplyScalar(4200).add(camPos);
      const yaw = Math.atan2(camFwd.x, camFwd.z);
      for (const b of birds) {
        const u = b.userData;
        u.a += u.sp * dt;
        // drift the whole flock with the camera so it never leaves the world
        const px = camPos.x + u.r * Math.cos(u.a);
        const pz = camPos.z + u.r * Math.sin(u.a);
        b.position.set(px, u.h + Math.sin(u.a * 2.3) * 2.2, pz);
        b.rotation.y = -u.a + Math.PI / 2;
        const f = Math.sin(t * u.fl + u.ph) * 0.75;
        u.wl.rotation.x = f; u.wr.rotation.x = -f;
      }
      // keep the dome centred on the camera
      mesh.position.copy(camPos);
      return yaw;
    },
  };
}
