"""Drive the installed preview through visible controls on a clean Android emulator."""
from pathlib import Path
from xml.etree import ElementTree
import re
import subprocess
import time

package = "dev.bluedragon.mobile.preview"
component = package + "/dev.bluedragon.companion.MobileActivity"


def adb(*args, timeout=60):
    return subprocess.run(["adb", *args], check=True, capture_output=True, timeout=timeout,
                          encoding="utf-8", errors="replace").stdout


def find(label, *, tap=False, limit=40):
    until = time.monotonic() + limit
    labels = []
    while time.monotonic() < until:
        time.sleep(.7)
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/dragon-screen.xml", timeout=10)
            tree = ElementTree.fromstring(adb("exec-out", "cat", "/sdcard/dragon-screen.xml"))
        except (ElementTree.ParseError, subprocess.SubprocessError):
            continue
        labels = []
        for el in tree.iter("node"):
            names = [el.get("text", ""), el.get("content-desc", "")]
            labels.extend(n for n in names if n)
            if not any(label == n.strip() for n in names):
                continue
            if tap:
                a, b, c, d = map(int, re.findall(r"\d+", el.get("bounds")))
                adb("shell", "input", "tap", str((a+c)//2), str((b+d)//2))
            print("Android UI passed", label, flush=True)
            return
    print("Visible labels", [n[:100] for n in labels[:35]])
    print(adb("logcat", "-d", "-t", "300", "AndroidRuntime:E", "chromium:E", "libc:F", "*:S")[-1900:])
    raise AssertionError("Missing " + label)


def launch():
    status=adb("shell", "am", "start", "-W", "-n", component)
    assert "Status: ok" in status, status


apk = Path("mobile/candidates/Blue-Dragon-Mobile-preview.apk")
assert "Success" in adb("install","-r",str(apk),timeout=120)
adb("shell","settings","put","system","font_scale","1.0")
adb("shell","wm","size","1080x2200")
adb("shell","wm","density","360")
adb("shell","svc","wifi","disable")
adb("shell","svc","data","disable")
try:
    launch()
    find("Open Studio",tap=True)
    find("Plan my day")
    find("Files",tap=True)
    find("Example",tap=True)
    find("Change set")
    find("Talk",tap=True)
    find("Start talking")
    find("Apps",tap=True)
    find("Connected apps")
    adb("shell","am","force-stop",package)
    launch()
    find("Talk to Dragon",tap=True)
    find("Personal assistant")
    print("Standalone restart and offline Studio passed without another application")
finally:
    adb("shell","svc","wifi","enable")
    adb("shell","svc","data","enable")
    adb("shell","wm","density","reset")
    adb("shell","wm","size","reset")
