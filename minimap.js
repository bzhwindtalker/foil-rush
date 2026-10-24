// minimap.js — the course on the surveyed coastline: goulet, rade, Moulin Blanc.
//
// Vertical strip map, start at the bottom, finish at the top, one scale for both
// axes so the shapes are true. Water and land are two solid colours, not two
// strokes: land is filled from the surveyed shore inland, so the channel reads
// at a glance on a 60 px wide phone widget.
import { COAST, COAST_SIDE, TRACK, LANDMARKS, MASK, FINISH_Z, BRIDGE, BEACH, PIERS } from './geo.js';

const PAD = 6;
const COL = {
  water: '#0a2a3d',
  land: '#6f8f63',
  coast: '#dff2f8',
  harbour: '#cfd8c8',
  route: '#ffd23f',
  rider: '#7ef0b0',
  sand: '#e6d3a6',
};

export function makeMinimap(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = parseFloat(getComputedStyle(canvas).width) || 70;
  const ch = parseFloat(getComputedStyle(canvas).height) || 150;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);

  // one scale for x and z: the course is 21 km, the map is ~130 px tall
  const s = (ch - PAD * 2) / FINISH_Z;
  let minX = Infinity, maxX = -Infinity;
  for (const line of COAST) {
    for (let i = 0; i < line.length; i += 2) {
      if (line[i] < minX) minX = line[i];
      if (line[i] > maxX) maxX = line[i];
    }
  }
  const cx = (minX + maxX) / 2;
  const X = (x) => cw / 2 + (x - cx) * s;
  const Y = (z) => ch - PAD - z * s;

  // ---- land: a baked raster mask (192 x 384) from the same land test the
  // physics uses. Solid colour, so water and land never look alike.
  const landCanvas = (() => {
    if (!MASK) return null;
    const bin = atob(MASK.bits);
    const c = document.createElement('canvas');
    c.width = MASK.w; c.height = MASK.h;
    const cg = c.getContext('2d');
    const img = cg.createImageData(MASK.w, MASK.h);
    const rgb = [0x6f, 0x8f, 0x63];
    for (let j = 0; j < MASK.h; j++) {
      for (let i = 0; i < MASK.w; i++) {
        const k = j * MASK.w + i;
        const on = (bin.charCodeAt(k >> 3) >> (7 - (k & 7))) & 1;
        const o = k * 4;
        img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2];
        img.data[o + 3] = on ? 255 : 0;
      }
    }
    cg.putImageData(img, 0, 0);
    return c;
  })();
  const maskDest = MASK ? [
    X(MASK.x0), Y(MASK.z0 + MASK.h * MASK.dz),
    (MASK.w * MASK.dx) * s, (MASK.h * MASK.dz) * s,
  ] : null;

  const coastPaths = COAST.map((l) => {
    const p = new Path2D();
    for (let i = 0; i < l.length; i += 2) {
      if (i === 0) p.moveTo(X(l[i]), Y(l[i + 1]));
      else p.lineTo(X(l[i]), Y(l[i + 1]));
    }
    return p;
  });

  const course = new Path2D();
  for (let i = 0; i < TRACK.length; i++) {
    const [x, z] = TRACK[i];
    if (i === 0) course.moveTo(X(x), Y(z));
    else course.lineTo(X(x), Y(z));
  }
  const pierPaths = PIERS.filter((l) => l.length >= 4).map((l) => {
    const p = new Path2D();
    for (let i = 0; i < l.length; i += 2) {
      if (i === 0) p.moveTo(X(l[i]), Y(l[i + 1]));
      else p.lineTo(X(l[i]), Y(l[i + 1]));
    }
    return p;
  });
  const bridge = BRIDGE.length >= 4 ? [X(BRIDGE[0]), Y(BRIDGE[1]), X(BRIDGE[2]), Y(BRIDGE[3])] : null;
  let beach = null;
  if (BEACH.length >= 4) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < BEACH.length; i += 2) {
      x0 = Math.min(x0, BEACH[i]); x1 = Math.max(x1, BEACH[i]);
      z0 = Math.min(z0, BEACH[i + 1]); z1 = Math.max(z1, BEACH[i + 1]);
    }
    beach = [X((x0 + x1) / 2), Y((z0 + z1) / 2)];
  }

  let lastX = 1e9, lastZ = 1e9, lastT = -9;

  return {
    draw(x, z, heading, t, course_end) {
      if (Math.abs(x - lastX) < 3 && Math.abs(z - lastZ) < 3 && t - lastT < 0.3) return;
      lastX = x; lastZ = z; lastT = t;

      // ---- water
      g.fillStyle = COL.water;
      g.fillRect(0, 0, cw, ch);

      // ---- land
      if (landCanvas) {
        g.imageSmoothingEnabled = true;
        g.drawImage(landCanvas, maskDest[0], maskDest[1], maskDest[2], maskDest[3]);
      }

      // ---- shoreline: a dark edge under a bright line, so the boundary
      // reads against both the green and the blue
      g.lineWidth = 2.2;
      g.strokeStyle = 'rgba(2,14,22,0.45)';
      for (const p of coastPaths) g.stroke(p);
      g.lineWidth = 1;
      g.strokeStyle = COL.coast;
      for (const p of coastPaths) g.stroke(p);

      // ---- harbour furniture
      g.lineWidth = 0.9;
      g.strokeStyle = COL.harbour;
      for (const p of pierPaths) g.stroke(p);

      // ---- the course
      g.lineWidth = 1.5;
      g.setLineDash([3, 2.6]);
      g.strokeStyle = COL.route;
      g.stroke(course);
      g.setLineDash([]);

      const fz = course_end || FINISH_Z;
      const fx = X(TRACK[TRACK.length - 1][0]);
      g.strokeStyle = COL.route;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(fx - 7, Y(fz)); g.lineTo(fx + 7, Y(fz));
      g.stroke();

      if (beach) {
        g.fillStyle = COL.sand;
        g.beginPath(); g.arc(beach[0], beach[1], 2.6, 0, 6.283); g.fill();
      }
      if (bridge) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(bridge[0], bridge[1]); g.lineTo(bridge[2], bridge[3]); g.stroke();
      }
      for (const m of LANDMARKS) {
        if (m.name.indexOf('MINOU') < 0) continue;
        g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(X(m.x), Y(m.z), 2.4, 0, 6.283); g.fill();
        g.fillStyle = '#e2493a';
        g.beginPath(); g.arc(X(m.x), Y(m.z), 1.1, 0, 6.283); g.fill();
      }

      // ---- rider
      const px = X(x), py = Y(z);
      g.save();
      g.translate(px, py);
      g.rotate(-heading);
      g.fillStyle = COL.rider;
      g.strokeStyle = 'rgba(4,20,30,0.85)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(0, -5.4); g.lineTo(3.8, 4.4); g.lineTo(0, 2.2); g.lineTo(-3.8, 4.4);
      g.closePath(); g.fill(); g.stroke();
      g.restore();

      // ---- scale bar: 2 km
      const bar = 2000 * s;
      g.strokeStyle = 'rgba(255,255,255,0.6)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(PAD, ch - 4); g.lineTo(PAD + bar, ch - 4);
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.6)';
      g.font = '7px system-ui,sans-serif';
      g.fillText('2 km', PAD + bar + 3, ch - 2);
    },
  };
}
