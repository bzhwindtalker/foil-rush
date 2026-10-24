// minimap.js — local chart around the rider, on the surveyed coastline.
//
// A 21 km course drawn in a 60 px widget is 150 m per pixel: the Goulet closes
// to two pixels and the map reads as noise. So the widget is a LOCAL window,
// 2.6 km x 5.1 km around the rider (about 43 m per pixel), with the course
// dashed through it, the landmarks marked, and a progress bar at the bottom.
// Land comes from the baked mask, so it is one solid colour and never drifts
// from where the physics says the shore is.
import { COAST, TRACK, LANDMARKS, MASK, FINISH_Z, BRIDGE, BEACH, PIERS } from './geo.js';

const WIN_W = 2600;          // metres across the widget
const PAD = 2;

export function makeMinimap(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = parseFloat(getComputedStyle(canvas).width) || 70;
  const ch = parseFloat(getComputedStyle(canvas).height) || 132;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);

  const WIN_H = WIN_W * (ch - PAD * 2) / (cw - PAD * 2);
  const scale = (cw - PAD * 2) / WIN_W;      // px per metre

  // land raster, ready to blit
  const landCanvas = (() => {
    if (!MASK) return null;
    const bin = atob(MASK.bits);
    const c = document.createElement('canvas');
    c.width = MASK.w; c.height = MASK.h;
    const cg = c.getContext('2d');
    const img = cg.createImageData(MASK.w, MASK.h);
    for (let j = 0; j < MASK.h; j++) {
      const src = MASK.h - 1 - j;            // mask row 0 is the START (low z)
      for (let i = 0; i < MASK.w; i++) {
        const k = src * MASK.w + i;
        const on = (bin.charCodeAt(k >> 3) >> (7 - (k & 7))) & 1;
        const o = (j * MASK.w + i) * 4;
        img.data[o] = 0x6f; img.data[o + 1] = 0x8f; img.data[o + 2] = 0x63;
        img.data[o + 3] = on ? 255 : 0;
      }
    }
    cg.putImageData(img, 0, 0);
    return c;
  })();

  let lastX = 1e9, lastZ = 1e9, lastT = -9;

  return {
    draw(x, z, heading, t, course_end) {
      if (Math.abs(x - lastX) < 2 && Math.abs(z - lastZ) < 2 && t - lastT < 0.25) return;
      lastX = x; lastZ = z; lastT = t;

      const x0 = x - WIN_W / 2, z0 = z - WIN_H / 2;
      const X = (wx) => PAD + (wx - x0) * scale;
      const Y = (wz) => ch - PAD - (wz - z0) * scale;

      g.fillStyle = '#0a2a3d';
      g.fillRect(0, 0, cw, ch);

      // ---- land from the mask, one blit
      if (landCanvas) {
        const sx = (x0 - MASK.x0) / MASK.dx;
        const sy = (MASK.z0 + MASK.h * MASK.dz - (z0 + WIN_H)) / MASK.dz;
        const sw = WIN_W / MASK.dx, sh = WIN_H / MASK.dz;
        g.imageSmoothingEnabled = true;
        g.drawImage(landCanvas, sx, sy, sw, sh, PAD, PAD, cw - PAD * 2, ch - PAD * 2);
      }

      // ---- surveyed shoreline, crisp at any scale
      for (const line of COAST) {
        let pen = false;
        g.beginPath();
        for (let i = 0; i < line.length; i += 2) {
          const px = X(line[i]), py = Y(line[i + 1]);
          if (px < -40 || px > cw + 40 || py < -40 || py > ch + 40) { pen = false; continue; }
          if (!pen) { g.moveTo(px, py); pen = true; } else g.lineTo(px, py);
        }
        g.lineWidth = 1;
        g.strokeStyle = 'rgba(223,242,248,0.9)';
        g.stroke();
      }

      // ---- harbour arms
      g.lineWidth = 0.8;
      g.strokeStyle = 'rgba(207,216,200,0.75)';
      for (const l of PIERS) {
        if (l.length < 4) continue;
        g.beginPath();
        for (let i = 0; i < l.length; i += 2) {
          const px = X(l[i]), py = Y(l[i + 1]);
          if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
        }
        g.stroke();
      }

      // ---- the course
      g.beginPath();
      let pen2 = false;
      for (let i = 0; i < TRACK.length; i++) {
        const px = X(TRACK[i][0]), py = Y(TRACK[i][1]);
        if (px < -20 || px > cw + 20 || py < -20 || py > ch + 20) { pen2 = false; continue; }
        if (!pen2) { g.moveTo(px, py); pen2 = true; } else g.lineTo(px, py);
      }
      g.setLineDash([3, 2.5]);
      g.lineWidth = 1.4;
      g.strokeStyle = '#ffd23f';
      g.stroke();
      g.setLineDash([]);

      // finish bar
      const fz = course_end || FINISH_Z;
      const fpy = Y(fz);
      if (fpy > -4 && fpy < ch + 4) {
        g.strokeStyle = '#ffd23f';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(PAD, fpy); g.lineTo(cw - PAD, fpy); g.stroke();
      }

      // ---- landmarks inside the window
      if (BEACH.length >= 4) {
        let bx = 0, bz = 0;
        for (let i = 0; i < BEACH.length; i += 2) { bx += BEACH[i]; bz += BEACH[i + 1]; }
        bx /= BEACH.length / 2; bz /= BEACH.length / 2;
        g.fillStyle = '#e6d3a6';
        g.beginPath(); g.arc(X(bx), Y(bz), 2.2, 0, 6.283); g.fill();
      }
      if (BRIDGE.length >= 4) {
        g.strokeStyle = '#ffffff';
        g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(X(BRIDGE[0]), Y(BRIDGE[1])); g.lineTo(X(BRIDGE[2]), Y(BRIDGE[3])); g.stroke();
      }
      for (const m of LANDMARKS) {
        if (m.name.indexOf('MINOU') < 0) continue;
        g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(X(m.x), Y(m.z), 2.4, 0, 6.283); g.fill();
        g.fillStyle = '#e2493a';
        g.beginPath(); g.arc(X(m.x), Y(m.z), 1.1, 0, 6.283); g.fill();
      }

      // ---- rider in the middle
      g.save();
      g.translate(cw / 2, ch / 2);
      g.rotate(-heading);
      g.fillStyle = '#7ef0b0';
      g.strokeStyle = 'rgba(4,20,30,0.9)';
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(0, -5.6); g.lineTo(4, 4.6); g.lineTo(0, 2.2); g.lineTo(-4, 4.6);
      g.closePath(); g.fill(); g.stroke();
      g.restore();

      // ---- course progress along the bottom edge
      const prog = Math.max(0, Math.min(1, z / (fz || 1)));
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(PAD, ch - 5, cw - PAD * 2, 3);
      g.fillStyle = '#ffd23f';
      g.fillRect(PAD, ch - 5, (cw - PAD * 2) * prog, 3);
    },
  };
}
