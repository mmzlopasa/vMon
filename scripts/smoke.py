"""Uses the finished app on an emulator and fails when it crashes.

Usage: smoke.py app-release.apk
"""

import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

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


if __name__ == "__main__":
    main(sys.argv[1])
