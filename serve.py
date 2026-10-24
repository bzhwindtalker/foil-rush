#!/usr/bin/env python3
"""Simple static file server for foil-rush."""
import http.server, socketserver, os, sys
os.chdir(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), "client.log")
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def do_POST(self):
        # client-side diagnostics: index.html posts errors and boot facts here
        if self.path != "/report":
            self.send_response(404); self.end_headers(); return
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n)[:4000]
        with open(LOG, "ab") as f:
            f.write(__import__("time").strftime("%H:%M:%S ").encode() + body + b"\n")
        self.send_response(204); self.end_headers()
socketserver.TCPServer.allow_reuse_address = True
# threaded: the phone opens several parallel requests (three.module.js is 1.2 MB)
with http.server.ThreadingHTTPServer(("0.0.0.0", PORT), H) as httpd:
    print(f"serving on {PORT}", flush=True)
    httpd.serve_forever()
