// rider.js — downwind SUP-foil rig, built to real dimensions.
// Board   : 7'0" x 24" x 4.3", ~92 L downwind SUP, deck pad, tail kick.
// Foil    : 80 cm mast, fuselage 78 cm, front wing span 1.10 m / chord 0.16 m
//           (≈1380 cm², high aspect — the classic downwind size), 44 cm rear stab.
// Rider   : 1.78 m, articulated (spine / shoulders / elbows / hips / knees),
//           wetsuit + PFD, paddling a 2.15 m paddle with a full stroke cycle.
import * as THREE from './three.module.js';

function boardPlanform(len, wid, thick) {
  const s = new THREE.Shape();
  const hw = wid / 2, hl = len / 2;
  s.moveTo(0, -hl);                                    // tail centre
  s.bezierCurveTo(hw * 0.85, -hl, hw, -hl * 0.55, hw, -hl * 0.12);   // tail half
  s.bezierCurveTo(hw, hl * 0.42, hw * 0.72, hl * 0.80, 0, hl);       // nose
  s.bezierCurveTo(-hw * 0.72, hl * 0.80, -hw, hl * 0.42, -hw, -hl * 0.12);
  s.bezierCurveTo(-hw, -hl * 0.55, -hw * 0.85, -hl, 0, -hl);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: thick, bevelEnabled: true, bevelThickness: thick * 0.42,
    bevelSize: wid * 0.055, bevelSegments: 3, curveSegments: 14,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, thick * 0.5, 0);
  // rocker: lift the nose, flatten the tail, thin the tips
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (z + hl) / len;                          // 0 tail .. 1 nose
    const rocker = Math.pow(Math.max(0, t - 0.45) / 0.55, 2) * 0.075;
    const kick = Math.pow(Math.max(0, 0.16 - t) / 0.16, 2) * 0.055;
    p.setY(i, y + rocker + kick - 0.02);
    // rail taper: thinner toward the edges
    const edge = Math.min(1, Math.abs(x) / hw);
    p.setY(i, p.getY(i) * (1 - edge * 0.55));
  }
  g.computeVertexNormals();
  return g;
}

function wingGeometry(span, chord, thick, sweep) {
  // elliptical planform, sections swept back a touch — like a real front wing
  const s = new THREE.Shape();
  const hs = span / 2, hc = chord / 2;
  s.moveTo(-hs, 0);
  s.bezierCurveTo(-hs * 0.55, hc * (0.85 + sweep), hs * 0.55, hc * (0.85 + sweep), hs, 0);
  s.bezierCurveTo(hs * 0.55, -hc * (0.85 + sweep), -hs * 0.55, -hc * (0.85 + sweep), -hs, 0);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: thick, bevelEnabled: true, bevelThickness: thick * 0.45,
    bevelSize: chord * 0.10, bevelSegments: 2, curveSegments: 16,
  });
  g.rotateX(-Math.PI / 2);           // planform now in XZ, thickness along Y
  g.computeVertexNormals();
  return g;
}

