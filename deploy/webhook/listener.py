#!/usr/bin/env python3
"""GitHub webhook listener that requests a deployment.

Listens on 127.0.0.1 (Caddy forwards /github-webhook to it). For a correctly signed
push to the deploy branch of this repository, it only writes a trigger file;
systemd (familytree-deploy.path) notices the change and runs deploy/deploy.sh.
The listener itself never runs commands.

Settings (environment, loaded from .env by the systemd unit):
  WEBHOOK_SECRET   secret set in the GitHub webhook (required, at least 16 characters)
  WEBHOOK_PORT     port on 127.0.0.1 (default 9002)
  DEPLOY_BRANCH    branch that triggers a deployment (default master)
  DEPLOY_REPO      expected "owner/name" of the repository (optional extra check)
  TRIGGER_FILE     file to write (default: .deploy-requested in the project folder)
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs

PROJECT_DIR = Path(__file__).resolve().parents[2]
SECRET = os.environ.get("WEBHOOK_SECRET", "").encode()
PORT = int(os.environ.get("WEBHOOK_PORT", "9002"))
BRANCH = os.environ.get("DEPLOY_BRANCH", "master")
REPO = os.environ.get("DEPLOY_REPO", "").strip()
TRIGGER_FILE = Path(os.environ.get("TRIGGER_FILE", PROJECT_DIR / ".deploy-requested"))
PATH = "/github-webhook"
MAX_BODY_BYTES = 5 * 1024 * 1024


def log(message: str) -> None:
    print(message, flush=True)


def signature_is_valid(body: bytes, header: str | None) -> bool:
    if not header or not header.startswith("sha256="):
        return False
    expected = "sha256=" + hmac.new(SECRET, body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header)


def parse_payload(body: bytes, content_type: str) -> dict:
    # GitHub sends JSON, or a form with the JSON in "payload", depending on the webhook setting.
    if content_type.startswith("application/x-www-form-urlencoded"):
        body = parse_qs(body.decode()).get("payload", [""])[0].encode()
    return json.loads(body)


class Handler(BaseHTTPRequestHandler):
    server_version = "familytree-webhook"
    sys_version = ""

    def reply(self, status: int, message: str) -> None:
        data = (message + "\n").encode()
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        self.reply(405, "Method not allowed")

    def do_POST(self) -> None:
        if self.path.split("?", 1)[0] != PATH:
            self.reply(404, "Not found")
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = -1
        if length < 0 or length > MAX_BODY_BYTES:
            self.reply(413, "Payload too large")
            return
        body = self.rfile.read(length)

        delivery = self.headers.get("X-GitHub-Delivery", "-")
        event = self.headers.get("X-GitHub-Event", "")

        if not signature_is_valid(body, self.headers.get("X-Hub-Signature-256")):
            log(f"Rejected delivery {delivery}: invalid signature")
            self.reply(401, "Invalid signature")
            return

        if event == "ping":
            log(f"Ping from GitHub (delivery {delivery})")
            self.reply(200, "pong")
            return
        if event != "push":
            self.reply(202, f"Ignored event: {event}")
            return

        try:
            payload = parse_payload(body, self.headers.get("Content-Type", ""))
        except (ValueError, UnicodeDecodeError):
            self.reply(400, "Invalid payload")
            return

        ref = payload.get("ref", "")
        repo = (payload.get("repository") or {}).get("full_name", "")
        if REPO and repo.lower() != REPO.lower():
            log(f"Ignored push to {repo} (expected {REPO}, delivery {delivery})")
            self.reply(202, "Ignored: other repository")
            return
        if ref != f"refs/heads/{BRANCH}" or payload.get("deleted"):
            self.reply(202, f"Ignored: {ref}")
            return

        commit = payload.get("after", "")
        TRIGGER_FILE.write_text(
            f"{datetime.now(timezone.utc).isoformat()} {commit} {delivery}\n", encoding="utf-8"
        )
        log(f"Deployment requested for {BRANCH} at {commit[:12]} (delivery {delivery})")
        self.reply(202, "Deployment requested")

    def log_message(self, format: str, *args) -> None:
        # Access lines go to the journal without the client details Caddy already logs.
        log(f"{self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")


def main() -> None:
    if len(SECRET) < 16:
        sys.exit("WEBHOOK_SECRET must be set to at least 16 characters (see .env.example).")
    server = HTTPServer(("127.0.0.1", PORT), Handler)
    log(f"Listening on 127.0.0.1:{PORT}{PATH}, deploying pushes to {BRANCH}; trigger file {TRIGGER_FILE}")
    server.serve_forever()


if __name__ == "__main__":
    main()
