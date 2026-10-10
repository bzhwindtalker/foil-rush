"""Forced-state screenshots for foil-rush review loops.

  python3 shot_fly.py OUT.png [fly|closeup|wide|seaview|coast|ahead|orbit]
"""
import sys, os, json
from playwright.sync_api import sync_playwright

URL = os.environ.get("FOIL_URL", "http://127.0.0.1:8899/index.html")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/foil_shot.png"
MODE = sys.argv[2] if len(sys.argv) > 2 else "fly"
W, H = (int(os.environ.get("FOIL_W", "1280")), int(os.environ.get("FOIL_H", "720")))

PRE = """
(() => {
  const g = window.__game; if (!g) return 'no game';
  if (g.audio.init) g.audio.init();
  document.getElementById('start').style.display='none';
  g.running = true;
  g.pos.set(g.coast.shoreAt(300) + 60, 0, 300);
  g.vel.set(1.2, 0, 8.4); g.heading = 0.06;
  g.inWater = false; g.height = 0.74; g.time = 42; g.stats.foilTime = 40;
  g.steer = 0.18; g.roll = 0.22; g.cardio = 74; g.bump = 0.9;
  const cb=document.getElementById('cardiofill'); if(cb) cb.style.width='74%';
  return 'ok';
})()
"""

PLACE = {
 "chase":"",
 "closeup": "g.cam.fov=45; g.cam.position.set(g.pos.x-0.6, w.y+g.height+3.4, g.pos.z-4.4);"
            " g.cam.lookAt(g.pos.x+0.2, w.y+g.height-0.10, g.pos.z+0.4);",
 "drone":   "",
 "front":   "",
 "rollR":   "g.cam.fov=42; g.cam.position.set(g.pos.x, w.y+g.height+2.6, g.pos.z-5.2);"
            " g.cam.lookAt(g.pos.x, w.y+g.height+0.6, g.pos.z+0.5); g.roll=0.45; g.rollVel=0;",
 "rollL":   "g.cam.fov=42; g.cam.position.set(g.pos.x, w.y+g.height+2.6, g.pos.z-5.2);"
            " g.cam.lookAt(g.pos.x, w.y+g.height+0.6, g.pos.z+0.5); g.roll=-0.45; g.rollVel=0;",
 "profile": "g.cam.fov=40; g.cam.position.set(g.pos.x+26, w.y+g.height+1.2, g.pos.z-2);"
            " g.cam.lookAt(g.pos.x-4, w.y+0.3, g.pos.z+3);",
 "aerial":  "g.cam.fov=60; g.cam.position.set(g.pos.x+6, w.y+46, g.pos.z-30);"
            " g.cam.lookAt(g.pos.x+4, w.y, g.pos.z+40);",
 "board":   "g.cam.fov=48; g.cam.position.set(g.pos.x+2.6, w.y+g.height+1.4, g.pos.z-3.6);"
            " g.cam.lookAt(g.pos.x, w.y+g.height-0.55, g.pos.z+0.2);",
 "wide":    "g.cam.fov=62; g.cam.position.set(g.pos.x-13, w.y+g.height+7.5, g.pos.z-15);"
            " g.cam.lookAt(g.pos.x+5, w.y+0.4, g.pos.z+9);",
 "seaview": "g.cam.fov=55; g.cam.position.set(g.pos.x+1, w.y+g.height+2.4, g.pos.z-5);"
            " g.cam.lookAt(g.pos.x+3, w.y-0.8, g.pos.z+18);",
 "coast":   "g.cam.fov=55; g.cam.position.set(g.coast.shoreAt(300)+70, w.y+8, 300);"
            " g.cam.lookAt(g.coast.shoreAt(360)-40, 14, 380);",
 "ahead":   "g.cam.fov=58; g.cam.position.set(g.pos.x-0.6, w.y+g.height+2.2, g.pos.z-6.5);"
            " g.cam.lookAt(g.pos.x+2, w.y+g.height+0.9, g.pos.z+40);",
 "fly":     None,
}
if MODE not in PLACE:
    PLACE[MODE] = None


CAM = {"drone": 1, "front": 2, "chase": 0}

def js(mode):
    p = PLACE.get(mode)
    if p is None:            # "" is a valid placement (no extra camera override)
        return None
    return ("(() => { const g=window.__game; if(!g) return 'no game';"
            " g.camMode = %d; g.freezeCam=true; g.paused=true;"
            " const w=g.waveSurf(); %s g.snapCamera(); g.cam.updateProjectionMatrix();"
            " return 'placed'; })()" % (CAM.get(mode, 1), p))


with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--no-sandbox"])
    pg = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
    logs = []
    pg.on("console", lambda m: logs.append(f"[{m.type}] {m.text}"))
    pg.on("pageerror", lambda e: logs.append(f"[pageerror] {e}"))
    pg.goto(URL, wait_until="load", timeout=30000)
    pg.wait_for_timeout(1500)
    print("pre:", pg.evaluate(PRE))
    pg.wait_for_timeout(2200)
    for k in range(3):
        r = js(MODE)
        if r: pg.evaluate(r)
        pg.wait_for_timeout(110)
    # the sim keeps running under the frozen camera — re-seat the rig right before the shot
    pg.evaluate("() => { const g=window.__game; if(g.snapCamera) g.snapCamera(); }")
    pg.wait_for_timeout(60)
    if MODE == "orbit":
        pg.evaluate("""() => { const g=window.__game; g.freezeCam=true;
          const w=g.waveSurf(), a=0.9;
          g.cam.fov=60; g.cam.position.set(g.pos.x+Math.cos(a)*8, w.y+g.height+3.0, g.pos.z+Math.sin(a)*8);
          g.cam.lookAt(g.pos.x, w.y+0.5, g.pos.z); g.cam.updateProjectionMatrix(); }""")
        pg.wait_for_timeout(150)
    pg.screenshot(path=OUT)
    diag = pg.evaluate("""() => {
      const g = window.__game;
      let meshes=0; g.rider.rig.traverse(o=>{if(o.isMesh)meshes++;});
      const cam=g.cam, rr=g.rider.rig.position;
      const T=g.camTarget(g.vel.length());
      return { camMode:g.camMode, target:[+T.pos.x.toFixed(1),+T.pos.y.toFixed(2),+T.pos.z.toFixed(1)], riderMeshes: meshes, riderVisible: g.rider.rig.visible,
        cam:[+cam.position.x.toFixed(1),+cam.position.y.toFixed(2),+cam.position.z.toFixed(1)],
        rider:[+rr.x.toFixed(1),+rr.y.toFixed(2),+rr.z.toFixed(1)],
        distToRider:+cam.position.distanceTo(rr).toFixed(1),
        knots:+(g.vel.length()*1.94384).toFixed(1), height:+g.height.toFixed(2),
        inWater:g.inWater, wy:+g.waveSurf().y.toFixed(2),
        reefs:g.coast.reefs.length, fps:Math.round(g._fps||0),
        calls:g.renderer.info.render.calls, tris:g.renderer.info.render.triangles };
    }""")
    b.close()

print(json.dumps(diag))
seen = set()
for l in logs:
    k = l[:70]
    if k in seen or "INVALID_OPERATION: useProgram" in l: continue
    seen.add(k); print(l)
print("saved", OUT, os.path.getsize(OUT) if os.path.exists(OUT) else "MISSING")
