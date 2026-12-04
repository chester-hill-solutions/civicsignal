from datetime import datetime, timezone
from functools import partial
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, HTTPServer
import hmac
import http.client
from importlib import import_module
import json
from pathlib import Path
import re
import shutil
import sys
from threading import Thread
import time
from urllib.parse import urlsplit

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE / "scripts"))
notices = import_module("committee-notices")
from lib.parliament_intake import archive_inventory, replay_inventory, save_atomic

STORE = BASE / "runs"
PORT = 47314
HOST = "www.ourcommons.ca"
MAX_SOURCES = 350
BODY_LIMIT = 8 * 1024**2
TOTAL_LIMIT = 1024**3
COMMITTEES = {"ACVA": "30554", "AGRI": "30553"}
RUN_URL = re.compile(r"/runs/(\d{13})(?:/(manifest|release|objects/([0-9a-f]{64})))?")
INDEX = re.compile(r"/Committees/(?:en|fr)/(?:ACVA|AGRI)/(?:Work|Meetings)")
NOTICE = re.compile(r"/DocumentViewer/(?:en/45-1/(?:ACVA|AGRI)/meeting-\d+/notice|fr/45-1/(?:ACVA|AGRI)/reunion-\d+/avis-convocation)")
COLLECT = partial(notices.collect_notices, max_committees=2, staging_par14_directory=True)


def allowed_source(url):
    parsed = urlsplit(url)
    return parsed.scheme == "https" and parsed.netloc == HOST and not parsed.fragment and (
        url in notices.STAGING_DIRECTORY_URLS.values()
        or (INDEX.fullmatch(parsed.path) and parsed.query == "parl=45&session=1")
        or (NOTICE.fullmatch(parsed.path) and not parsed.query)
    )


def acquire(run, scheduled_time):
    start = time.monotonic()
    last_request = 0
    total_bytes = 0
    requested = set()
    state = {"state": "degraded", "scheduledTime": scheduled_time}

    def fetch(url):
        nonlocal last_request, total_bytes
        if (not allowed_source(url) or url in requested or len(requested) >= MAX_SOURCES
                or time.monotonic() - start >= 570):
            raise ValueError(f"Publisher scope or time budget exceeded at {url}")
        time.sleep(max(0, last_request + 0.6 - time.monotonic()))
        last_request = time.monotonic()
        requested.add(url)
        connection = http.client.HTTPSConnection(HOST, timeout=15)
        try:
            path = url.removeprefix(f"https://{HOST}")
            connection.request("GET", path, headers={
                "User-Agent": notices.UA, "Accept": "text/html,application/xhtml+xml",
            })
            response = connection.getresponse()
            if response.status != 200 or response.getheader("cf-mitigated") == "challenge":
                raise ValueError(f"Publisher response {response.status} at {url}")
            if not response.getheader("Content-Type", "").lower().startswith(("text/html", "application/xhtml+xml")):
                raise ValueError(f"Unexpected publisher content at {url}")
            body = response.read(BODY_LIMIT + 1)
        finally:
            connection.close()
        total_bytes += len(body)
        if (not body or len(body) > BODY_LIMIT or total_bytes > TOTAL_LIMIT
                or b"/cdn-cgi/challenge-platform/" in body):
            raise ValueError(f"Publisher body failed limits or integrity checks at {url}")
        return body

    try:
        manifest = run / "archive" / "latest.json"
        packet = archive_inventory(manifest, None, COLLECT, fetch)
        coverage = packet["coverage"]
        if (coverage["committeeIds"] != COMMITTEES or coverage["session"] != "45-1"
                or coverage["paired"] < 105 or coverage["unpaired"] != 0
                or coverage["noticesPerLanguage"] != {"en": coverage["paired"], "fr": coverage["paired"]}
                or coverage["workMeetingsIndexes"] != 8
                or len(packet["sources"]) != 10 + 2 * coverage["paired"]):
            raise ValueError("The bilingual ACVA/AGRI archive is incomplete")
        replay = replay_inventory(manifest, notices.COLLECTION, COLLECT, notices.byte_limit)
        state.update(state="complete", verification=replay)
    except (ValueError, KeyError, OSError, http.client.HTTPException) as error:
        state["reason"] = str(error)[:900]
    finally:
        state.update(houseAttempts=len(requested), publisherBytes=total_bytes)
        save_atomic(run / "state.json", state)
        print(json.dumps({"run": scheduled_time, "state": state["state"], "houseAttempts": len(requested)}), flush=True)


def read_state(run, scheduled_time):
    path = run / "state.json"
    if path.is_file():
        return json.loads(path.read_bytes())
    if run.is_dir():
        if time.time() - run.stat().st_mtime > 660:
            return {"state": "degraded", "reason": "Interrupted acquisition", "scheduledTime": scheduled_time}
        return {"state": "running", "scheduledTime": scheduled_time}
    return {"state": "absent", "scheduledTime": scheduled_time}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, code, body, content_type="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def document(self, code, value):
        self.reply(code, json.dumps(value).encode())

    def do_POST(self):
        self.handle_request_route()

    def do_GET(self):
        self.handle_request_route()

    def handle_request_route(self):
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), self.server.authorization):
            self.document(401, {})
            return
        if self.command == "GET" and self.path == "/health":
            self.document(200, {"service": "civicsignal-par14-notices", "session": "45-1"})
            return
        matched = RUN_URL.fullmatch(self.path)
        if not matched:
            self.document(404, {})
            return
        scheduled_time = int(matched[1])
        run = STORE / matched[1]
        action, digest = matched[2], matched[3]
        state = read_state(run, scheduled_time)
        if self.command == "POST" and not action:
            self.start_run(run, state, scheduled_time)
        elif self.command == "POST" and action == "release":
            if state["state"] != "complete":
                self.document(409, state)
                return
            archive = run / "archive"
            if archive.is_dir():
                shutil.rmtree(archive)
            self.document(200, {"released": True})
        elif self.command == "GET" and action is None:
            self.document(200 if state["state"] != "absent" else 404, state)
        elif self.command == "GET" and state["state"] == "complete":
            archive = run / "archive"
            path = archive / "latest.json" if action == "manifest" else (
                archive / "sources" / "objects" / digest[:2] / digest if digest else None
            )
            if path and path.is_file():
                self.reply(200, path.read_bytes(), "application/octet-stream")
            else:
                self.document(404, {})
        else:
            self.document(404, {})

    def start_run(self, run, state, scheduled_time):
        if state["state"] != "absent":
            self.document(200, state)
            return
        if not -30 <= time.time() - scheduled_time / 1000 <= 1200:
            self.document(409, {"reason": "Scheduled run outside the admission window"})
            return
        if any(thread.is_alive() for thread in self.server.acquisitions):
            self.document(409, {"reason": "An acquisition is already active"})
            return
        run.mkdir(mode=0o700, exist_ok=False)
        thread = Thread(target=acquire, args=(run, scheduled_time), daemon=True)
        self.server.acquisitions = [thread]
        thread.start()
        self.document(202, {"state": "running", "scheduledTime": scheduled_time})


class RelayServer(HTTPServer):
    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(25)
        return connection, address


def main():
    STORE.mkdir(mode=0o700, exist_ok=True)
    with RelayServer(("127.0.0.1", PORT), Handler) as server:
        server.authorization = b"Bearer " + (BASE / "relay-token").read_bytes().strip()
        server.acquisitions = []
        assert len(server.authorization) > 35
        server.serve_forever()


if __name__ == "__main__":
    main()