export function makeRider(scene) {
  const rig = new THREE.Group();      // world position only
  // The rig banks about the FUSELAGE, not the deck: the rider pivots on the foil
  // axis ~15 cm above the fuselage, which is what a real foil actually does.
  const FUSE_Y = -(0.80 + 0.055) + 0.15;    // 15 cm above the fuselage centre
  const FUSE_Z = 0.10;
  const pivot = new THREE.Group();
  pivot.position.set(0, FUSE_Y, FUSE_Z);
  pivot.rotation.order = 'YXZ';    // yaw about the foil axis, then pitch, then bank
  const root = new THREE.Group();     // foil + board + rider, offset so the geometry
  root.position.set(0, -FUSE_Y, -FUSE_Z);   // stays put while the pivot swings
  pivot.add(root);
  rig.add(pivot);

  // ---------- materials ----------
  const M = {
    board: new THREE.MeshStandardMaterial({ color: 0xf2f4f7, roughness: 0.30, metalness: 0.05 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xd8452f, roughness: 0.35 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x22262c, roughness: 0.95 }),
    foil: new THREE.MeshStandardMaterial({ color: 0x1d2126, roughness: 0.22, metalness: 0.55 }),
    foilAcc: new THREE.MeshStandardMaterial({ color: 0xb4202a, roughness: 0.30, metalness: 0.25 }),
    suit: new THREE.MeshStandardMaterial({ color: 0x1b2430, roughness: 0.72 }),
    suitAcc: new THREE.MeshStandardMaterial({ color: 0xd8452f, roughness: 0.70 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xd9a97f, roughness: 0.82 }),
    vest: new THREE.MeshStandardMaterial({ color: 0xf5b22a, roughness: 0.65 }),
    hair: new THREE.MeshStandardMaterial({ color: 0x2b2119, roughness: 0.95 }),
  };

  // ---------- board ----------
  const boardLen = 2.13, boardWid = 0.61, boardThick = 0.11;
  // The deck is reversed: the planform is drawn nose-at-+Z, so the whole board is
  // turned 180 deg about Y — the tail now leads and the nose trails, as ridden
  // downwind. The foil stays where physics wants it (big wing forward of the mast).
  const boardGroup = new THREE.Group();
  boardGroup.rotation.y = Math.PI;
  root.add(boardGroup);
  const deck = new THREE.Mesh(boardPlanform(boardLen, boardWid, boardThick), M.board);
  boardGroup.add(deck);
  // nose flash + deck stripe
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(boardWid * 0.30, 0.012, boardLen * 0.86), M.stripe);
  stripe.position.set(0, boardThick * 0.98, -0.02); boardGroup.add(stripe);
  // tail deck pad
  const pad = new THREE.Mesh(new THREE.BoxGeometry(boardWid * 0.78, 0.022, boardLen * 0.34), M.pad);
  pad.position.set(0, boardThick * 1.02, -boardLen * 0.20); boardGroup.add(pad);
  // grab handle
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.018, 6, 12, Math.PI), M.pad);
  handle.rotation.x = -Math.PI / 2; handle.position.set(0, boardThick * 1.03, 0.05); boardGroup.add(handle);

  // ---------- foil ----------
  const foil = new THREE.Group();
  const mastH = 0.80;
  const mast = new THREE.Mesh(new THREE.BoxGeometry(0.135, mastH, 0.028), M.foil);
  mast.position.set(0, -mastH * 0.5 - 0.03, -0.10); foil.add(mast);
  const mastTip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.20), M.foilAcc);
  mastTip.position.set(0, -mastH - 0.04, -0.10); foil.add(mastTip);
  const fuse = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.062, 0.78), M.foil);
  fuse.position.set(0, -mastH - 0.055, 0.10); foil.add(fuse);
  // front wing (high aspect, ~1380 cm²)
  const fw = new THREE.Mesh(wingGeometry(1.10, 0.16, 0.019, 0.05), M.foil);
  fw.position.set(0, -mastH - 0.075, 0.40); foil.add(fw);
  // rear stabiliser
  const sw = new THREE.Mesh(wingGeometry(0.44, 0.10, 0.014, 0.02), M.foilAcc);
  sw.position.set(0, -mastH - 0.06, -0.24); foil.add(sw);
  const fuseTip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.10), M.foilAcc);
  fuseTip.position.set(0, -mastH - 0.055, -0.32); foil.add(fuseTip);
  root.add(foil);

  // ---- ghost pass: the submerged foil, drawn through the opaque water so the
  // gear stays legible while flying (a standard trick for foil games) ----
  const ghostMat = new THREE.MeshBasicMaterial({
    color: 0x9fe4ff, transparent: true, opacity: 0.30,
    depthTest: false, depthWrite: false, fog: false,
  });
  const ghost = foil.clone(true);
  ghost.traverse(o => { if (o.isMesh) { o.material = ghostMat; o.renderOrder = 6; } });
  root.add(ghost);

  // ---------- rider rig ----------
  const body = new THREE.Group();
  body.position.set(0, boardThick * 1.05, -0.02);
  root.add(body);

  const cap = (r, l, m) => new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 6, 10), m);
  const box = (w, h, d, m) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);

  // hips
  const hips = new THREE.Group(); hips.position.y = 0.96; body.add(hips);
  const pelvis = cap(0.155, 0.14, M.suit); pelvis.rotation.z = Math.PI / 2; hips.add(pelvis);

  // spine
  const spine = new THREE.Group(); hips.add(spine);
  const torso = cap(0.185, 0.36, M.suit); torso.position.y = 0.30; spine.add(torso);
  const vest = box(0.42, 0.36, 0.28, M.vest); vest.position.set(0, 0.27, 0.03); spine.add(vest);
  const shoulderBar = cap(0.09, 0.34, M.suit); shoulderBar.rotation.z = Math.PI / 2; shoulderBar.position.y = 0.50; spine.add(shoulderBar);
  const neck = cap(0.062, 0.08, M.skin); neck.position.y = 0.585; spine.add(neck);
  const head = new THREE.Group(); head.position.y = 0.68; spine.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.115, 14, 12), M.skin); skull.scale.set(0.92, 1.06, 1.0); head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.118, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), M.hair);
  hair.position.y = 0.012; head.add(hair);

  // arms
  function arm(side) {
    const sh = new THREE.Group();
    sh.position.set(side * 0.215, 0.50, 0);
    const upper = cap(0.062, 0.26, M.suit); upper.position.y = -0.16; sh.add(upper);
    const elbow = new THREE.Group(); elbow.position.y = -0.30; sh.add(elbow);
    const fore = cap(0.055, 0.24, M.skin); fore.position.y = -0.15; elbow.add(fore);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 8), M.skin);
    hand.position.y = -0.30; elbow.add(hand);
    spine.add(sh);
    return { sh, elbow, hand };
  }
  const armL = arm(-1), armR = arm(1);

  // legs
  function leg(side) {
    const hp = new THREE.Group(); hp.position.set(side * 0.115, -0.05, 0);
    const thigh = cap(0.085, 0.32, M.suit); thigh.position.y = -0.235; hp.add(thigh);
    const knee = new THREE.Group(); knee.position.y = -0.44; hp.add(knee);
    const shin = cap(0.072, 0.30, M.suit); shin.position.y = -0.215; knee.add(shin);
    const foot = box(0.12, 0.055, 0.26, M.pad); foot.position.set(0, -0.455, 0.05); knee.add(foot);
    hips.add(hp);
    return { hp, knee };
  }
  const legL = leg(-1), legR = leg(1);

  // ---------- paddle ----------
  const paddle = new THREE.Group();
  const shaftMat = M.pad;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 2.15, 8), shaftMat);
  shaft.position.y = 0; paddle.add(shaft);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.14, 0.05), shaftMat);
  grip.position.y = 1.02; paddle.add(grip);
  const blade = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 10), M.board);
  blade.scale.set(0.80, 1, 0.28); blade.position.y = -0.98; paddle.add(blade);
  const bladeEdge = new THREE.Mesh(new THREE.SphereGeometry(0.112, 12, 10), M.stripe);
  bladeEdge.scale.set(0.83, 0.18, 0.30); bladeEdge.position.y = -1.055; paddle.add(bladeEdge);
  body.add(paddle);

  scene.add(rig);

  // ---------- animation ----------
  // stroke phase 0..1: 0 reach -> 0.25 catch -> 0.55 pull -> 0.75 exit -> 1 recover
  const st = { phase: 0, crouch: 0, roll: 0, pitch: 0, dir: 1 };

  function pose(dt, s) {
    // s: { phase, dir, airborne, speed, steer, cadence }
    const ph = (s.phase || 0);
    const air = s.airborne ? 1 : 0;
    // --- torso pitch: forward crouch when catching, upright when gliding ---
    const crouch = 0.30 + 0.45 * air * (0.5 + 0.5 * Math.sin(ph * Math.PI * 2));
    hips.position.y = 1.02 - crouch * 0.12;
    spine.rotation.x = 0.10 + crouch * 0.20 - 0.05 * Math.sin(ph * Math.PI * 2);
    spine.rotation.z = -(s.steer || 0) * 0.16;
    head.rotation.x = -0.10 - crouch * 0.12;
    head.rotation.z = (s.steer || 0) * 0.12;

    // --- paddle stroke: reach -> plant -> pull -> exit -> recover ---
    // The blade sweeps down and back through the power phase on each side
    let swing = 0, plant = 0, tors = 0, side = 0;
    if (ph < 0.25) {            // reach forward, blade out of the water
      const u = ph / 0.25; swing = -0.9 + u * 0.55; plant = 0.15; tors = -0.22 + u * 0.10;
    } else if (ph < 0.60) {     // power: blade buried, pulling back past the hip
      const u = (ph - 0.25) / 0.35; swing = -0.35 - u * 1.15; plant = 0.15 + u * 0.85; tors = -0.12 + u * 0.30;
    } else if (ph < 0.80) {     // exit, unload
      const u = (ph - 0.60) / 0.20; swing = -1.50 - u * 0.20; plant = 1.0 - u * 0.7; tors = 0.18 + u * 0.10;
    } else {                    // recover back to the reach
      const u = (ph - 0.80) / 0.20; swing = -1.70 + u * 0.80; plant = 0.3 - u * 0.15; tors = 0.28 - u * 0.50;
    }
    side = s.switch_sides ? 1 : -1;

    // arms drive the paddle: both hands on the shaft
    const shX = swing;
    armL.sh.rotation.x = shX * 0.95; armL.sh.rotation.z = 0.20 + plant * 0.16;
    armR.sh.rotation.x = shX * 0.72 + 0.14; armR.sh.rotation.z = -0.22 - plant * 0.10;
    armL.elbow.rotation.x = 0.55 + plant * 0.75;
    armR.elbow.rotation.x = 0.42 + plant * 0.55;
    // paddle follows the reach, tilts into the water during the power phase
    paddle.position.set(0.10 * side, 0.66 + plant * 0.42, 0.42 + swing * 0.30);
    paddle.rotation.set(-0.55 + plant * 0.75 + tors * 0.6, 0.25 * side, 0.30 * side + plant * 0.10);
    paddle.visible = true;

    // --- legs: staggered stance, rear knee drives the pump ---
    const pump = air * Math.sin(ph * Math.PI * 2);
    legL.hp.rotation.x = -0.26 - pump * 0.16; legL.knee.rotation.x = 0.20 + pump * 0.20;
    legR.hp.rotation.x = 0.20 + pump * 0.18; legR.knee.rotation.x = 0.40 - pump * 0.22;
    legL.hp.position.z = 0.30; legR.hp.position.z = -0.34;
    legL.hp.position.x = -0.10; legR.hp.position.x = 0.10;

    // --- overall body roll from steering ---
    body.rotation.z = -(s.steer || 0) * 0.22;
    body.rotation.x = -(s.pitch || 0);
  }

  return {
    rig, pivot, root, body, foil, ghost, paddle, boardLen, boardWid,
    pose, st,
    setVisible(v) { rig.visible = v; },
  };
}
