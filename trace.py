import json
from playwright.sync_api import sync_playwright
JS = """
() => {
  const g = window.__game;
  document.getElementById('start').style.display = 'none';
  g.reset(false); g.startRace();
  const dt = 1/60; let t = 0, nP = 0.72, nU = 0.55;
  const rows = []; const wipeLog = []; let lw = 0;
  for (let i = 0; i < 200*60; i++) {
    t += dt;
    if (t >= nP) { g.strokeCd = 0; g.paddleStroke(); nP = t + 0.72; }
    if (t >= nU) { g.pumpCd = 0; g.pumpStroke(); nU = t + 0.55; }
    const sx = g.coast.shoreAt(g.pos.z);
    // track a lane 75 m off the beach, with an integral term so a steady swell-driven
    // drift cannot walk the rider onto the rocks
    g._i = Math.max(-0.9, Math.min(0.9, (g._i || 0) + (sx + 75 - g.pos.x) * dt * 0.020));
    const e = Math.max(-1, Math.min(1, (sx + 75 - g.pos.x) / 45));
    // proper state feedback on the balance envelope, then undo the game's axis inversion
    // steer -> bank settles at ~1.19 x input; envelope is 0.66. So the pilot only
    // needs a lane term plus a touch of roll-rate damping to stay inside it.
    let desire = Math.max(-0.40, Math.min(0.40, e*0.50))
               + Math.max(-0.20, Math.min(0.20, g._i*0.28))
               - g.rollVel*0.55;                       // damping
    desire = Math.max(-0.55, Math.min(0.55, desire));
    g.steerTarget = g.invertCtrl ? -desire : desire;
    g.step(dt);
    if (g.wipes > lw) { wipeLog.push(g.wipeCause); lw = g.wipes; }
    if (!Number.isFinite(g.roll + g.pitchBal + g.pos.x)) { wipeLog.push('NaN'); break; }
    if (i % 600 === 0) {
      const c = {}; wipeLog.forEach(w => c[w] = (c[w]||0)+1);
      rows.push([+t.toFixed(0), +g.pos.z.toFixed(0), +(g.vel.length()*1.94384).toFixed(1),
        +g.height.toFixed(2), g.inWater?1:0, +g.roll.toFixed(2), +g.pitchBal.toFixed(2),
        Math.round(g.cardio), +g.bump.toFixed(2), g.touchdowns||0, g.breaches, g.pearls||0,
        g.wipes, g.score, JSON.stringify(c)]);
    }
  }
  return { rows, fin: g.finished, z: +g.pos.z.toFixed(0), t: +t.toFixed(0) };
}"""
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--no-sandbox"])
    pg = b.new_page(viewport={"width":600,"height":400})
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto("http://127.0.0.1:8899/index.html", wait_until="load"); pg.wait_for_timeout(1500)
    r = pg.evaluate(JS); b.close()
print(" t   z    kn   h  H2O roll pitch card bump td br pl wp  score      causes")
for x in r["rows"]:
    print(f"{x[0]:3d} {x[1]:5d} {x[2]:5.1f} {x[3]:4.2f} {x[4]:2d} {x[5]:5.2f} {x[6]:5.2f} {x[7]:4d} {x[8]:4.2f} {x[9]:2d} {x[10]:2d} {x[11]:2d} {x[12]:2d} {x[13]:5d}  {x[14]}")
print("finished:", r["fin"], "dist:", r["z"], "time:", r["t"], "pageErrors:", errs[:3],
      " avg kn:", round(r["z"]/max(r["t"],1)*1.94384, 1))
