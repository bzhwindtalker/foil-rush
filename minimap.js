// minimap.js — the course on the surveyed coastline: goulet, rade, Moulin Blanc.
//
// Vertical strip map, start at the bottom, finish at the top, one scale for both
// axes so the shapes are true. Coast in steel blue, the course dashed amber, the
// landmarks marked, the rider a heading arrow.
import { COAST, TRACK, LANDMARKS, FINISH_Z, BRIDGE, BEACH, PIERS } from './geo.js';

const PAD = 6;

export function makeMinimap(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = parseFloat(getComputedStyle(canvas).width) || 70;
  const ch = parseFloat(getComputedStyle(canvas).height) || 150;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);

  // one scale for x and z: the course is 20 km, the map is ~140 px tall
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

  // pre-digest the geometry once
  const coast = COAST.map((l) => {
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
  const beach = BEACH.length >= 4 ? (() => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < BEACH.length; i += 2) {
      x0 = Math.min(x0, BEACH[i]); x1 = Math.max(x1, BEACH[i]);
      z0 = Math.min(z0, BEACH[i + 1]); z1 = Math.max(z1, BEACH[i + 1]);
    }
    return [X((x0 + x1) / 2), Y((z0 + z1) / 2)];
  })() : null;

  let lastX = 1e9, lastZ = 1e9, lastT = -9;

  return {
    draw(x, z, heading, t, course_end) {
      if (Math.abs(x - lastX) < 3 && Math.abs(z - lastZ) < 3 && t - lastT < 0.3) return;
      lastX = x; lastZ = z; lastT = t;

      g.clearRect(0, 0, cw, ch);
      // sea
      g.fillStyle = 'rgba(6,22,34,0.62)';
      g.fillRect(0, 0, cw, ch);
      // land: draw the coast line, then a translucent band on the land side
      g.lineWidth = 1.1;
      g.strokeStyle = 'rgba(150,196,214,0.85)';
      for (const p of coast) g.stroke(p);
      g.lineWidth = 2.6;
      g.strokeStyle = 'rgba(120,150,130,0.35)';
      for (const p of coast) g.stroke(p);
      // harbour arms
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(190,214,226,0.55)';
      for (const p of pierPaths) g.stroke(p);
      // the course
      g.lineWidth = 1.4;
      g.setLineDash([3, 3]);
      g.strokeStyle = 'rgba(255,210,63,0.75)';
      g.stroke(course);
      g.setLineDash([]);

      // finish line and start dot
      const fz = course_end || FINISH_Z;
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 2;
      g.beginPath();
      const fx = X(TRACK[TRACK.length - 1][0]);
      g.moveTo(fx - 7, Y(fz)); g.lineTo(fx + 7, Y(fz));
      g.stroke();
      g.fillStyle = 'rgba(255,210,63,0.75)';
      g.beginPath(); g.arc(X(TRACK[0][0]), Y(0), 2.2, 0, 6.283); g.fill();

      // landmarks
      if (beach) {
        g.fillStyle = '#dccba4';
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

      // rider: a heading arrow
      const px = X(x), py = Y(z);
      g.save();
      g.translate(px, py);
      g.rotate(-heading);
      g.fillStyle = '#7ef0b0';
      g.beginPath();
      g.moveTo(0, -5.2); g.lineTo(3.6, 4.2); g.lineTo(0, 2.2); g.lineTo(-3.6, 4.2);
      g.closePath(); g.fill();
      g.restore();
      g.strokeStyle = 'rgba(126,240,176,0.45)';
      g.lineWidth = 1;
      g.beginPath(); g.arc(px, py, 6.5, 0, 6.283); g.stroke();

      // scale bar: 2 km
      const bar = 2000 * s;
      g.strokeStyle = 'rgba(255,255,255,0.55)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(PAD, ch - 4); g.lineTo(PAD + bar, ch - 4);
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.55)';
      g.font = '7px system-ui,sans-serif';
      g.fillText('2 km', PAD + bar + 3, ch - 2);
    },
  };
}
