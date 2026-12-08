"""Local preview server with automatic diary saving + rebuild + AES-256 re-encryption.

Usage:
    python scripts/serve.py          # serves site/ on http://127.0.0.1:8001
"""

import json
import subprocess
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE_DIR = ROOT / "site"
DIARY_MD = ROOT / "docs" / "self-talking" / "index.md"
PORT = 8001


def prepend_diary_entry(date_str: str, mood: str, body: str) -> None:
    date_str = date_str.strip()
    mood = mood.strip()
    body = body.strip()
    if not date_str or not body:
        raise ValueError("date and body are required")

    header = f"## {date_str}" + (f" | {mood}" if mood else "")
    entry = f"{header}\n\n{body}\n"

    src = DIARY_MD.read_text(encoding="utf-8") if DIARY_MD.exists() else "# Self-talking\n"
    lines = src.splitlines(keepends=True)
    if lines and lines[0].lstrip().startswith("# "):
        head = lines[0].rstrip("\r\n")
        rest = "".join(lines[1:]).lstrip("\r\n")
        new_src = f"{head}\n\n{entry}\n{rest}" if rest else f"{head}\n\n{entry}"
    else:
        rest = src.lstrip("\r\n")
        new_src = f"# Self-talking\n\n{entry}\n{rest}" if rest else f"# Self-talking\n\n{entry}"

    DIARY_MD.write_text(new_src, encoding="utf-8", newline="\n")


def rebuild_and_encrypt() -> None:
    subprocess.run(
        [sys.executable, "-m", "zensical", "build", "-f", "mkdocs.yml"],
        cwd=str(ROOT),
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    subprocess.run(
        [sys.executable, str(ROOT / "scripts" / "encrypt_site.py")],
        cwd=str(ROOT),
        check=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )


class HesychosHandler(SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        # Prevent stale CSS/JS caching during local preview
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _send_json(self, code: int, data: dict) -> None:
        raw = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path.split("?")[0] == "/api/diary/status":
            self._send_json(200, {"ok": True, "mode": "local"})
            return
        super().do_GET()

    def do_POST(self) -> None:
        if self.path.split("?")[0] != "/api/diary":
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            prepend_diary_entry(
                str(payload.get("date", "")),
                str(payload.get("mood", "")),
                str(payload.get("body", "")),
            )
            rebuild_and_encrypt()
            self._send_json(200, {"ok": True})
        except Exception as e:
            self._send_json(400, {"ok": False, "error": str(e)})


def main() -> None:
    handler = partial(HesychosHandler, directory=str(SITE_DIR))
    server = ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    print(f"Serving Hesychos on http://127.0.0.1:{PORT} (local diary auto-save enabled)")
    server.serve_forever()


if __name__ == "__main__":
    main()
