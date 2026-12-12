"""Drive the installed preview through visible controls on a clean Android emulator."""
from pathlib import Path
from xml.etree import ElementTree
import re
import subprocess
import time
import sys

catalog = "--catalog" in sys.argv
package = "dev.bluedragon.mobile.catalog" if catalog else "dev.bluedragon.mobile.preview"
component = package + "/dev.bluedragon.companion.MobileActivity"


def adb(*args, timeout=60):
    return subprocess.run(["adb", *args], check=True, capture_output=True, timeout=timeout,
                          encoding="utf-8", errors="replace").stdout


def find(label, *, tap=False, limit=60, scroll=False):
    until = time.monotonic() + limit
    labels = []
    while time.monotonic() < until:
        time.sleep(.7)
        try:
            adb("shell", "uiautomator", "dump", "/sdcard/dragon-screen.xml", timeout=10)
            tree = ElementTree.fromstring(adb("exec-out", "cat", "/sdcard/dragon-screen.xml"))
        except (ElementTree.ParseError, subprocess.SubprocessError):
            continue
        # During cold boot the stock emulator launcher can block the foreground.
        # Never dismiss an ANR belonging to the application under test.
        nodes=list(tree.iter("node"))
        if any(n.get("text") in ("Quickstep isn't responding","Quickstep isn’t responding") for n in nodes):
            wait=next((n for n in nodes if n.get("text")=="Wait"),None)
            if wait is not None:
                a,b,c,d=map(int,re.findall(r"\d+",wait.get("bounds")))
                adb("shell","input","tap",str((a+c)//2),str((b+d)//2))
                print("Waiting for the emulator launcher to settle",flush=True)
                time.sleep(4)
            continue
        labels = []
        for el in nodes:
            names = [el.get("text", ""), el.get("content-desc", "")]
            labels.extend(n for n in names if n)
            if not any(label == n.strip() for n in names):
                continue
            if tap:
                a, b, c, d = map(int, re.findall(r"\d+", el.get("bounds")))
                if c-a < 10 or d-b < 10 or el.get("enabled")=="false":
                    continue
                adb("shell", "input", "tap", str((a+c)//2), str((b+d)//2))
            print("Android UI passed", label, flush=True)
            return
        if scroll:
            adb("shell","input","swipe","983","1770","983","1100","420")
    print("Visible labels", [n[:100] for n in labels[:35]])
    print(adb("logcat", "-d", "-t", "300", "AndroidRuntime:E", "chromium:E", "libc:F", "*:S")[-1900:])
    raise AssertionError("Missing " + label)


def launch():
    status=adb("shell", "am", "start", "-W", "-n", component)
    assert "Status: ok" in status, status


def capture(name):
    if not catalog:
        return
    # Catalog uses a fresh, offline emulator and has its own app ID and empty data.
    assert package.endswith(".catalog")
    time.sleep(.5)
    image = subprocess.check_output(["adb","exec-out","screencap","-p"], timeout=10)
    assert image.startswith(b"\x89PNG\r\n\x1a\n") and len(image) > 35000
    dest = Path("mobile/candidates/store/screenshots")
    dest.mkdir(parents=True,exist_ok=True)
    (dest/(name+".png")).write_bytes(image)


apk = Path("mobile/app/build/outputs/apk/catalog/app-catalog.apk" if catalog else "mobile/candidates/Blue-Dragon-Mobile-preview.apk")
assert adb("shell","getprop","ro.kernel.qemu").strip()=="1", "Disposable emulator required"
if not catalog:
    time.sleep(12)
assert "Success" in adb("install","-r",str(apk),timeout=120)
adb("shell","settings","put","system","font_scale","1.0")
adb("shell","wm","size","1080x1920" if catalog else "1080x2200")
adb("shell","wm","density","360")
adb("shell","svc","wifi","disable")
adb("shell","svc","data","disable")
try:
    time.sleep(5)
    launch()
    find("Open Studio",limit=85)
    capture("01-home")
    if catalog:
        for name in ("icon.png","feature.png"):
            image=subprocess.check_output(["adb","exec-out","run-as",package,"cat","files/"+name],timeout=10)
            assert image.startswith(b"\x89PNG\r\n\x1a\n") and len(image)>30000
            (Path("mobile/candidates/store")/name).write_bytes(image)
    find("Open Studio",tap=True)
    find("Plan my day")
    find("Files",tap=True)
    find("Example",tap=True)
    find("Change set")
    capture("02-code")
    if not catalog:
        find("Compare with disk",tap=True,scroll=True)
        find("Review and apply",tap=True,scroll=True)
        find("Approve once",tap=True)
        time.sleep(2)
        find("Files",tap=True)
        find("hello.py")
    find("Talk",tap=True)
    find("Start talking")
    capture("03-talk")
    find("Apps",tap=True)
    find("Connected apps")
    capture("04-apps")
    adb("shell","am","force-stop",package)
    launch()
    find("Talk to Dragon",tap=True)
    find("Personal assistant")
    if not catalog:
        find("Files",tap=True)
        find("hello.py",tap=True)
        find("Review edit",scroll=True)
        print("Approved new file survived a full process restart")
    print("Standalone restart and offline Studio passed without another application")
finally:
    adb("shell","am","force-stop",package)
    adb("shell","svc","wifi","enable")
    adb("shell","svc","data","enable")
    if catalog:
        adb("shell","wm","density","reset")
        adb("shell","wm","size","reset")
