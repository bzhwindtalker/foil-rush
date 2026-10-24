// app.js — FOIL RUSH: Downwind Foiling, Presqu'île de Crozon.
// Real course: Pors Péron -> Pors Théolen (Crozon Foil Festival downwind elite event).
// Physics is a first-order hydrofoil model on a shared Gerstner swell field:
//   * relative-velocity foil drag (the bump physically carries you)
//   * gravity component down the wave face (why downwind foiling works)
//   * bank-to-turn from the tilted lift vector, wind drag from astern
//   * ride-height spring on a lift/drag balance; breach + stall states
import * as THREE from './three.module.js';
import { sampleWaves, setScale } from './waves.js';
import { makeSky, SUN_DIR } from './sky.js';
import { makeOcean } from './ocean.js';
import { makeCoast, terrainH, coastQuery, coastDist, trackX, FINISH_Z, COURSE_LENGTH, TRACK, LANDMARKS } from './coast.js';
import { makeMinimap } from './minimap.js';
import { makeRider } from './rider.js';

const KNOT = 1.94384, G = 9.81;
const MASS = 88;                 // rider + rig
const RHO_AIR = 1.225, RHO_W = 1025;
const WING_A = 0.138;            // 1380 cm^2 front wing
const WING_CD = 0.038;           // high-aspect foil, total drag coefficient
const LAT_CD = 0.115;            // sideslip resistance
const RIDER_CDA = 0.60;          // rider + rig frontal drag area
const WIND = 11.0;               // m/s true wind astern (~21 kn)
const V_TAKEOFF = 3.7;           // m/s of flow over the foil to lift off (~7.2 kn)
const HULL_SPEED = 4.4;          // m/s (~8.6 kn) where the displacement hull starts to wall
const HULL_CD = 0.033;           // wall strength — practical ceiling ~12-13 kn in the water
const RIDE_MAX = 0.78;           // mast length = deck height at full flight
const PADDLE_F = 430;            // N, effective blade force
const CARDIO_MAX = 100;
const PUMP_F = 305;              // N per pump stroke on the foil
// The foil is an INVERTED PENDULUM: roll and pitch both diverge unless the
// rider keeps correcting. Divergence ramps with speed, so paddling out is tame
// and a fast bump is a handful. Pumping is what stabilises pitch.
// Marginal stability: the foil self-rights for small angles (so you can hold a
// turn) and DIVERGES past the balance envelope, like a real mast you have pushed
// too far. Cubic term = the runaway, linear term = the righting moment.
// Steering is a crisp bank COMMAND: the foil snaps to the commanded bank angle
// (critically damped, ~0.5 s) so the control feels direct. Past the envelope the
// foil ventilates — the righting moment collapses and you fall. That is the
// inverted-pendulum danger, but it starts at the edge, not everywhere.
const BANK_MAX = 0.60;                        // bank at full deflection (safe)
const ENVELOPE = 0.80;                        // past here the foil loses its lift
const ROLL_K = 30.0, ROLL_DAMP = 9.5;         // critically damped bank response
const ROLL_GAIN = 1.0, ROLL_RUNAWAY = 5.0;
const ROLL_INSTAB = 1.0, ROLL_RESTORE = 1.9, ROLL_CUBIC = 1.0;
const PITCH_INSTAB = 0.75, PITCH_DAMP = 1.25, PUMP_PITCH = 3.4;
const PITCH_RESTORE = 1.80, PITCH_CUBIC = 3.50;
const COURSE = { short: 9000, full: FINISH_Z };

