# FOIL RUSH

A wing-foil racing game that runs in the browser. The water is the real Goulet de Brest, built from OpenStreetMap coastline, SRTM elevation and hand-tuned course waypoints. The ocean surface is a WebGPU (with WebGL fallback) wave simulation. Steering uses the phone tilt sensor or the keyboard.

## Run

```
python3 serve.py 8899
# then open http://127.0.0.1:8899/
```

WebGPU needs a secure context. For HTTPS on a phone:

```
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 \
  -subj "/CN=foil-rush" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -keyout foil.key -out foil.crt
python3 serve_https.py 8443
```

`foil.key` and `foil.crt` are not in git.

## Controls

- Keyboard: left/right arrows or A/D to steer, up/down to pump the wing.
- Phone: tilt to steer, tap and hold to pump. Add `?debug=1` to expose `window.__foil`.

## Files

- `app.js`: game loop, scoring, camera.
- `ocean.js`: wave and spray simulation.
- `waves.js`: wave spectrum and sampling.
- `rider.js`: board, foil and rider rig.
- `minimap.js`: local chart around the rider.
- `geo.js`: generated coastline, land mask, landmarks. Do not edit by hand.
- `coast.js`, `sky.js`, `current.png`: scenery assets.
- `tools_build_geo.py`: regenerates `geo.js` from OSM and SRTM data.

## Servers

- `serve.py`: plain HTTP, port argument, `no-store` cache headers, writes client reports to `client.log`.
- `serve_https.py`: same with TLS. It needs `foil.crt` and `foil.key`.

## Licence

Code: MIT. Map data: OpenStreetMap contributors (ODbL). Elevation: SRTM, public domain.
