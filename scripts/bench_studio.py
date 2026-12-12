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
            if self.path == "/api/embed":
                reply = json.dumps({"embeddings": [[0, 2], [3, 0], [0, 7]]}).encode()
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
            answer = call("studio",session=sid,op="person_chat",
                          data={"model":"example","messages":[{"role":"user","content":"مرحبا"}]})
            assert answer["text"] == "local fixture reply"
            assert "مرحبا" in received[-1][2]["prompt"] and "tools" not in received[-1][2]
            assert call("state")["rows"] == result["rows"]
            scores = call("studio", session=sid, op="person_similar",
                          data={"model":"embed","input":["plan","unrelated","agenda"]})
            assert scores["scores"] == [0, 1]
            assert received[-1] == ("/api/embed", None, {"model":"embed","truncate":False,
                                                         "input":["plan","unrelated","agenda"]})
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
                assert studio("person_apps")["offline"]
                rejected("studio", session=sid, op="person_link", data={"service":"gmail"})
                rejected("studio", session=sid, op="person_chat", data={"messages":[{"role":"tool","content":"x"}]})
                assert studio("preferences") == {"revision":0,"text":""}
                if not readonly:
                    studio("update_preferences",revision=0,text="أفضّل العربية")
                    assert studio("preferences")["revision"] == 1
                    rejected("studio",session=sid,op="update_preferences",data={"revision":0,"text":"stale"})
                passed("isolation")
                assert "demo.py" in studio("list")["files"]
                old = studio("read", path="demo.py")
                assert any(f["path"] == "demo.py" for f in studio("graph")["files"])
                assert studio("evidence")["checks"]["checks"] == []
                passed("index_and_evidence")
                review = studio("check_draft", path="demo.py", expected_sha256=old["sha256"],
                                content="def total():\n    return 1\n")
                assert not review["has_errors"] and review["added"] == ["total"]
                assert review["removed"] == ["sample"] and review["language"] == "Python"
                broken = studio("check_draft", path="demo.py", expected_sha256=old["sha256"],
                                content="def sample(:\n   return 2\n")
                assert broken["has_errors"] and not broken["had_errors"]
                for name, body in (("lib.rs","fn main() {}"),("lib.ts","const x: number = 3;"),
                                   ("lib.js","let x = 1;"), ("lib.tsx","const Demo = () => <div/>;")):
                    result = studio("check_draft",path=name,content=body,expected_sha256="absent")
                    assert not result["has_errors"] and not (root/name).exists()
                bad_json = studio("check_draft",path="data.json",content="{\n  !",expected_sha256="absent")
                assert bad_json["has_errors"] and bad_json["errors"][0]["line"] == 2
                assert file.read_text() == old["content"]
                passed("syntax_and_declaration_review_without_writes")
                if readonly:
                    for op in ("save", "checkpoint", "restore", "update_notes", "install",
                               "apply_set", "rollback_set", "update_agenda", "update_preferences"):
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
                assert studio("agenda") == {"revision":0,"items":[]}
                first = dict(id="1"*32, title="التوثيق", day="2027-01-16", time="", minutes=25,
                             priority=2, done=False, after="")
                second = dict(first, id="2"*32, title="Review", time="14:30", after=first["id"])
                board = {"revision":0, "items":[first, second]}
                assert studio("update_agenda", **board)["revision"] == 1
                rejected("studio", session=sid, op="update_agenda", data=board)
                for invalid in (dict(first, minutes=0), dict(first, time="25:30"),
                                dict(first, after=second["id"]), dict(first, day="2027-02-30")):
                    rejected("studio", session=sid, op="update_agenda",
                             data={"revision":1, "items":[invalid, second]})
                assert studio("agenda")["items"] == [first, second]
                passed("agenda_validation_revision_dependencies")
                file.write_bytes(old["content"].encode())
                note = root / "note.md"
                note.write_bytes(b"first\n")
                items = [dict(path="demo.py", expected_sha256=old["sha256"], content=new),
                         dict(path="note.md", expected_sha256=studio("read",path="note.md")["sha256"],
                              content="second\n")]
                preview = studio("preview_set",files=items)
                assert "note.md" in preview["diff"] and "demo.py" in preview["diff"]
                assert not preview["reviews"][0]["has_errors"] and preview["reviews"][1]["unsupported"]
                assert preview["workspace_writes"] == 0 and studio("change_history") == []
                request = dict(id=preview["id"],files=items)

                def confirm_change(op, data, approve=True, hook=None):
                    studio(op, **data)
                    grant = wait(lambda s: s["approval"] or not s["busy"])["approval"]
                    assert grant and "note.md" in grant["detail"] and "demo.py" in grant["detail"]
                    if hook:
                        hook()
                    call("approve", id=grant["id"], allow=approve)
                    return wait(lambda s: not s["busy"])["receipt"]

                studio("apply_set", id=preview["id"],files=[items[0],dict(items[1],content="changed")])
                assert wait(lambda s: not s["busy"])["receipt"]["error"]
                assert confirm_change("apply_set", request, False)["denied"]
                assert file.read_text() == old["content"] and note.read_bytes() == b"first\n"
                assert confirm_change("apply_set", request, hook=lambda: note.write_bytes(b"outside"))["error"]
                assert file.read_text() == old["content"] and note.read_bytes() == b"outside"
                note.write_bytes(b"first\n")
                assert confirm_change("apply_set", request)["state"] == "committed"
                assert file.read_text() == new and note.read_bytes() == b"second\n"
                record = studio("change_history")[0]
                assert record["paths"] == ["demo.py","note.md"] and record["id"] == preview["id"]
                undo = {"id":record["id"]}
                assert confirm_change("rollback_set",undo)["state"] == "rolled_back"
                assert file.read_text() == old["content"] and note.read_bytes() == b"first\n"
                assert studio("change_history")[0]["state"] == "rolled_back"
                studio("apply_set", **request)
                assert wait(lambda s: not s["busy"])["receipt"]["error"]
                passed("multi_file_deny_drift_commit_rollback_no_replay")
                return results
            finally:
                proc.terminate()
                proc.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    args = parser.parse_args()
    print(json.dumps({"cumulative_ms": [run(args.binary.resolve(), ro) for ro in (False, True)]}))