export class Game {
  constructor(container) {
    this.container = container;
    window.__game = this;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(58, 1, 0.4, 7000);

    // ---- lighting: low Atlantic sun + sky bounce; the sky dome doubles as IBL ----
    const sunLight = new THREE.DirectionalLight(0xfff1d8, 2.35);
    sunLight.position.copy(SUN_DIR).multiplyScalar(400);
    this.scene.add(sunLight);
    this.scene.add(new THREE.HemisphereLight(0xbcd9f2, 0x4a4636, 0.85));
    this.scene.add(new THREE.AmbientLight(0x93b4cc, 0.30));

    this.sky = makeSky(this.scene);
    // environment map built from the sky so metal/carbon surfaces reflect the real sky
    try {
      const envScene = new THREE.Scene();
      envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 20), this.sky.mat));
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      this.scene.environment = pmrem.fromScene(envScene, 0, 0.1, 100).texture;
      this.scene.environmentIntensity = 0.55;
      pmrem.dispose();
    } catch (e) { console.warn('env map failed', e); }

    this.ocean = makeOcean(this.scene);
    this.coast = makeCoast(this.scene);
    this.minimap = makeMinimap(document.getElementById('minimap'));
    this.rider = makeRider(this.scene);
    this.buildSpray();
    this.buildAI();

    // ---- state ----
    this.t = 0; this.time = 0;
    this.running = false; this.finished = false;
    this.pos = new THREE.Vector3(trackX(6), 0, 6);
    this.vel = new THREE.Vector3(0, 0, 0);
    this.heading = 0; this.roll = 0; this.pitch = 0;
    this.height = 0; this.inWater = true;
    this.steer = 0; this.steerTarget = 0; this.touchSteer = 0; this.touchActive = false;
    this.cardio = CARDIO_MAX; this.gassed = false;
    this.pumpCd = 0; this.pumpPhase = 1; this.lastPumpAt = -1; this.pumpIntervals = [];
    this.rollVel = 0; this.pitchBal = 0; this.pitchVel = 0;
    this.invertCtrl = false;   // natural: bank right -> turn right
    this.camMode = 1;          // 0 CHASE (dead astern) · 1 DRONE (3/4 rear) · 2 FRONT
    this.camNames = ['CHASE', 'DRONE', 'FRONT'];
    // the pills must show the state a new run starts with, not the last run
    const cb = document.getElementById('cam'), ib = document.getElementById('invert');
    if (cb) cb.textContent = 'CAM: ' + this.camNames[this.camMode];
    if (ib) ib.classList.toggle('on', this.invertCtrl);
    this.imuZero = null; this.imuLP = null; this.imuSeen = 0; this.imu = false;
    this.bump = 0; this.pearls = 0;
    this.strokeCd = 0; this.strokePhase = 1; this.strokeIntervals = [];
    this.lastStrokeAt = -1; this.lastStrokeSide = -1;
    this.combo = 0; this.bestCombo = 0; this.catches = 0; this.nearMisses = 0;
    this.wipes = 0; this.score = 0; this.breaches = 0;
    this.msg = ''; this.msgT = 0; this.wakeIdx = 0;
    this.wake = []; for (let i = 0; i < 10; i++) this.wake.push({ x: 0, z: 0, age: 0 });
    this.wakeTimer = 0; this._fps = 0; this._fpsAcc = 0; this._fpsN = 0;
    this.course = COURSE.short; this.finishZ = COURSE.short;
    this.gamma0 = 0; this.imuCalib = false;
    this.audio = this.makeAudio();
    this.sprayT = 0;
    this.stats = { maxKnots: 0, foilTime: 0, topCombo: 0 };

    this.bindUI();
    this.resize();
    this.reset();
    this.loop();
  }

  // ---------------------------------------------------------------- spray
  buildSpray() {
    const N = 500;
    this.sprayN = N; this.sprayHead = 0;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 3), size = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3 + 1] = -999; size[i] = 0; }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(N), 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.NormalBlending,
      uniforms: { uPix: { value: 1 } },
      vertexShader: `
        attribute float aSize; attribute float aAlpha; uniform float uPix;
        varying float vA;
        void main(){
          vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position,1.0);
          gl_PointSize = aSize * uPix * 300.0 / max(-mv.z, 0.001);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying float vA;
        void main(){
          vec2 c = gl_PointCoord - 0.5; float r = length(c);
          if (r > 0.5) discard;
          float a = smoothstep(0.5, 0.12, r) * vA;
          gl_FragColor = vec4(vec3(0.94,0.98,1.0), a*0.85);
        }`,
    });
    this.spray = new THREE.Points(g, m);
    this.spray.frustumCulled = false;
    this.scene.add(this.spray);
    this.sprayData = [];
    for (let i = 0; i < N; i++) this.sprayData.push({ vx: 0, vy: 0, vz: 0, life: 0, max: 1, sz: 0.2 });
  }
  emitSpray(x, y, z, n, spread, up, size) {
    const pa = this.spray.geometry.attributes.position, sa = this.spray.geometry.attributes.aSize, aa = this.spray.geometry.attributes.aAlpha;
    for (let k = 0; k < n; k++) {
      const i = this.sprayHead; this.sprayHead = (this.sprayHead + 1) % this.sprayN;
      pa.array[i * 3] = x + (Math.random() - 0.5) * 0.4;
      pa.array[i * 3 + 1] = y + Math.random() * 0.2;
      pa.array[i * 3 + 2] = z + (Math.random() - 0.5) * 0.4;
      const d = this.sprayData[i];
      d.vx = (Math.random() - 0.5) * spread; d.vy = up * (0.4 + Math.random()); d.vz = (Math.random() - 0.5) * spread;
      d.max = 0.5 + Math.random() * 0.9; d.life = d.max; d.sz = size * (0.6 + Math.random() * 0.9);
      sa.array[i] = d.sz; aa.array[i] = 1;
    }
    pa.needsUpdate = sa.needsUpdate = aa.needsUpdate = true;
  }
  updateSpray(dt) {
    const pa = this.spray.geometry.attributes.position, aa = this.spray.geometry.attributes.aAlpha;
    for (let i = 0; i < this.sprayN; i++) {
      const d = this.sprayData[i];
      if (d.life <= 0) { if (aa.array[i] !== 0) { aa.array[i] = 0; } continue; }
      d.life -= dt; d.vy -= 9.0 * dt;
      pa.array[i * 3] += d.vx * dt; pa.array[i * 3 + 1] += d.vy * dt; pa.array[i * 3 + 2] += d.vz * dt;
      aa.array[i] = Math.max(0, d.life / d.max);
    }
    pa.needsUpdate = true; aa.needsUpdate = true;
  }

  // ---------------------------------------------------------------- AI fleet
  buildAI() {
    const names = ['T. Bouchard', 'K. Menzel', 'A. Guyomarc\'h'];
    const cols = [0x2fa84f, 0xf0f0f0, 0x2f6fd0];
    this.ai = [];
    for (let i = 0; i < 3; i++) {
      const r = makeRider(this.scene);
      r.rig.scale.setScalar(0.999);
      // recolour the board so the fleet is readable
      r.root.traverse(o => { if (o.material === undefined) return; });
      this.ai.push({
        r, name: names[i], col: cols[i],
        z: 60 + i * 55, x: trackX(60 + i * 55) + (i - 2) * 26,
        v: 4.2 + Math.random() * 1.5, side: (Math.random() - 0.5) * 90,
        ph: Math.random() * 6.28, wipe: 0,
      });
    }
  }

  // ---------------------------------------------------------------- audio
  makeAudio() {
    let ctx = null;
    const out = { ctx: null, master: null, ready: false, muted: false };
    out.init = () => {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ctx = out.ctx = new AC();
      out.master = ctx.createGain(); out.master.gain.value = 0.75; out.master.connect(ctx.destination);
      // sea wash: filtered noise bed
      const buf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) { const wn = Math.random() * 2 - 1; last = (last + 0.02 * wn) / 1.02; d[i] = last * 3.2; }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const wg = ctx.createGain(); wg.gain.value = 0.0;
      src.connect(lp); lp.connect(wg); wg.connect(out.master); src.start();
      out.wash = wg;
      // air/wind noise
      const buf2 = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d2 = buf2.getChannelData(0);
      for (let i = 0; i < d2.length; i++) d2[i] = (Math.random() * 2 - 1) * 0.6;
      const s2 = ctx.createBufferSource(); s2.buffer = buf2; s2.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 600; bp.Q.value = 0.6;
      const ag = ctx.createGain(); ag.gain.value = 0.0;
      s2.connect(bp); bp.connect(ag); ag.connect(out.master); s2.start();
      out.air = ag;
      // ---- FOIL SING -------------------------------------------------------
      // A fast foil sings: vortex shedding off the trailing edge drives a narrow
      // tone that climbs with speed. Three soft partials give the shimmer; a
      // low-Q bandpass keeps it a gentle whistle, and a breath of band-passed
      // noise adds the "air over the foil" texture so it reads hydrodynamic
      // instead of an electronic hum.
      const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = 520;
      const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = 1050;
      const o3 = ctx.createOscillator(); o3.type = 'sine'; o3.frequency.value = 1580;
      const o2g = ctx.createGain(); o2g.gain.value = 0.34;
      const o3g = ctx.createGain(); o3g.gain.value = 0.18;
      const bpf = ctx.createBiquadFilter(); bpf.type = 'bandpass'; bpf.frequency.value = 520; bpf.Q.value = 3.2;
      const fg = ctx.createGain(); fg.gain.value = 0.0;
      o1.connect(bpf); o2.connect(o2g); o2g.connect(bpf); o3.connect(o3g); o3g.connect(bpf);
      bpf.connect(fg); fg.connect(out.master);
      // broadband "air over the foil" layer, band-passed with the main tone
      const wbuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const wd = wbuf.getChannelData(0);
      for (let i = 0; i < wd.length; i++) wd[i] = (Math.random() * 2 - 1) * 0.5;
      const wsrc = ctx.createBufferSource(); wsrc.buffer = wbuf; wsrc.loop = true;
      const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 520; wbp.Q.value = 1.2;
      const wgain = ctx.createGain(); wgain.gain.value = 0.0;
      wsrc.connect(wbp); wbp.connect(wgain); wgain.connect(out.master); wsrc.start();
      o1.start(); o2.start(); o3.start();
      out.foilOsc = [o1, o2, o3]; out.foilBP = bpf; out.foilGain = fg;
      out.foilWh = { src: wsrc, bp: wbp, gain: wgain };
      out.foilTune = (kn, load) => {
        if (!out.ready) return;
        const t = Math.max(0, Math.min(1, (kn - 8.5) / 13));
        const jitter = (Math.random() - 0.5) * 14 * t;          // mild unsteady shedding
        const f = 470 + t * t * 1180 + (load || 0) * 110 + jitter;
        const n = ctx.currentTime;
        out.foilOsc[0].frequency.setTargetAtTime(f, n, 0.07);
        out.foilOsc[1].frequency.setTargetAtTime(f * 2.02, n, 0.07);
        out.foilOsc[2].frequency.setTargetAtTime(f * 3.05, n, 0.09);
        out.foilBP.frequency.setTargetAtTime(f, n, 0.07);
        out.foilWh.bp.frequency.setTargetAtTime(f * 0.8, n, 0.08);
        out.foilGain.gain.setTargetAtTime(0.06 * t * t * (0.6 + 0.4 * (load || 0)), n, 0.14);
        out.foilWh.gain.gain.setTargetAtTime(0.03 * t * t, n, 0.14);
      };
      out.ready = true;
    };
    // ---- MUTE / RESUME: stop or restore the whole bed ----------------------
    out.mute = (fast = 0.4) => {
      if (!out.ready) return;
      const n = ctx.currentTime;
      out.master.gain.cancelScheduledValues(n);
      out.master.gain.setTargetAtTime(0.0, n, fast / 3);
    };
    out.resume = (fast = 0.5) => {
      if (!out.ready) return;
      const n = ctx.currentTime;
      out.master.gain.cancelScheduledValues(n);
      out.master.gain.setTargetAtTime(0.75, n, fast / 3);
    };
  // ---- PADDLE STROKE: blade catch, pull, release -----------------------
  out.stroke = (vol = 0.3, power = 1) => {
    if (!out.ready) return;
    const n = ctx.currentTime;
    // blade catches the water: low thud
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(210 * (0.85 + 0.3 * power), n);
    o.frequency.exponentialRampToValueAtTime(64, n + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, n);
    g.gain.exponentialRampToValueAtTime(vol * 0.5 * power, n + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0008, n + 0.19);
    o.connect(g); g.connect(out.master); o.start(n); o.stop(n + 0.22);
    // and the water it drags: short filtered noise sweep
    const b = ctx.createBuffer(1, ctx.sampleRate * 0.26, ctx.sampleRate);
    const dd = b.getChannelData(0);
    for (let i = 0; i < dd.length; i++) dd[i] = (Math.random()*2-1) * Math.pow(1 - i/dd.length, 1.5);
    const src2 = ctx.createBufferSource(); src2.buffer = b;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass';
    bp2.frequency.setValueAtTime(1900, n); bp2.Q.value = 1.1;
    bp2.frequency.exponentialRampToValueAtTime(430, n + 0.24);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, n);
    g2.gain.exponentialRampToValueAtTime(vol * 0.85 * power, n + 0.02);
    g2.gain.exponentialRampToValueAtTime(0.0006, n + 0.24);
    src2.connect(bp2); bp2.connect(g2); g2.connect(out.master); src2.start(n);
  };
  // ---- PUMP: the short snap of unloading the foil ----------------------
  out.pump = (vol = 0.3, rhythm = 1) => {
    if (!out.ready) return;
    const n = ctx.currentTime;
    const b = ctx.createBuffer(1, ctx.sampleRate * 0.15, ctx.sampleRate);
    const dd = b.getChannelData(0);
    for (let i = 0; i < dd.length; i++) dd[i] = (Math.random()*2-1) * Math.pow(1 - i/dd.length, 2.4);
    const src2 = ctx.createBufferSource(); src2.buffer = b;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass'; bp2.Q.value = 1.6;
    bp2.frequency.setValueAtTime(420, n);
    bp2.frequency.exponentialRampToValueAtTime(1500 + 700*rhythm, n + 0.13);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, n);
    g2.gain.exponentialRampToValueAtTime(vol * 0.55 * (0.7 + 0.4*rhythm), n + 0.02);
    g2.gain.exponentialRampToValueAtTime(0.0005, n + 0.13);
    src2.connect(bp2); bp2.connect(g2); g2.connect(out.master); src2.start(n);
    // the foil loading up: a low knock
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(120, n); o.frequency.exponentialRampToValueAtTime(58, n + 0.10);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, n);
    g.gain.exponentialRampToValueAtTime(vol * 0.30, n + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0006, n + 0.11);
    o.connect(g); g.connect(out.master); o.start(n); o.stop(n + 0.13);
  };
  // ---- per-frame bed: wash + wind + foil sing --------------------------
  out.update = (kn, height, inWater, load) => {
    if (!out.ready) return;
    const n = ctx.currentTime;
    const sp = Math.min(1, kn / 26);
    out.wash.gain.setTargetAtTime(inWater ? 0.16 + 0.20 * sp : 0.045 + 0.075 * sp, n, 0.25);
    out.air.gain.setTargetAtTime(0.020 + 0.055 * sp, n, 0.3);
    out.foilTune(inWater ? Math.min(kn, 9) : kn, load);
  };
    out.tone = (f, dur, type = 'sine', vol = 0.12) => {
      if (!out.ready) return;
      const n = ctx.currentTime;
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, n);
      g.gain.exponentialRampToValueAtTime(vol, n + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, n + dur);
      o.connect(g); g.connect(out.master);
      o.start(n); o.stop(n + dur + 0.03);
    };
    out.splash = (vol = 0.25) => {
      if (!out.ready) return;
      const n = ctx.currentTime;
      const b = ctx.createBuffer(1, ctx.sampleRate * 0.22, ctx.sampleRate);
      const dd = b.getChannelData(0);
      for (let i = 0; i < dd.length; i++) dd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / dd.length, 1.6);
      const s = ctx.createBufferSource(); s.buffer = b;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 700;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, n);
      g.gain.exponentialRampToValueAtTime(vol, n + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0006, n + 0.20);
      s.connect(hp); hp.connect(g); g.connect(out.master); s.start(n);
    };
    out.crash = () => {
      if (!out.ready) return;
      const n = ctx.currentTime;
      const b = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate);
      const dd = b.getChannelData(0);
      for (let i = 0; i < dd.length; i++) dd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / dd.length, 1.2);
      const s = ctx.createBufferSource(); s.buffer = b;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, n);
      g.gain.exponentialRampToValueAtTime(0.45, n + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0008, n + 0.55);
      s.connect(lp); lp.connect(g); g.connect(out.master); s.start(n);
    };
    return out;
  }

  // ---------------------------------------------------------------- diag
  report(msg) {
    try {
      const s = String(msg).slice(0, 900);
      console.log('[fr]', s);
      if (navigator.sendBeacon) navigator.sendBeacon('/report', s);
      else fetch('/report', { method: 'POST', body: s, keepalive: true });
    } catch (e) { /* diagnostics must never break the game */ }
  }

  // ---------------------------------------------------------------- input
  bindUI() {
    // One missing id must not kill the wiring of every control after it:
    // report it and keep going.
    const on = (id, ev, fn) => {
      const el = document.getElementById(id);
      if (!el) { this.report('wiring: #' + id + ' missing'); return null; }
      el.addEventListener(ev, (e) => {
        try { fn(e); }
        catch (err) { this.report('handler ' + id + '/' + ev + ': ' + ((err && err.stack) || err)); }
      });
      return el;
    };
    // A phone fires pointerdown and, if nothing cancels it, click as well.
    // Bind both and keep only the first: a control must work on touch, on
    // mouse and on the keyboard, and must never toggle twice.
    const onTap = (id, fn) => {
      let last = -1e9;
      const once = (e) => {
        const n = performance.now();
        if (n - last < 450) { e.preventDefault && e.preventDefault(); return; }
        last = n; fn(e);
      };
      on(id, 'pointerdown', once); on(id, 'click', once);
    };
    const paddleBtn = document.getElementById('paddle');
    on('paddle', 'pointerdown', (e) => { e.preventDefault(); this.paddleStroke(); });
    on('startbtn', 'click', () => this.startRace());
    on('endbtn', 'click', () => this.reset(true));
    on('pump', 'pointerdown', (e) => { e.preventDefault(); this.pumpStroke(); });
    onTap('invert', () => this.toggleInvert());
    onTap('cam', () => this.cycleCam());
    onTap('level', () => this.calibrateIMU(true));
    document.querySelectorAll('[data-course]').forEach(el => el.addEventListener('click', () => {
      document.querySelectorAll('[data-course]').forEach(o => o.classList.remove('on'));
      el.classList.add('on');
      this.course = COURSE[el.dataset.course]; this.finishZ = this.course;
    }));
    // ---- device tilt. Handles all four screen orientations, low-passes the
    // sensor, and supports re-levelling (the phone is your balance reference). ----
    const onOrient = (e) => {
      if (e.gamma === null && e.beta === null) return;
      const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
      const g = e.gamma || 0, b = e.beta || 0;
      let tilt;
      switch (((ang % 360) + 360) % 360) {
        case 90:  tilt = -b; break;   // landscape, home button right
        case 180: tilt = -g; break;   // upside down
        case 270: tilt =  b; break;   // landscape, home button left
        default:  tilt =  g; break;   // portrait
      }
      if (!Number.isFinite(tilt)) return;
      this.imuSeen = performance.now();
      this.imu = true;
      if (this.imuZero === null) this.imuZero = tilt;
      // gamma/beta are DEGREES, the dead zone and the lock angle are RADIANS.
      // Mixing them made 0.68 deg a full-lock turn: every tap of tilt was a
      // bang-bang input. Convert once, here.
      const raw = (tilt - this.imuZero) * Math.PI / 180;
      this.imuLP = (this.imuLP === null) ? raw : this.imuLP + (raw - this.imuLP) * 0.30;
      const dead = 0.08, maxTilt = 0.68;             // 4.6 deg dead, 39 deg lock
      let v = 0;
      if (this.imuLP > dead) v = (this.imuLP - dead) / (maxTilt - dead);
      else if (this.imuLP < -dead) v = (this.imuLP + dead) / (maxTilt - dead);
      this.steerTarget = THREE.MathUtils.clamp(v, -1, 1);
      this.imuActive = true;
    };
    this._onOrient = onOrient;
    window.addEventListener('deviceorientation', onOrient);
    window.addEventListener('deviceorientationabsolute', onOrient);
    const cv = this.container;
    cv.addEventListener('touchstart', (e) => {
      if (e.target === paddleBtn) return;
      const t = e.changedTouches[0];
      if (!this.touchActive) { this.touchActive = true; this.touchStartX = t.clientX; }
      else this.paddleStroke();
    }, { passive: true });
    cv.addEventListener('touchmove', (e) => {
      if (!this.touchActive) return;
      const t = e.changedTouches[0];
      this.touchSteer = THREE.MathUtils.clamp((t.clientX - this.touchStartX) / 95, -1, 1);
    }, { passive: true });
    cv.addEventListener('touchend', () => { this.touchActive = false; this.touchSteer = 0; });
    let dragX = null;
    cv.addEventListener('mousedown', (e) => { dragX = e.clientX; });
    window.addEventListener('mousemove', (e) => { if (dragX == null) return; this.touchSteer = THREE.MathUtils.clamp((e.clientX - dragX) / 95, -1, 1); });
    window.addEventListener('mouseup', () => { dragX = null; this.touchSteer = 0; });
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      if (e.key === 'ArrowLeft' || e.key === 'a') this.keyL = true;
      if (e.key === 'ArrowRight' || e.key === 'd') this.keyR = true;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.paddleStroke(); }
      if (e.key === 'p' || e.key === 'P' || e.key === 'Shift') { e.preventDefault(); this.pumpStroke(); }
      if (e.key === 'i' || e.key === 'I') this.toggleInvert();
      if (e.key === 'c' || e.key === 'C') this.calibrateIMU(true);
      if (e.key === 'v' || e.key === 'V') this.cycleCam();
      if (e.key === 'Escape') this.paused = !this.paused;
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'a') this.keyL = false;
      if (e.key === 'ArrowRight' || e.key === 'd') this.keyR = false;
    });
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setSize(w, h);
    this.cam.aspect = w / h; this.cam.updateProjectionMatrix();
    this.spray.material.uniforms.uPix.value = this.renderer.getPixelRatio() * (h / 720);
  }

  // ---------------------------------------------------------------- flow
  startRace() {
    document.getElementById('start').style.display = 'none';
    this.audio.init();
    if (this.audio.ctx && this.audio.ctx.state === 'suspended') this.audio.ctx.resume();
    this.audio.resume(0.4);
    this.running = true; this.finished = false; this.raceStart = performance.now();
    this.snapCamera();
    this.audio.tone(880, 0.25, 'triangle', 0.15);
    setTimeout(() => this.audio.tone(1320, 0.3, 'triangle', 0.13), 260);
    this.flash('GO! PADDLE UP ONTO THE FOIL');
  }
  reset(fromEnd) {
    if (fromEnd) document.getElementById('end').style.display = 'none';
    this.pos.set(trackX(6), 0, 6);
    this.vel.set(0, 0, 2.2);
    this.heading = 0; this.roll = 0; this.pitch = 0;
    this.height = 0; this.inWater = true;
    this.time = 0; this.score = 0; this.combo = 0; this.bestCombo = 0;
    this.catches = 0; this.nearMisses = 0; this.wipes = 0; this.breaches = 0;
    this.cardio = CARDIO_MAX; this.gassed = false;
    this.pumpCd = 0; this.pumpPhase = 1; this.lastPumpAt = -1; this.pumpIntervals = [];
    this.rollVel = 0; this.pitchBal = 0; this.pitchVel = 0;
    this.invertCtrl = false;   // natural: bank right -> turn right
    this.camMode = 1;          // 0 CHASE (dead astern) · 1 DRONE (3/4 rear) · 2 FRONT
    this.camNames = ['CHASE', 'DRONE', 'FRONT'];
    // the pills must show the state a new run starts with, not the last run
    const cb = document.getElementById('cam'), ib = document.getElementById('invert');
    if (cb) cb.textContent = 'CAM: ' + this.camNames[this.camMode];
    if (ib) ib.classList.toggle('on', this.invertCtrl);
    this.imuZero = null; this.imuLP = null; this.imuSeen = 0; this.imu = false;
    this.bump = 0; this.pearls = 0;
    this.cardio = CARDIO_MAX; this.gassed = false;
    this.strokeCd = 0; this.strokePhase = 1; this.strokeIntervals = [];
    this.pumpCd = 0; this.pumpPhase = 1; this.pumpIntervals = []; this.lastPumpAt = -1;
    this.rollVel = 0; this.pitchBal = 0; this.pitchVel = 0; this.bump = 0; this.pearls = 0;
    this.touchdowns = 0;
    this.stats = { maxKnots: 0, foilTime: 0, topCombo: 0 };
    this.finished = false;
    for (const a of this.ai) { a.z = -140 - Math.random() * 200; a.wipe = 0; }
    this.snapCamera();
    if (!fromEnd) this.running = false; else { this.running = true; this.snapCamera(); }
    // keep the bed silent between runs (no-op until the context is initialised)
    this.audio.mute(0.3);
  }
  flash(text, dur = 1.5) { this.msg = text; this.msgT = dur; }

  calibrateIMU(announce) {
    this.imuZero = this.imuLP !== null ? this.imuLP + (this.imuZero || 0) : null;
    // re-zero against the current raw sample
    this.imuZero = null; this.imuLP = null;
    if (announce) this.flash('TILT RE-LEVELLED — HOLD FLAT', 1.1);
  }

  // Where the camera wants to be and what it wants to look at, per mode.
  // DRONE sits 35 deg off the stern and high, which opens up the swell ahead.
  camTarget(speed) {
    const fwd = this.forward();
    const y0 = this.waveSurf().y + this.height;
    if (this.camMode === 2) {
      // FRONT: a drone leading the rider, looking back down the track
      const a = this.heading + 0.30;
      return {
        pos: new THREE.Vector3(this.pos.x + Math.sin(a) * 12.5, y0 + 5.2, this.pos.z + Math.cos(a) * 12.5),
        look: new THREE.Vector3(this.pos.x - fwd.x * 2, y0 - 0.6, this.pos.z - fwd.z * 2),
      };
    }
    if (this.camMode === 1) {
      // DRONE: 3/4 rear, elevated — you can read the swell faces and what is next
      const off = 0.55;                                  // ~31 deg
      const a = this.heading + Math.PI + off;
      const d = 7.6 + Math.min(2.2, speed * 0.16);
      const h = 3.9 + Math.min(1.8, speed * 0.10);
      return {
        pos: new THREE.Vector3(this.pos.x + Math.sin(a) * d, y0 + h, this.pos.z + Math.cos(a) * d),
        look: new THREE.Vector3(this.pos.x + fwd.x * 6.5, y0 - 0.35, this.pos.z + fwd.z * 6.5),
      };
    }
    const d = 6.0 + Math.min(2.8, speed * 0.20);
    const h = 2.9 + Math.min(1.8, speed * 0.12);
    return {
      pos: new THREE.Vector3(this.pos.x - fwd.x * d, y0 + h, this.pos.z - fwd.z * d),
      look: new THREE.Vector3(this.pos.x + fwd.x * 13, y0 - 0.5, this.pos.z + fwd.z * 13),
    };
  }

  // Live profile of the swell stacked up behind the rider, right edge = you.
  // Bumps scroll in from the left, so you can see what is about to pick you up.
  drawSwell() {
    const c = this._bgc || (this._bgc = document.getElementById('bumpgraph'));
    if (!c) return;
    const g = this._bgx || (this._bgx = c.getContext('2d'));
    const W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    const span = 190, n = 95;
    const amp = setScale(this.t);
    const e = new Array(n + 1);
    let mx = 0.35;
    for (let i = 0; i <= n; i++) {
      const d = (i / n) * span;
      const v = sampleWaves(this.pos.x, this.pos.z - d, this.t, amp).y;
      e[i] = v; if (Math.abs(v) > mx) mx = Math.abs(v);
    }
    const mid = H * 0.60, yPerM = (H * 0.42) / mx;
    const X = (i) => W - (i / n) * W;
    const Y = (v) => mid - v * yPerM;

    // water body
    g.beginPath(); g.moveTo(X(0), mid);
    for (let i = 0; i <= n; i++) g.lineTo(X(i), Y(e[i]));
    g.lineTo(X(n), mid); g.closePath();
    g.fillStyle = 'rgba(60,150,190,0.30)'; g.fill();
    // surface line
    g.beginPath();
    for (let i = 0; i <= n; i++) { const x = X(i), y = Y(e[i]); i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.lineWidth = 2; g.strokeStyle = '#bfe9ff'; g.stroke();
    // crests about to arrive
    for (let i = 1; i < n; i++) {
      if (e[i] > e[i - 1] && e[i] >= e[i + 1] && e[i] > mx * 0.35) {
        g.beginPath(); g.arc(X(i), Y(e[i]), 3.2, 0, 6.283);
        g.fillStyle = '#7ef0b0'; g.fill();
      }
    }
    // the rider, at the right edge
    g.beginPath(); g.moveTo(W - 1, mid - H * 0.40); g.lineTo(W - 1, mid + H * 0.30);
    g.lineWidth = 2; g.strokeStyle = 'rgba(255,210,63,0.95)'; g.stroke();
    const dd = document.getElementById('bumpdist');
    if (dd) {
      const cw = this.crestWindow();
      dd.textContent = cw.good ? 'CREST NOW — PADDLE'
        : (cw.lead < 2.2 ? 'CREST IN ' + cw.lead.toFixed(1) + ' S' : 'WAIT FOR THE SWELL');
      dd.style.color = cw.good ? '#7ef0b0' : 'rgba(255,255,255,0.6)';
    }
  }

  cycleCam() {
    this.camMode = (this.camMode + 1) % 3;
    const b = document.getElementById('cam');
    if (b) b.textContent = 'CAM: ' + this.camNames[this.camMode];
    this.flash('CAMERA — ' + this.camNames[this.camMode] +
      (this.camMirror() < 0 ? ' · STEERING MIRRORED' : ''), 1.1);
    this.snapCamera();
  }

  // put the camera where the rig wants it, without the lerp-in from the origin
  snapCamera() {
    const t = this.camTarget(this.vel.length());
    this.cam.position.copy(t.pos);
    this.cam.lookAt(t.look);
    this.cam.updateProjectionMatrix();
  }

  // INVERT is the player's own preference. The FRONT camera looks back down the
  // track, so its screen is mirrored: a bank to the right must still move the
  // rider right ON SCREEN. The camera sets the base sign, INVERT flips it.
  camMirror() { return this.camMode === 2 ? -1 : 1; }
  controlSign() { return this.camMirror() * (this.invertCtrl ? -1 : 1); }

  toggleInvert() {
    this.invertCtrl = !this.invertCtrl;
    const b = document.getElementById('invert');
    if (b) b.classList.toggle('on', this.invertCtrl);
    this.flash(this.invertCtrl ? 'CONTROLS INVERTED' : 'CONTROLS DIRECT', 1.2);
    return this.invertCtrl;
  }

  forward() { return new THREE.Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)); }
  // Right-hand basis: forward is +Z, up is +Y, so RIGHT = forward x up = (-cos, 0, sin).
  // Getting this backwards mirrored every steer input.
  rightV() { return new THREE.Vector3(-Math.cos(this.heading), 0, Math.sin(this.heading)); }

  // ---------------------------------------------------------------- paddle
  paddleStroke() {
    if (!this.running || this.finished) return;
    if (this.strokeCd > 0) return;
    this.strokeCd = 0.26;
    this.strokePhase = 0;
    // --- stroke rhythm: a smooth ~0.6-0.9 s cadence pumps far better than mashing ---
    const now = this.t;
    let rhythm = 1.0;
    if (this.lastStrokeAt >= 0) {
      const dt = now - this.lastStrokeAt;
      this.strokeIntervals.push(dt); if (this.strokeIntervals.length > 6) this.strokeIntervals.shift();
      const target = 0.72;
      rhythm = 1 + 0.85 * Math.exp(-Math.pow((dt - target) / 0.42, 2));
    }
    this.lastStrokeAt = now;
    this.lastStrokeSide *= -1;

    const fwd = this.forward();
    const stam = 0.35 + 0.65 * (this.cardio / CARDIO_MAX);
    const vBefore = this.vel.length();          // gate on the speed you ARRIVED with
    this.cardio = Math.max(0, this.cardio - (this.inWater ? 4.5 : 2.5));
    if (this.cardio < 15) this.flash('GASSED — GLIDE A BUMP TO RECOVER', 0.7);
    // A stroke in open water buys almost nothing. The take-off comes from
    // planting the blade into a swell just before it crests under you.
    const cw = this.crestWindow();
    let mult = 1.0, timed = false;
    if (this.inWater) {
      if (cw.good) { mult = 2.0; timed = true; } else mult = 0.55;
    } else mult = 0.62;
    const F = PADDLE_F * mult * rhythm * stam;
    this.vel.addScaledVector(fwd, (F / MASS) * 0.30);
    // every stroke makes a noise: blade catch + the water it drags
    this.audio.stroke(this.inWater ? 0.34 : 0.18, Math.min(1.3, rhythm * (this.inWater ? 1 : 0.7)));
    if (!this.inWater) this.height = Math.min(RIDE_MAX, this.height + 0.05 * rhythm);
    if (timed) {
      this.timed = (this.timed || 0) + 1;
      this.score += 25;
      // THE take-off: a well-timed plant, fast enough, with something left in the
      // tank. Cardio is the anti-spam gate — mash outside the window and you arrive
      // at the crest gassed and the foil will not come up.
      if (this.inWater && vBefore > V_TAKEOFF * 0.95) {
        this.inWater = false; this.height = RIDE_MAX * 0.55;
        this.flash('TIMED IT — UP ON THE FOIL!', 1.1);
        this.audio.tone(1180, 0.18, 'triangle', 0.14);
        this.emitSpray(this.pos.x, this.waveSurf().y + 0.2, this.pos.z, 30, 3.2, 2.6, 0.5);
      } else {
        this.height = Math.min(RIDE_MAX, this.height + 0.10 * rhythm * stam);
        this.flash(vBefore <= V_TAKEOFF * 0.95
          ? 'ON THE FACE — BUILD THE SPEED' : 'TIMED IT', 0.8);
      }
      this.audio.stroke(0.46, 1.35);            // a timed plant lands harder
    } else if (this.inWater && this.t % 4.5 < 0.8) {
      this.flash('TIME THE STROKE JUST BEFORE THE CREST', 1.0);
    }
    const sw = this.waveSurf();
    this.emitSpray(this.pos.x + fwd.x * 1.4, sw.y + 0.25, this.pos.z + fwd.z * 1.4,
      this.inWater ? 8 : 3, 2.2, 1.6, this.inWater ? 0.34 : 0.2);
  }
  waveSurf() { return sampleWaves(this.pos.x, this.pos.z, this.t, setScale(this.t)); }

  // When does the crest reach the rider? Sample the LOCAL surface ahead along
  // the rider's track and find the next moment it stops rising. Wave 0 alone
  // is not the answer: the eight components interfere, so the crest the player
  // sees is often a quarter period away from the analytic sin(phase)=1 point.
  // The window therefore follows the surface, and it closes at the crest, so a
  // stroke lands BEFORE the crest and never after it.
  crestWindow() {
    if (this._cwAt === this.t) return this._cw;
    const v = Math.hypot(this.vel.x, this.vel.z);
    const fw = this.forward();
    const dt = 0.05, N = 110;   // 5.5 s: one full swell period plus margin
    const y = new Array(N + 1);
    for (let k = 0; k <= N; k++) {
      y[k] = sampleWaves(this.pos.x + fw.x * v * dt * k, this.pos.z + fw.z * v * dt * k,
                         this.t + dt * k, setScale(this.t + dt * k)).y;
    }
    // smooth 0.35 s: the 3.9 m chop peaks every 0.25 s, the swell is what counts
    const sm = new Array(N + 1);
    let mx = -1e9;
    for (let i = 0; i <= N; i++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, i - 3); j <= Math.min(N, i + 3); j++) { s += y[j]; c++; }
      sm[i] = s / c;
      if (sm[i] > mx) mx = sm[i];
    }
    let lead = Infinity, found = false;
    for (let i = 1; i < N; i++) {
      if (sm[i] > sm[i - 1] && sm[i] >= sm[i + 1] && sm[i] > 0.55 * mx) {   // dominant crest
        const curv = (sm[i - 1] - 2 * sm[i] + sm[i + 1]) || -1e-6;
        const off = Math.max(-0.5, Math.min(0.5, (sm[i - 1] - sm[i + 1]) / (2 * curv)));
        lead = Math.max(0, (i + off) * dt);
        found = true;
        break;
      }
    }
    const cw = {
      lead,                                    // seconds until the crest arrives
      rising: y[1] > y[0],
      good: found && lead > 0.04 && lead < 0.62,     // plant in the last 0.6 s
      steep: found && lead > 0.04 && lead < 0.30,    // the money moment
    };
    this._cwAt = this.t; this._cw = cw;
    return cw;
  }

  // Pumping is the real downwind-foil motor: it drives the board down, the foil
  // loads up, and the unload throws you forward. It also stabilises pitch — an
  // un-pumped foil diverges and breaches.
  pumpStroke() {
    if (!this.running || this.finished) return;
    if (this.pumpCd > 0) return;
    this.pumpCd = 0.19;
    this.pumpPhase = 0;
    const now = this.t;
    let rhythm = 1.0;
    if (this.lastPumpAt >= 0) {
      const d = now - this.lastPumpAt;
      this.pumpIntervals.push(d); if (this.pumpIntervals.length > 6) this.pumpIntervals.shift();
      rhythm = 1 + 0.95 * Math.exp(-Math.pow((d - 0.55) / 0.34, 2));
    }
    this.lastPumpAt = now;
    const stam = 0.35 + 0.65 * (this.cardio / CARDIO_MAX);
    if (this.cardio < 15) this.flash('GASSED — GLIDE A BUMP TO RECOVER', 0.7);
    this.cardio = Math.max(0, this.cardio - 3.0);

    if (this.inWater) {
      // pumping on the surface shoves you along but will NOT put you on the foil
      if (this.t - (this._lastPumpHint || -9) > 6) {
        this._lastPumpHint = this.t;
        this.flash('PUMP LIFTS THE FOIL — PADDLE UP TO IT FIRST', 1.2);
      }
      this.vel.addScaledVector(this.forward(), (PUMP_F * 0.5 / MASS) * 0.28 * rhythm * stam);
      this.emitSpray(this.pos.x, this.waveSurf().y + 0.15, this.pos.z, 5, 1.8, 1.4, 0.26);
      this.audio.pump(0.22, rhythm);
      return;
    }
    // on the foil: discrete PD correction on the pitch balance + thrust + lift
    this.pitchVel -= (this.pitchBal * 3.6 + this.pitchVel * 1.7) * 0.30 * rhythm * stam;
    this.vel.addScaledVector(this.forward(), (PUMP_F / MASS) * 0.34 * rhythm * stam);
    this.height = Math.min(RIDE_MAX, this.height + 0.022 * rhythm * stam);
    if (rhythm > 1.5) this.score += 2;
    const w = this.waveSurf();
    this.emitSpray(this.pos.x - Math.sin(this.heading) * 0.8, w.y + 0.05,
                   this.pos.z - Math.cos(this.heading) * 0.8, 4, 2.0, 1.5, 0.24);
    this.audio.pump(0.30, rhythm);
  }

  // ---------------------------------------------------------------- physics
  step(dt) {
    if (!this.running || this.finished || this.paused) { this.updateWake(dt, false); return; }
    this.t += dt; this.time += dt;
    const amp = setScale(this.t);
    const w = sampleWaves(this.pos.x, this.pos.z, this.t, amp);

    // ---- steering. The foil is an INVERTED PENDULUM on roll: input is a torque,
    // and the roll diverges on its own. You ride it, you do not set it.
    this.steerTarget = this.keyL ? -1 : this.keyR ? 1 : this.steerTarget;
    this.steer += (this.steerTarget - this.steer) * (1 - Math.exp(-15.0 * dt));
    let steer = THREE.MathUtils.clamp(this.steer + this.touchSteer, -1, 1);
    steer *= this.controlSign();          // camera mirror + INVERT
    const vNow = this.vel.length();
    const sf = Math.min(1, vNow / 6.0);                 // instability ramps with speed
    const rAuth = ROLL_GAIN * (0.30 + 0.70 * Math.min(1, vNow / 3.2));
    const bankCmd = steer * BANK_MAX * rAuth;          // commanded bank, radians
    const err = bankCmd - this.roll;
    let spring = ROLL_K * err;                         // snap to the command
    const ar = Math.abs(this.roll);
    if (ar > ENVELOPE) {
      // ventilated: the righting moment collapses over the next ~9 degrees
      spring *= Math.max(0, 1 - (ar - ENVELOPE) / 0.16);
    }
    const over = Math.max(0, ar - ENVELOPE);
    this.rollVel += (spring + ROLL_RUNAWAY * over * over * Math.sign(this.roll || 1)) * dt;
    this.rollVel -= this.rollVel * ROLL_DAMP * dt;
    this.roll += this.rollVel * dt;
    if (this.roll > 1.10) { this.roll = 1.10; this.rollVel = Math.min(0, this.rollVel); }
    if (this.roll < -1.10) { this.roll = -1.10; this.rollVel = Math.max(0, this.rollVel); }

    // ---- pitch, also an inverted pendulum, stabilised by pumping ----
    const pInstab = PITCH_INSTAB * sf * (this.inWater ? 0.25 : 1.0);
    const pCub = pInstab * Math.abs(this.pitchBal) ** 3 * PITCH_CUBIC * Math.sign(this.pitchBal || 1);
    this.pitchVel += (pCub - PITCH_RESTORE * this.pitchBal - (this.waveSurf().slopeZ * 0.75) * sf) * dt;
    this.pitchVel -= this.pitchVel * PITCH_DAMP * dt;
    this.pitchBal += this.pitchVel * dt;
    this.pitchBal = THREE.MathUtils.clamp(this.pitchBal, -0.95, 0.95);
    if (!this.inWater && Math.abs(this.pitchBal) > 0.88) {
      if (this.pitchBal > 0) {
        if (this.t - (this._lastBreach || -9) > 2.5) {
          this._lastBreach = this.t; this.breaches++;
          this.height = Math.max(0, this.height - 0.30);
          this.vel.multiplyScalar(0.90);
          this.flash('BREACHED — PUMP TO HOLD THE PITCH DOWN', 1.2);
          this.emitSpray(this.pos.x, this.waveSurf().y + 0.4, this.pos.z, 22, 3.0, 3.0, 0.5);
          this.audio.splash(0.4);
        }
      } else {
        if (this.t - (this._lastPearl || -9) > 2.5) {
          this._lastPearl = this.t; this.pearls++;
          this.vel.multiplyScalar(0.88);
          this.flash('PEARLED — PUMP TO LIFT THE NOSE', 1.2);
          this.emitSpray(this.pos.x, this.waveSurf().y + 0.2, this.pos.z, 26, 3.2, 2.0, 0.5);
          this.audio.crash();
        }
      }
      this.pitchBal *= 0.55; this.pitchVel *= 0.25;
    }

    // ---- relative water velocity (this is what the foil actually feels) ----
    let rvx = this.vel.x - w.vx, rvz = this.vel.z - w.vz;
    const fwd = this.forward(), rgt = this.rightV();
    const u = rvx * fwd.x + rvz * fwd.z;             // along the board
    const wl = rvx * rgt.x + rvz * rgt.z;            // sideways
    const q = 0.5 * RHO_W * WING_A;

    let fx = 0, fz = 0;
    // foil drag: tiny along the flow, larger resisting sideslip (rail grip)
    // planing model: a SUP is very draggy at rest and slippery once moving
    const planing = 5.0 - 4.3 * Math.min(1, Math.abs(u) / 6.0);
    let dLong = q * WING_CD * u * Math.abs(u) * (this.inWater ? planing : 1.0);
    if (this.inWater) {
      // displacement-hull wall. A 7' downwind SUP will not plane: past ~8 kn the
      // drag climbs steeply, so staying on the water has a hard ceiling and the
      // ONLY way to go faster is to be up on the foil.
      const over = Math.max(0, Math.abs(u) - HULL_SPEED);
      dLong += q * HULL_CD * u * Math.abs(u) * over * over;
    }
    const dLat = q * LAT_CD * wl * Math.abs(wl) * (this.inWater ? planing * 0.45 : 1.0);
    fx -= dLong * fwd.x + dLat * rgt.x;
    fz -= dLong * fwd.z + dLat * rgt.z;
    // gravity down the wave face — the engine of downwind foiling
    const faceK = this.inWater ? 0.70 : 1.02;
    fx += -MASS * G * w.slopeX * faceK;
    fz += -MASS * G * w.slopeZ * faceK;
    // explicit bump drive: dropping down the face of a swell shoves you forward.
    // This is the whole point of downwind foiling — link them and you beat the wind.
    let bumpNow = 0;
    if (w.slopeZ < -0.06) {
      bumpNow = Math.min(1, -w.slopeZ / 0.34);
      const k = this.inWater ? 0.05 : 0.25;
      fz += MASS * G * k * bumpNow;
      if (!this.inWater) {
        this.bump = Math.min(1, this.bump + bumpNow * dt * 3.0);
        this._bumpT = (this._bumpT || 0) + dt;
      }
    }
    this.bump = Math.max(0, this.bump - dt * 0.85);
    // banked lift turns you: a = g*tan(roll) toward the low rail
    const turn = G * Math.tan(this.roll) * (this.inWater ? 0.10 : 1.0);
    fx += rgt.x * turn * MASS * 0.5;
    fz += rgt.z * turn * MASS * 0.5;
    // wind from astern (drag only — you beat the wind by surfing bumps)
    const gust = 1 + 0.20 * Math.sin(this.t * 0.21) + 0.12 * Math.sin(this.t * 0.63 + 1.7);
    const wind = WIND * gust;
    const wrx = -this.vel.x, wrz = wind - this.vel.z;
    const wmag = Math.hypot(wrx, wrz);
    if (wmag > 0.001) {
      const Fa = 0.5 * RHO_AIR * RIDER_CDA * wmag * wmag;
      fx += Fa * (wrx / wmag); fz += Fa * (wrz / wmag);
    }

    this.vel.x += fx / MASS * dt;
    this.vel.z += fz / MASS * dt;

    // ---- yaw: heading follows the flow + banked turn rate ----
    // heading DECREASES when you turn right: forward = (sin h, cos h), so growing h
    // swings the nose toward +X, which is the rider's LEFT.
    const turnRate = (turn / Math.max(vNow, 2.0)) * 1.55;
    this.heading -= turnRate * dt * Math.min(1, vNow / 3);
    // sideslip bleeds heading back toward the velocity vector (foil grip)
    if (vNow > 1) {
      const velH = Math.atan2(this.vel.x, this.vel.z);
      let dh = ((velH - this.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      this.heading += dh * (1 - Math.exp(-(this.inWater ? 1.0 : 3.2) * dt));
    }

    // ---- ride height: lift/drag balance ----
    const relSpeed = Math.hypot(this.vel.x - w.vx, this.vel.z - w.vz);
    const trim = 1.12 + 0.28 * Math.min(1, Math.abs(this.pitch) * 3);
    if (this.inWater) {
      this.height = Math.max(0, this.height - 0.35 * dt);
      // A face gives a small assist, but it will NOT put you on the foil:
      // the take-off is the timed paddle plant, and nothing else.
      const cwf = this.crestWindow();
      if (cwf.good) this.height = Math.min(RIDE_MAX, this.height + 0.075 * dt);
      if (relSpeed > V_TAKEOFF * 1.35) this.height = Math.min(RIDE_MAX, this.height + 0.060 * dt);
    } else {
      const lift = (relSpeed * relSpeed) / (V_TAKEOFF * V_TAKEOFF) * trim;
      this.height += (Math.min(lift, 1.55) - 1.0) * 1.25 * dt;
      // bending the mast / ventilating when over-trimmed at speed
      if (this.height > RIDE_MAX * 0.985 && Math.abs(this.roll) > 0.45 && vNow > 9) {
        this.height -= 0.55 * dt * 4;
        if (this.t - (this._lastBreach || -9) > 2.5) {
          this._lastBreach = this.t; this.breaches++;
          this.flash('VENTILATED — EASE THE ROLL', 1.0);
          this.emitSpray(this.pos.x, w.y + 0.3, this.pos.z, 26, 3.0, 3.2, 0.5);
          this.audio.splash(0.4);
        }
      }
      this.height = Math.min(this.height, RIDE_MAX);
      if (this.height <= 0.002 && relSpeed < V_TAKEOFF * 0.80) {
        this.inWater = true; this.height = 0;
        if (this.combo > 1) this.flash('TOUCHED DOWN — COMBO BROKEN', 1.2);
        else this.flash('TOUCHED DOWN — PUMP TO FLY AGAIN', 1.2);
        this.combo = Math.max(0, this.combo - 1); this.touchdowns = (this.touchdowns || 0) + 1;
        this.audio.splash(0.5);
        this.emitSpray(this.pos.x, w.y + 0.2, this.pos.z, 30, 3.4, 2.2, 0.55);
      }
    }
    if (!this.inWater) {
      this.stats.foilTime += dt;
      // gliding recovers cardio; riding a bump is a genuine free ride
      this.cardio = Math.min(CARDIO_MAX, this.cardio + (this.bump > 0.4 ? 12.5 : 3.5) * dt);
    } else {
      this.cardio = Math.min(CARDIO_MAX, this.cardio + 2.5 * dt);
    }
    this.gassed = this.cardio < 15;
    // sustained high speed with the foil loaded can still pop you up, but it is slow
    if (this.inWater && relSpeed > V_TAKEOFF * 1.30 && this.height >= RIDE_MAX * 0.55) {
      this.inWater = false; this.combo = 0;
      this.flash('ON THE FOIL!', 1.0); this.audio.tone(1180, 0.15, 'triangle', 0.12);
      this.emitSpray(this.pos.x, w.y + 0.15, this.pos.z, 26, 3.2, 2.4, 0.45);
    }

    // ---- pitch: wave-following plus the balance state the rider is fighting ----
    const pitchTarget = -w.slopeZ * 0.42 + (this.height > RIDE_MAX * 0.9 ? -0.06 : 0.03);
    this.pitch += (pitchTarget - this.pitch) * (1 - Math.exp(-4.0 * dt));

    // ---- wipeout: catch a rail at speed ----
    if (!this.inWater && Math.abs(this.roll) > 0.96 && vNow > 9.5) this.wipeOut('roll');
    // hard catch on a steep face at high speed
    if (!this.inWater && vNow > 13 && w.slopeZ < -0.50 && Math.random() < 0.05 * dt) this.wipeOut('face');

    // ---- integrate ----
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;

    // ---- collisions: shoreline, reefs, boats ----
    this.checkHazards();

    // ---- bump linking score ----
    const carry = -(w.vz);   // how much the water is pushing you forward
    if (!this.inWater && carry > 1.6) {
      this._carryT = (this._carryT || 0) + dt;
      if (this._carryT > 0.55 && !this._catchLatch) {
        this._catchLatch = true; this.catches++; this.combo++;
        this.bestCombo = Math.max(this.bestCombo, this.combo);
        const pts = 60 * Math.min(this.combo, 8);
        this.score += pts;
        this.flash(`BUMP LINKED  x${this.combo}  +${pts}`, 0.9);
        this.audio.tone(760 + this.combo * 55, 0.12, 'triangle', 0.10);
      }
    } else {
      this._carryT = 0; this._catchLatch = false;
    }

    // ---- speed record ----
    this.stats.maxKnots = Math.max(this.stats.maxKnots, vNow * KNOT);
    this.stats.foilTime = this.stats.foilTime;
    this.stats.topCombo = Math.max(this.stats.topCombo, this.bestCombo);

    this.strokeCd = Math.max(0, this.strokeCd - dt);
    this.strokePhase = Math.min(4, this.strokePhase + dt * 2.4);
    this.pumpCd = Math.max(0, this.pumpCd - dt);
    this.pumpPhase = Math.min(4, this.pumpPhase + dt * 3.0);

    if (this.pos.z >= this.finishZ) this.finish();
    this.updateWake(dt, true);
  }

  wipeOut(cause) {
    if (this.t - (this._lastWipe || -9) < 0.7) return;   // don't double-count a pile-up
    this._lastWipe = this.t;
    this.wipeCause = cause || '?';
    this.inWater = true; this.height = 0; this.wipes++;
    this.vel.multiplyScalar(0.45); this.combo = 0;
    const w = this.waveSurf();
    this.emitSpray(this.pos.x, w.y + 0.3, this.pos.z, 44, 4.4, 3.6, 0.6);
    this.audio.crash();
    this.flash('WIPEOUT — PADDLE BACK UP', 1.6);
  }

  checkHazards() {
    const v = this.vel.length();
    // shoreline: grounded if you run the board onto the beach
    const q = coastQuery(this.pos.x, this.pos.z);
    if (q.land && q.d < 4.5) {
      // push back out to sea along the surveyed shore normal
      this.pos.x = q.px - q.nx * 5.0;
      this.pos.z = q.pz - q.nz * 5.0;
      this.vel.x *= 0.25; this.vel.z *= 0.80;
      if (v > 5) { this.wipeOut('shore'); this.flash('RAN AGROUND ON THE ROCKS', 1.5); }
    }
    // anti-stall safety net: never let the rider sit dead in the water
    if (v < 0.4 && this.running) {
      this._deadT = (this._deadT || 0) + 1;
      if (this._deadT > 90) {
        this._deadT = 0;
        this.vel.z += 2.0; this.vel.x += 1.0;
        this.pos.x += 2.0;
      }
    } else this._deadT = 0;
    // reefs — ALWAYS resolve the overlap, otherwise a rider inside a rock's
    // radius has its velocity killed every frame and is trapped for good
    for (const r of this.coast.reefs) {
      const dx = this.pos.x - r.x, dz = this.pos.z - r.z;
      const d = Math.hypot(dx, dz) || 1e-4;
      const rr = r.r + 1.05;
      if (d < rr) {
        const nx = dx / d, nz = dz / d;
        this.pos.x = r.x + nx * rr;          // push clear of the rock
        this.pos.z = r.z + nz * rr;
        const vn = this.vel.x * nx + this.vel.z * nz;
        if (vn < 0) { this.vel.x -= 1.8 * vn * nx; this.vel.z -= 1.8 * vn * nz; }
        if (v > 5.5) { this.wipeOut('reef'); this.flash('HIT A REEF!', 1.5); }
        else { this.flash('REEF', 1.0); this.audio.crash(); }
        return;
      }
      if (d < r.r + 7 && !r._nm) { r._nm = true; this.nearMisses++; this.score += 40; this.flash('REEF SKIMMED +40', 0.8); }
    }
    // boats
    for (const b of this.boats || []) {
      const d = Math.hypot(this.pos.x - b.x, this.pos.z - b.z);
      if (d < b.r + 1.0) { if (v > 4) { this.wipeOut('boat'); this.flash('BOAT!', 1.4); } }
    }
  }

  updateWake(dt, active) {
    this.wakeTimer += dt;
    if (active && this.wakeTimer > 0.11) {
      this.wakeTimer = 0;
      const s = this.wakeSurfNow || null;
      const cell = this.wake[this.wakeIdx];
      cell.x = this.pos.x; cell.z = this.pos.z; cell.age = 0;
      this.wakeIdx = (this.wakeIdx + 1) % 10;
    }
    for (const c of this.wake) c.age = c.age > 0 ? c.age + dt : 0;
  }

  finish() {
    this.finished = true; this.running = false;
    const t = this.time;
    const timeBonus = Math.max(0, Math.round((this.finishZ / 6.5 - t) * 30));
    this.score += timeBonus + Math.round(this.stats.maxKnots * 10);
    // silence the bed (foil sing + wash + wind) so it does not carry past the line
    this.audio.mute(0.6);
    const el = document.getElementById('end');
    el.style.display = 'flex';
    const avg = (this.finishZ / Math.max(t, 1)) * KNOT;
    document.getElementById('endstats').innerHTML =
      `<b>${(this.finishZ / 1000).toFixed(1)} KM COURSE COMPLETE</b><br>` +
      `TIME ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')} &nbsp;·&nbsp; AVG ${avg.toFixed(1)} KN<br>` +
      `MAX ${this.stats.maxKnots.toFixed(1)} KN &nbsp;·&nbsp; FOILING ${Math.round(this.stats.foilTime / Math.max(t, 1) * 100)}%<br>` +
      `BUMPS ${this.catches} &nbsp;·&nbsp; BEST COMBO x${this.stats.topCombo} &nbsp;·&nbsp; REEF SKIMS ${this.nearMisses}<br>` +
      `WIPEOUTS ${this.wipes} &nbsp;·&nbsp; VENTILATIONS ${this.breaches}<br><br>` +
      `<span style="font-size:26px;color:#ffd23f">SCORE ${this.score} (incl. +${timeBonus} time bonus)</span>`;
    this.audio.tone(880, 0.4, 'triangle', 0.15);
    setTimeout(() => this.audio.tone(1174, 0.5, 'triangle', 0.15), 220);
    setTimeout(() => this.audio.tone(1568, 0.7, 'triangle', 0.14), 460);
  }

  // ---------------------------------------------------------------- per-frame world
  updateWorld(dt) {
    const amp = setScale(this.t);
    const w = sampleWaves(this.pos.x, this.pos.z, this.t, amp);
    this.wakeSurfNow = w;

    // ---- rider transform ----
    const r = this.rider;
    r.rig.position.set(this.pos.x, w.y + this.height, this.pos.z);
    r.rig.rotation.order = 'YXZ';
    r.pivot.rotation.set(this.pitch + this.pitchBal * 0.55, this.heading, this.roll);
    r.pose(dt, {
      phase: Math.min(1, this.strokePhase / 1.0),
      airborne: !this.inWater,
      speed: this.vel.length(),
      steer: (this.steer + this.touchSteer) * this.controlSign(),
      pitch: this.pitch + this.pitchBal * 0.5,
      switch_sides: this.lastStrokeSide > 0,
    });
    // foil angle: the whole rig pitches slightly with the wave face
    r.foil.rotation.x = -(this.pitch + this.pitchBal * 0.55) * 0.6;
    if (r.ghost) { r.ghost.rotation.copy(r.foil.rotation); r.ghost.visible = !this.inWater; }

    // ---- spray from the foil at speed ----
    if (!this.inWater && this.vel.length() > 7) {
      this.sprayT += dt;
      if (this.sprayT > 0.02) {
        this.sprayT = 0;
        this.emitSpray(this.pos.x - Math.sin(this.heading) * -0.4,
          w.y + 0.02, this.pos.z - Math.cos(this.heading) * -0.4,
          2, 1.6, 1.1, 0.22 + Math.min(0.35, this.vel.length() * 0.02));
      }
    }
    this.updateSpray(dt);

    // ---- AI fleet ----
    for (const a of this.ai) {
      if (a.wipe > 0) { a.wipe -= dt; a.v = Math.max(2, a.v - dt * 3); }
      a.z += a.v * dt;
      a.side += Math.sin(this.t * 0.4 + a.ph) * dt * 1.6;
      a.x += ((trackX(a.z) + a.side) - a.x) * (1 - Math.exp(-0.8 * dt));
      const aq = coastQuery(a.x, a.z);
      if (aq.land && aq.d < 26) a.x -= aq.nx * (26 - aq.d);
      const aw = sampleWaves(a.x, a.z, this.t, amp);
      const h = 0.55 + Math.sin(this.t * 1.1 + a.ph) * 0.12;
      a.r.rig.position.set(a.x, aw.y + h, a.z);
      a.r.pivot.rotation.order = 'YXZ';
      a.r.pivot.rotation.set(-aw.slopeZ * 0.5, Math.atan2(a.v * 0.02, 1) * 0.2, Math.sin(this.t * 0.7 + a.ph) * 0.12);
      a.r.pose(dt, { phase: (this.t * 0.65 + a.ph) % 1, airborne: true, speed: a.v, steer: 0, pitch: -aw.slopeZ * 0.30, switch_sides: false });
      if (Math.hypot(a.x - this.pos.x, a.z - this.pos.z) < 3.2 && a.v > 3) { /* rub */ }
    }

    // ---- world updates ----
    this.sky.update(this.t, dt, this.cam.position, this.cam.getWorldDirection(new THREE.Vector3()));
    this.ocean.update(this.t, this.cam.position, null, 0, this.wake);
    this.ocean.mat.uniforms.uAmp.value = amp;
    this.coast.update(this.t, this.pos.z, dt);

    // ---- chase camera ----
    const fwd = this.forward();
    const speed = this.vel.length();
    if (this.freezeCam) { this.cam.updateProjectionMatrix(); }
    else {
    const T = this.camTarget(speed);
    // drone-like lag so the rig trails the rider instead of being welded on
    this.cam.position.lerp(T.pos, 1 - Math.exp(-(this.camMode === 1 ? 2.3 : 3.2) * dt));
    // never let the camera go under the sea
    const camSurf = sampleWaves(this.cam.position.x, this.cam.position.z, this.t, amp);
    this.cam.position.y = Math.max(this.cam.position.y, camSurf.y + 1.6);
    this.cam.lookAt(T.look);
    const fovTarget = (this.camMode === 1 ? 64 : 58) + Math.min(16, speed * 1.25);
    this.cam.fov += (fovTarget - this.cam.fov) * (1 - Math.exp(-3 * dt));
    this.cam.updateProjectionMatrix();
    }

    // ---- audio bed: wash, wind and the foil singing under load ----
    if (this.audio.ready && this.audio.update) {
      const load = Math.min(1, Math.abs(this.pitchBal) * 2.2 + (this.bump > 0.5 ? 0.5 : 0));
      this.audio.update(this.vel.length() * 1.94384, this.height, this.inWater, load);
    }

    // ---- HUD ----
    const kn = speed * KNOT;
    document.getElementById('speedval').textContent = kn.toFixed(0);
    document.getElementById('speedfill').style.width = Math.min(100, kn / 22 * 100) + '%';
    this.minimap.draw(this.pos.x, this.pos.z, this.heading, this.t, this.finishZ);
    const dist = Math.min(this.pos.z, this.finishZ);
    document.getElementById('dist').textContent = (dist / 1000).toFixed(2) + ' / ' + (this.finishZ / 1000).toFixed(0) + ' KM';
    document.getElementById('progfill').style.width = (dist / this.finishZ * 100) + '%';
    const mm = Math.floor(this.time / 60), ss = Math.floor(this.time % 60);
    document.getElementById('time').textContent = mm + ':' + String(ss).padStart(2, '0');
    document.getElementById('score').textContent = this.score;
    // cardio / bump / pump HUD
    const cb = document.getElementById('cardiofill'), cbar = document.getElementById('cardiobar');
    if (cb) {
      cb.style.width = (this.cardio / CARDIO_MAX * 100).toFixed(1) + '%';
      cbar.classList.toggle('low', this.gassed);
    }
    const pb = document.getElementById('pump');
    if (pb) pb.classList.toggle('gassed', this.gassed);
    const bd = document.getElementById('bump');
    if (bd) bd.style.opacity = (this.bump > 0.45 && !this.inWater) ? 1 : 0;
    const state = this.inWater ? 'PADDLING' : (this.height > RIDE_MAX * 0.9 ? 'FLYING' : 'FOILING');
    this._bgT = (this._bgT || 0) + 1;
    if (this._bgT % 2 === 0) this.drawSwell();
    const st = document.getElementById('state');
    st.textContent = state;
    st.className = this.inWater ? 'bad' : 'good';
    document.getElementById('combo').textContent = this.combo > 1 ? 'x' + this.combo : '';
    document.getElementById('ridefill').style.height = (this.height / RIDE_MAX * 100) + '%';
    const m = document.getElementById('msg');
    if (this.msgT > 0) { m.style.opacity = 1; m.textContent = this.msg; } else m.style.opacity = 0;
    this.msgT = Math.max(0, this.msgT - dt);
    this._fpsAcc += dt; this._fpsN++;
    if (this._fpsAcc > 0.5) { this._fps = this._fpsN / this._fpsAcc; this._fpsAcc = 0; this._fpsN = 0; }
  }

  loop() {
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      this.step(dt);
      this.updateWorld(dt);
      this.renderer.render(this.scene, this.cam);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
}
