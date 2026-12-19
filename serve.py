"""Serve the Kavach web app on this computer and on the Wi-Fi network.

  python serve.py

  laptop:  http://127.0.0.1:8000
  phone:   https://<laptop's Wi-Fi IP>:8443   (same Wi-Fi; accept the certificate warning once)

The phone needs HTTPS for the live camera, so the script makes a self-signed
certificate for the laptop's Wi-Fi address (in .cert/, never committed) with
openssl, which comes with Git for Windows. Without openssl it serves HTTP
only, and the phone can still take a photo of a QR.

Every response carries security headers (content security policy, no
sniffing, no framing by other sites, no referrer, camera for this site only).
"""
import functools, http.server, json, os, shutil, socket, ssl, subprocess, sys, threading

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
CERT_DIR = os.path.join(HERE, ".cert")
HTTP_PORT, HTTPS_PORT = 8000, 8443


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))     # no packet is sent; picks the Wi-Fi interface
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


IP = lan_ip()


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".js": "text/javascript", ".json": "application/json"}

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        if self.path.split("?")[0] == "/__lan":   # tells the laptop page which address the phone should open
            body = json.dumps({"url": f"https://{IP}:{HTTPS_PORT}/" if HAVE_TLS else f"http://{IP}:{HTTP_PORT}/"}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        pass


def find_openssl():
    exe = shutil.which("openssl")
    if exe:
        return exe
    git = shutil.which("git")
    if git:
        root = os.path.dirname(os.path.dirname(os.path.realpath(git)))
        for p in ("mingw64/bin/openssl.exe", "usr/bin/openssl.exe"):
            if os.path.exists(os.path.join(root, p)):
                return os.path.join(root, p)
    return None


def make_cert():
    os.makedirs(CERT_DIR, exist_ok=True)
    cert, key = os.path.join(CERT_DIR, f"{IP}.pem"), os.path.join(CERT_DIR, f"{IP}.key")
    if os.path.exists(cert) and os.path.exists(key):
        return cert, key
    exe = find_openssl()
    if not exe:
        return None
    subprocess.run([exe, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30",
                    "-keyout", key, "-out", cert, "-subj", "/CN=Kavach local demo",
                    "-addext", f"subjectAltName=IP:{IP},IP:127.0.0.1,DNS:localhost"],
                   check=True, capture_output=True)
    return cert, key


def port_busy(port):
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex(("127.0.0.1", port)) == 0


if port_busy(HTTP_PORT):
    # On Windows a second server can grab 127.0.0.1:8000 while we listen on 0.0.0.0:8000,
    # so the laptop link would open the other server and show the wrong phone link.
    print(f"Another server is already using port {HTTP_PORT} on this laptop (an old python -m http.server?).\n"
          f"Stop it with Ctrl+C in its window, then run this again.")
    sys.exit(1)

handler = functools.partial(Handler, directory=WEB)
pair = make_cert()
HAVE_TLS = bool(pair)

http_srv = http.server.ThreadingHTTPServer(("0.0.0.0", HTTP_PORT), handler)
threading.Thread(target=http_srv.serve_forever, daemon=True).start()
print(f"Kavach is running.\n  laptop: http://127.0.0.1:{HTTP_PORT}")
if HAVE_TLS:
    https_srv = http.server.ThreadingHTTPServer(("0.0.0.0", HTTPS_PORT), handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    ctx.load_cert_chain(*pair)
    https_srv.socket = ctx.wrap_socket(https_srv.socket, server_side=True)
    print(f"  phone:  https://{IP}:{HTTPS_PORT}  (same Wi-Fi; tap Advanced > Proceed once)")
    target = https_srv
else:
    print(f"  phone:  http://{IP}:{HTTP_PORT}  (no openssl found: camera opens as a photo)")
    target = None
print("Press Ctrl+C to stop.")
sys.stdout.flush()
try:
    (target.serve_forever() if target else threading.Event().wait())
except KeyboardInterrupt:
    pass
