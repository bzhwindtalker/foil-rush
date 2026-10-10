#!/usr/bin/env python3
"""Headless gameplay soak: drive Game.step() with a fixed timestep and an auto-paddler.
Validates physics stability, takeoff, scoring, hazards and the finish line."""
import json, sys
from playwright.sync_api import sync_playwright

SIM_S = int(sys.argv[1]) if len(sys.argv) > 1 else 240
OUT = sys.argv[2] if len(sys.argv) > 2 else None

JS = """
(SIM_S) => {
  const g = window.__game;
  document.getElementById('start').style.display='none';
  g.reset(false); g.startRace();
  const dt = 1/60;
  const log = []; let nextStroke = 0.72, t = 0, lastZ = 0, stuck = 0;
  let maxKn = 0, minH = 1, nanSeen = false, offFoil = 0;
  const hist = [];
  for (let i = 0; i < SIM_S*60; i++) {
    // --- simple autopilot: paddle on a 0.72 s cadence, steer back toward the coast line ---
    t += dt;
    if (t >= nextStroke) { g.strokeCd = 0; g.paddleStroke(); nextStroke = t + 0.72; }
    const sx = g.coast.shoreAt(g.pos.z);
    const want = sx + 70;                       // ride ~70 m off the beach
    const err = (want - g.pos.x) / 60;
    g.steerTarget = Math.max(-1, Math.min(1, err));
    g.step(dt);
    if (!Number.isFinite(g.pos.x + g.pos.z + g.vel.x + g.vel.z + g.height)) { nanSeen = true; break; }
    maxKn = Math.max(maxKn, g.vel.length()*1.94384);
    minH = Math.min(minH, g.height);
    if (g.inWater) offFoil++;
    if (i % 600 === 0) hist.push({t:+t.toFixed(0), z:+g.pos.z.toFixed(0), kn:+(g.vel.length()*1.94384).toFixed(1),
        h:+g.height.toFixed(2), foil:!g.inWater, score:g.score, wipes:g.wipes, bumps:g.catches});
    if (g.finished) break;
    if (Math.abs(g.pos.z - lastZ) < 0.01) { stuck++; if (stuck > 600) break; } else stuck = 0;
    lastZ = g.pos.z;
  }
  return { nanSeen, finished: !!g.finished, simTime:+t.toFixed(1), distZ:+g.pos.z.toFixed(0),
    maxKn:+maxKn.toFixed(1), minHeight:+minH.toFixed(3), offFoilPct:+(offFoil/(t*60)*100).toFixed(1),
    score:g.score, bumps:g.catches, bestCombo:g.bestCombo, wipes:g.wipes, breaches:g.breaches,
    nearMiss:g.nearMisses, combo:g.combo, height:+g.height.toFixed(2), inWater:g.inWater,
    hist };
}"""

with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--no-sandbox"])
    pg = b.new_page(viewport={"width":900,"height":520})
    errs=[]
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: errs.append("[err] "+m.text[:200]) if m.type=="error" else None)
    pg.goto("http://127.0.0.1:8899/index.html", wait_until="load")
    pg.wait_for_timeout(1500)
    res = pg.evaluate(JS, SIM_S)
    if OUT:
        pg.screenshot(path=OUT)
    b.close()
print(json.dumps(res, indent=1))
print("ERRORS:", errs[:6])
