#!/usr/bin/env python3
"""Screenshot harness for foil-rush via headless chromium + WebGL (swiftshader)."""
import sys, os, json, time, re
from playwright.sync_api import sync_playwright

URL = os.environ.get("FOIL_URL", "http://127.0.0.1:8899/index.html")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/foil_shot.png"
# optional JS to run before shot (e.g. start race, set state)
PRE = sys.argv[2] if len(sys.argv) > 2 else ""
WAIT = float(sys.argv[3]) if len(sys.argv) > 3 else 3.0
W, H = (int(os.environ.get("FOIL_W", "1280")), int(os.environ.get("FOIL_H", "720")))

with sync_playwright() as p:
    b = p.chromium.launch(args=[
        "--use-gl=angle", "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
        "--enable-webgl", "--disable-gpu-sandbox", "--no-sandbox",
    ])
    pg = b.new_page(viewport={"width": W, "height": H}, device_scale_factor=1)
    logs = []
    pg.on("console", lambda m: logs.append(f"[{m.type}] {m.text}"))
    pg.on("pageerror", lambda e: logs.append(f"[pageerror] {e}"))
    pg.goto(URL, wait_until="load", timeout=30000)
    pg.wait_for_timeout(1200)
    if PRE:
        try:
            pg.evaluate(PRE)
        except Exception as e:
            logs.append(f"[prejs-err] {e}")
    pg.wait_for_timeout(int(WAIT * 1000))
    pg.screenshot(path=OUT)
    # gather diagnostics
    diag = pg.evaluate("""() => {
      const g = window.__game;
      const out = {hasGame: !!g};
      if (g) {
        out.fps = g._fps ? Math.round(g._fps) : null;
        out.running = g.running; out.time = +(g.time||0).toFixed(1);
        out.score = g.score; out.knots = g.vel ? +(g.vel.length()*1.94384).toFixed(1) : null;
        out.foiling = !g.inWater; out.posz = +g.pos.z.toFixed(0);
        out.camY = +g.cam.position.y.toFixed(2);
        out.stats = g.stats || null;
      }
      out.renderer = g && g.renderer ? {info: g.renderer.info.render} : null;
      return out;
    }""")
    b.close()

print(json.dumps(diag, indent=1))
print("--- console ---")
seen=set()
for l in logs:
    k=re.sub(r"\d+","N",l)[:80]
    if k in seen: continue
    seen.add(k)
    if "INVALID_OPERATION: useProgram" in l: continue
    print(l)
print("saved", OUT, os.path.getsize(OUT) if os.path.exists(OUT) else "MISSING")
