"""Serve the production build and proxy occasional address searches."""
import argparse
import json
import os
import threading
import time
from collections import OrderedDict
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import Request, urlopen

PHOTON = os.environ.get("AWNING_GEOCODER", "https://photon.komoot.io/api/")
CACHE = OrderedDict()
LOCK = threading.Lock()
last_request = 0.0


class PlannerHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass  # Search queries can contain residential addresses.

    def json_response(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        global last_request
        target = urlsplit(self.path)
        if target.path != "/geocode":
            return super().do_GET()
        query = parse_qs(target.query).get("q", [""])[0].strip()
        if not 3 <= len(query) <= 200:
            return self.json_response(400, {"error": "Invalid search query"})
        key = query.casefold()
        with LOCK:
            data = CACHE.get(key)
            if data is not None:
                CACHE.move_to_end(key)
            elif time.monotonic() - last_request < 1:
                return self.json_response(429, {"error": "Please wait before searching again"})
            else:
                last_request = time.monotonic()
                request = Request(
                    PHOTON + "?" + urlencode({"q": query, "limit": 6}),
                    headers={"User-Agent": "Sunprint/1.0", "Accept": "application/json"},
                )
                try:
                    with urlopen(request, timeout=7) as response:
                        data = json.loads(response.read(250000))
                except (URLError, TimeoutError, ValueError):
                    return self.json_response(502, {"error": "Address search is unavailable"})
                CACHE[key] = data
                if len(CACHE) > 128:
                    CACHE.popitem(last=False)
        return self.json_response(200, data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--dist", type=Path, default=Path(__file__).resolve().parent / "dist")
    options = parser.parse_args()
    dist = options.dist.resolve()
    if not (dist / "index.html").is_file():
        parser.error("Build the app before starting the server")
    handler = partial(PlannerHandler, directory=str(dist))
    with ThreadingHTTPServer((options.bind, options.port), handler) as server:
        print(f"Serving Sunprint on {options.bind}:{options.port}", flush=True)
        server.serve_forever()
