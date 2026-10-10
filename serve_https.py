import http.server, ssl, os
os.chdir('/home/firm/foil-rush')
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain('/tmp/foil.crt', '/tmp/foil.key')
httpd = http.server.HTTPServer(('0.0.0.0', 8443), http.server.SimpleHTTPRequestHandler)
httpd.socket = ctx.wrap_socket(httpd.socket)
print('HTTPS serving on 0.0.0.0:8443')
httpd.serve_forever()
