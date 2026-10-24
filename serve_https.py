import http.server, ssl, os, sys
os.chdir(os.path.dirname(os.path.abspath(__file__)))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8443
KEY = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'foil.key')
CRT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'foil.crt')
LOG = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'client.log')
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()
    def do_POST(self):
        if self.path != "/report":
            self.send_response(404); self.end_headers(); return
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n)[:4000]
        with open(LOG, "ab") as f:
            f.write(__import__("time").strftime("%H:%M:%S ").encode() + body + b"\n")
        self.send_response(204); self.end_headers()
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(CRT, KEY)
# threaded: a TLS handshake must not block the parallel asset requests
httpd = http.server.ThreadingHTTPServer(('0.0.0.0', PORT), H)
httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
print(f'HTTPS serving on 0.0.0.0:{PORT}', flush=True)
httpd.serve_forever()
