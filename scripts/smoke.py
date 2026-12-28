"""Uses the finished app on an emulator and fails when it crashes.

Usage: smoke.py app-release.apk
"""

import json
import re
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = "dev.scyde.vmon"
# Nothing listens there, so pairing must end with a clear message.
PAIRING = "vmon://pair?url=https://127.0.0.1&code=smoke"


def adb(*args):
    return subprocess.run(["adb", *args], capture_output=True, text=True, timeout=120).stdout


def check_alive(step):
    crash = adb("logcat", "-d", "-b", "crash")
    if APP in crash or not adb("shell", "pidof", APP).strip():
        print(crash)
        sys.exit(f"FAILED: the app crashed: {step}")
    print(f"ok: {step}")


def find(text, exact=True):
    """The middle of the element with this text, or None."""
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    try:
        root = ET.fromstring(adb("exec-out", "cat", "/sdcard/ui.xml"))
    except ET.ParseError:
        return None
    for node in root.iter("node"):
        shown = node.get("text", "")
        if shown == text or (not exact and text in shown):
            left, top, right, bottom = map(int, re.findall(r"\d+", node.get("bounds")))
            return str((left + right) // 2), str((top + bottom) // 2)
    return None


def wait_for(text, exact=True, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        place = find(text, exact)
        if place:
            return place
        time.sleep(1)
    print(adb("exec-out", "cat", "/sdcard/ui.xml"))
    print(adb("logcat", "-d", "-t", "200"))
    sys.exit(f"FAILED: '{text}' did not appear")


def tap(text):
    adb("shell", "input", "tap", *wait_for(text))


def launch():
    adb("shell", "am", "force-stop", APP)
    adb("logcat", "-c", "-b", "all")
    adb("shell", "am", "start", "-W", "-n", f"{APP}/.MainActivity")
    wait_for("Scan code")


def check_notification():
    """Hands the finished app an encrypted message the way Firebase would."""
    example = json.loads((ROOT / "contract/examples/push.json").read_text())
    firebase = {
        "projectId": "smoke-test",
        "senderId": "123456789012",
        "appId": "1:123456789012:android:0123456789abcdef",
        "apiKey": "AIza" + "0" * 35,
    }
    adb("root")
    subprocess.run(["adb", "wait-for-device"], check=True, timeout=60)
    adb("shell", "am", "force-stop", APP)
    folder = f"/data/data/{APP}/no_backup"
    owner = adb("shell", "stat", "-c", "%u:%g", f"/data/data/{APP}").strip()
    with tempfile.NamedTemporaryFile("w", suffix=".json") as file:
        json.dump({"firebase": firebase, "key": example["key"]}, file)
        file.flush()
        adb("shell", "mkdir", "-p", folder)
        adb("push", file.name, f"{folder}/push.json")
    adb("shell", "chown", "-R", owner, folder)
    adb("shell", "restorecon", "-R", folder)
    adb("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS")

    launch()
    check_alive("start with Firebase")
    log = adb("logcat", "-d")
    if "Firebase did not start" in log or "Could not instantiate" in log:
        print(log[-8000:])
        sys.exit("FAILED: Firebase did not start")
    adb(
        "shell",
        f"am broadcast -n {APP}/com.google.firebase.iid.FirebaseInstanceIdReceiver"
        " -a com.google.android.c2dm.intent.RECEIVE"
        f" --es from 123456789012 --es google.message_id smoke-1 --es d '{example['d']}'",
    )
    for _ in range(20):
        time.sleep(1)
        if example["message"]["title"] in adb("shell", "dumpsys", "notification", "--noredact"):
            check_alive("an encrypted notification is shown")
            return
    print(adb("logcat", "-d", "-t", "300"))
    sys.exit("FAILED: the notification was not shown")


def main(apk):
    subprocess.run(["adb", "install", "-r", apk], check=True, timeout=180)

    launch()
    check_alive("the app opens")
    tap("Scan code")
    time.sleep(10)
    check_alive("the scan button")

    launch()
    tap("Enter the code as text")
    tap("Pairing text")
    adb("shell", f"input text '{PAIRING}'")
    adb("shell", "input", "keyevent", "KEYCODE_BACK")  # Closes the keyboard.
    time.sleep(2)
    tap("Connect")
    wait_for("The gateway does not answer", exact=False)
    check_alive("pairing up to the network")

    check_notification()


if __name__ == "__main__":
    main(sys.argv[1])
