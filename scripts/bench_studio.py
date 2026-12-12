"""Exercise the real Studio binary against synthetic local projects; no model required."""
import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import os
from pathlib import Path
import subprocess
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen


def local_generation(call, wait, sid):
    """Run a synthetic Ollama response only when this test owns the loopback port."""
    received = []

    class Fixture(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            received.append((self.path, self.headers.get("Authorization"), body))
            reply = json.dumps({"done": True, "response": "local fixture reply", "prompt_eval_count": 4,
                                "eval_count": 3, "eval_duration": 500_000_000}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(reply)))
            self.end_headers()
            self.wfile.write(reply)

        def log_message(self, *args):
            pass

    class LocalServer(HTTPServer):
        allow_reuse_address = False

    try:
        server = LocalServer(("127.0.0.1", 11434), Fixture)
    except OSError as error:
        if error.errno not in (48, 98, 10048):
            raise
        return "local_fixture_skipped_port_in_use"
    with server:
        worker = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        worker.start()
        try:
            call("local", session=sid, model="example:cloud", prompt="skip", pictures=[])
            assert wait(lambda s: not s["busy"])["receipt"]["error"]
            assert not received
            call("local", session=sid, model="example", prompt="hello", pictures=[])
            result = wait(lambda s: not s["busy"])
            assert result["rows"][-1] == ["Dragon", "local fixture reply"]
            receipt = result["receipt"]
            assert (receipt["input"], receipt["output"], receipt["tokens_per_second"]) == (4, 3, 6)
            assert received == [("/api/generate", None, {"model":"example", "prompt":"hello",
                                                        "stream":False, "images":[]})]
        finally:
            server.shutdown()
            worker.join(timeout=3)
    return "local_generation_and_metrics"


def run(binary, readonly=False):
    results = {}
    start = time.perf_counter()

    def passed(case):
        results[case] = round(1000 * (time.perf_counter() - start), 1)

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "project"
        root.mkdir()
        home = Path(tmp) / "state"
        file = root / "demo.py"
        file.write_bytes(b"def sample():\n    return 1\nsample()\n")
        env = dict(os.environ, BLUE_DRAGON_HOME=str(home), BLUE_DRAGON_BASE_URL="https://invalid.invalid")
        args = [str(binary), "--root", str(root)]
        if readonly:
            args.append("--read-only")
        args += ["studio", "--offline", "--no-open"]
        with subprocess.Popen(args, env=env, text=True, stdout=subprocess.PIPE, encoding="utf-8") as proc:
            try:
                assert "Blue Dragon GUI" in proc.stdout.readline()
                origin, key = proc.stdout.readline().strip().split("/#")
                assert origin.startswith("http://127.0.0.1:")

                def call(action, **kwargs):
                    body = json.dumps(dict(action=action, **kwargs)).encode()
                    headers = {"Origin": origin, "Authorization": "Bearer " + key}
                    with urlopen(Request(origin + "/api", body, headers), timeout=15) as reply:
                        return json.load(reply)

                def rejected(action, **kwargs):
                    try:
                        call(action, **kwargs)
                    except HTTPError as ex:
                        assert ex.code == 400
                        return
                    raise AssertionError("Expected a rejected request")

                state = call("state")
                sid = state["session"]
                assert state["studio"] and state["offline"] and state["read_only"] == readonly

                def studio(op, **data):
                    return call("studio", session=sid, op=op, data=data)

                def wait(predicate):
                    deadline = time.monotonic() + 8
                    while time.monotonic() < deadline:
                        result = call("state")
                        if predicate(result):
                            return result
                        time.sleep(.03)
                    raise AssertionError("Timed out waiting for editor or approval")

                rejected("send", session=sid, text="do not route to a hosted model")
                rejected("studio", session="stale", op="list")
                for path in ("../outside", ".env", ".git/config"):
                    rejected("studio", session=sid, op="read", data={"path":path})
                passed("isolation")
                assert "demo.py" in studio("list")["files"]
                old = studio("read", path="demo.py")
                assert any(f["path"] == "demo.py" for f in studio("graph")["files"])
                assert studio("evidence")["checks"]["checks"] == []
                passed("index_and_evidence")
                if readonly:
                    for op in ("save", "checkpoint", "restore", "update_notes", "install"):
                        rejected("studio", session=sid, op=op,
                                 data=dict(path="demo.py",name="documentation",revision=0,text="test"))
                    passed("read_only")
                    return results
                passed(local_generation(call, wait, sid))
                installed = studio("install", name="documentation")
                assert installed["active"] is False and "documentation" in studio("skills")["skills"]
                rejected("studio", session=sid, op="install", data={"name":"documentation"})
                for revision in range(30):
                    studio("update_notes", revision=revision, text=f"ملف {revision}")
                assert studio("notes")["text"] == "ملف 29"
                rejected("studio", session=sid, op="update_notes", data={"revision":0,"text":"stale"})
                passed("skills_and_30_note_revisions")
                v = studio("checkpoint", path="demo.py")
                new = old["content"].replace("return 1", "return 2")
                for allow in (False, True):
                    studio("save", path="demo.py", expected=old["sha256"], content=new)
                    approval = wait(lambda s: s["approval"])["approval"]
                    assert "return 2" in approval["detail"] and file.read_text() == old["content"]
                    call("approve", id=approval["id"], allow=allow)
                    wait(lambda s: not s["busy"])
                    assert file.read_text() == (new if allow else old["content"])
                    rejected("approve", id=approval["id"], allow=True)
                passed("approval_denial_and_replay")
                assert len(studio("history")) == 2
                assert "+    return 2" in studio("diff", id=v["id"])["patch"]
                studio("restore", id=v["id"], expected=old["sha256"])
                assert wait(lambda s: not s["busy"])["receipt"]["error"]
                assert file.read_text() == new
                studio("restore", id=v["id"], expected=studio("read",path="demo.py")["sha256"])
                grant = wait(lambda s: s["approval"])["approval"]
                call("approve", id=grant["id"], allow=True)
                wait(lambda s: not s["busy"])
                assert file.read_text() == old["content"]
                assert len(studio("history")) == 3
                passed("stale_guard_and_restore")
                studio("save", path="demo.py", expected=old["sha256"], content=new)
                grant = wait(lambda s: s["approval"])["approval"]
                file.write_bytes(b"# edited by someone else")
                call("approve", id=grant["id"], allow=True)
                assert wait(lambda s: not s["busy"])["receipt"]["error"]
                assert file.read_bytes() == b"# edited by someone else"
                assert len(studio("history")) == 3
                passed("concurrent_edit_during_approval")
                return results
            finally:
                proc.terminate()
                proc.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    args = parser.parse_args()
    print(json.dumps({"cumulative_ms": [run(args.binary.resolve(), ro) for ro in (False, True)]}))
