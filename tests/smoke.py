"""Smoke test for a running copy of the Kavach site.

  python tests/smoke.py                         # serves web/ on a spare port and checks it
  python tests/smoke.py https://your-site.app   # checks the hosted copy

Fetches every page and every file the pages, the manifest and the offline
cache ask for, and checks that each one loads, the data files parse, and the
app page has nothing the content security policy would block. Prints one line
per check and exits with 1 if anything fails. Needs only the Python standard
library.
"""
import functools, http.server, json, os, re, ssl, sys, threading, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "..", "web")
PAGES = ["", "index.html", "lab.html", "quality.html", "qr.html"]
failures = []


def check(ok, what):
    print(("  ok    " if ok else "  FAIL  ") + what)
    if not ok:
        failures.append(what)
    return ok


def get(base, path):
    url = urllib.parse.urljoin(base, path)
    req = urllib.request.Request(url, headers={"User-Agent": "kavach-smoke"})
    try:
        with urllib.request.urlopen(req, timeout=20, context=ssl.create_default_context()) as r:
            return r.status, r.read(), r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        return e.code, b"", ""
    except Exception as e:                      # DNS, TLS, timeout
        return str(e), b"", ""


def local_refs(html):
    """Files on this site that a page loads or links to."""
    refs = set()
    for m in re.finditer(r'(?:src|href)="([^"]+)"', html):
        u = m.group(1)
        if u.startswith(("#", "http:", "https:", "tel:", "mailto:", "data:", "./")) or "${" in u:
            continue
        refs.add(u.split("?")[0].split("#")[0])
    return refs


def run(base):
    if not base.endswith("/"):
        base += "/"
    print(f"Checking {base}\n")
    seen = {}

    print("Pages")
    for p in PAGES:
        status, body, ctype = get(base, p)
        if check(status == 200 and b"<html" in body.lower(), f"{p or '/'} loads ({status})"):
            seen[p] = body.decode("utf-8", "replace")

    print("\nFiles the pages use")
    files = set()
    for html in seen.values():
        files |= local_refs(html)
    sw_status, sw, _ = get(base, "sw.js")
    check(sw_status == 200 and b"VERSION" in sw, f"sw.js loads ({sw_status})")
    m = re.search(r"FILES\s*=\s*\[(.*?)\]", sw.decode("utf-8", "replace"), re.S)
    cache_list = re.findall(r'"([^"]+)"', m.group(1)) if m else []
    check(bool(cache_list), f"offline cache lists {len(cache_list)} files")
    files |= {f for f in cache_list if f != "./"}
    _, mf, _ = get(base, "manifest.webmanifest")
    try:
        manifest = json.loads(mf)
        files |= {i["src"] for i in manifest.get("icons", [])}
        check(manifest.get("start_url") == "./", "manifest parses, start_url is ./")
    except ValueError:
        check(False, "manifest.webmanifest parses")
    files |= {"model.json", "payee_model.json", "upi_db.json"}
    bodies = {}
    for f in sorted(files):
        status, body, ctype = get(base, f)
        if check(status == 200 and len(body) > 0, f"{f} ({status}, {len(body):,} bytes)"):
            bodies[f] = (body, ctype)

    print("\nData files")
    for f, keys in {"model.json": ["vocab", "idf", "scam", "type"],
                    "payee_model.json": ["trees", "init", "lr"],
                    "upi_db.json": ["accounts", "contacts"]}.items():
        try:
            data = json.loads(bodies[f][0])
            check(all(k in data for k in keys), f"{f} parses and has {', '.join(keys)}")
        except (KeyError, ValueError):
            check(False, f"{f} parses")
    js_types = [f for f in bodies if f.endswith(".js") and bodies[f][1] and "javascript" not in bodies[f][1]]
    check(not js_types, "scripts are served as JavaScript" + (f" (wrong: {', '.join(js_types)})" if js_types else ""))

    print("\nApp page and security policy")
    index = seen.get("index.html", "")
    check("Content-Security-Policy" in index, "index.html carries its security policy")
    check(not re.search(r"\sstyle=", index), "index.html has no inline style= attributes")
    check(not re.search(r"<script(?![^>]*\ssrc=)[^>]*>\s*\S", index), "index.html has no inline scripts")
    check(not re.search(r"\son[a-z]+=", index), "index.html has no inline event handlers")
    if base.startswith("https://") or "127.0.0.1" in base or "localhost" in base:
        check(True, "camera allowed (HTTPS or this computer)")
    else:
        check(False, "site is not HTTPS: the phone camera will not open")

    print()
    if failures:
        print(f"{len(failures)} check(s) failed:")
        for f in failures:
            print("  - " + f)
        return 1
    print("All smoke checks passed.")
    return 0


def serve_locally():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                          ".js": "text/javascript", ".webmanifest": "application/manifest+json"}

        def log_message(self, *a):
            pass

    handler = functools.partial(Quiet, directory=os.path.abspath(WEB))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/"


if __name__ == "__main__":
    if len(sys.argv) > 1:
        sys.exit(run(sys.argv[1]))
    httpd, url = serve_locally()
    try:
        sys.exit(run(url))
    finally:
        httpd.shutdown()
