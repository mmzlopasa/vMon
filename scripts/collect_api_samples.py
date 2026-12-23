#!/usr/bin/env python3
"""Collects the SHAPE of the Pulse and Uptime Kuma API answers.

Read only: it sends nothing but GET requests. Real values never reach the output
file. Text becomes "<text>", numbers become 0, and keys that look like ids are
replaced too. Only a short list of status words is kept as is.

It runs on the machine that hosts Pulse and Uptime Kuma, needs Python 3 and no
extra packages. See docs/COLLECT-SAMPLES.md.
"""

import argparse
import base64
import getpass
import json
import re
import sys
import urllib.error
import urllib.request

PULSE_PATHS = [
    "/api/health",
    "/api/version",
    "/api/state",
    "/api/state/summary",
    "/api/alerts",
    "/api/alerts/active",
    "/api/alerts/config",
    "/api/charts",
]

# Values worth keeping: they describe the API, not the person who runs it.
KEEP = {
    "ok", "healthy", "unhealthy", "running", "stopped", "paused", "online", "offline",
    "degraded", "unavail", "faulted", "removed", "warning", "critical", "info", "error",
    "unknown", "pending", "active", "inactive", "qemu", "lxc", "vm", "ct", "node", "guest",
    "storage", "zfs", "zfspool", "lvmthin", "dir", "pbs", "raidz1", "raidz2", "mirror",
    "cpu", "memory", "disk", "powered-off", "http", "keyword", "ping", "port", "dns",
    "push", "group", "docker", "true", "false", "",
}
PLAIN_KEY = re.compile(r"^[A-Za-z_][A-Za-z_]{0,39}$")
LABEL = re.compile(r'(\w+)="(?:[^"\\]|\\.)*"')


def shape(value, depth=0):
    """Returns the structure of a JSON value without its contents."""
    if depth > 12:
        return "<deep>"
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            name = key if PLAIN_KEY.match(key) else "<id>"
            merged = shape(item, depth + 1)
            out[name] = merge(out[name], merged) if name in out else merged
        return out
    if isinstance(value, list):
        if not value:
            return []
        merged = shape(value[0], depth + 1)
        for item in value[1:]:
            merged = merge(merged, shape(item, depth + 1))
        return [merged]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, (int, float)):
        return 0 if isinstance(value, int) else 0.5
    if value.lower() in KEEP:
        return value
    if re.match(r"^\d{4}-\d\d-\d\dT", value):
        return "<timestamp>"
    return "<text>"


def merge(a, b):
    """Combines two shapes, so optional fields and all status words show up."""
    if isinstance(a, dict) and isinstance(b, dict):
        return {k: merge(a[k], b[k]) if k in a and k in b else a.get(k, b.get(k)) for k in {**a, **b}}
    if isinstance(a, list) and isinstance(b, list):
        return [merge(a[0], b[0])] if a and b else a or b
    if a == b:
        return a
    options = []
    for item in (a, b):
        for option in item["<oneOf>"] if isinstance(item, dict) and "<oneOf>" in item else [item]:
            if option not in options:
                options.append(option)
    return {"<oneOf>": options}


def metrics_shape(text):
    """Keeps metric names and label names from a Prometheus page, once each."""
    seen = []
    for line in text.splitlines():
        if line.startswith("# TYPE"):
            row = " ".join(line.split()[:4])
        elif line.startswith("#") or not line.strip():
            continue
        else:
            name = re.match(r"[A-Za-z_:][\w:]*", line)
            labels = LABEL.findall(line)
            row = f"{name.group(0) if name else '<metric>'}{{{','.join(labels)}}}"
        if row not in seen:
            seen.append(row)
    return seen


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect could carry the token to another host, so none is followed."""

    def redirect_request(self, *_args, **_kwargs):
        return None


def get(url, headers):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)
    try:
        with opener.open(urllib.request.Request(url, headers=headers), timeout=20) as reply:
            return reply.status, reply.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        return error.code, ""
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, ""


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--pulse", required=True, help="for example http://172.18.0.3:7655")
    parser.add_argument("--kuma", required=True, help="for example http://172.18.0.4:3001")
    parser.add_argument("--out", default="vmon-samples.json")
    args = parser.parse_args()

    pulse_token = getpass.getpass("Pulse API token (monitoring:read): ").strip()
    kuma_key = getpass.getpass("Uptime Kuma API key (Enter to skip): ").strip()
    result = {"pulse": {}, "kuma": {}}

    for path in PULSE_PATHS:
        status, body = get(args.pulse.rstrip("/") + path, {"X-API-Token": pulse_token})
        entry = {"status": status}
        try:
            entry["shape"] = shape(json.loads(body)) if body else None
        except ValueError:
            entry["shape"] = "<not json>"
        result["pulse"][path] = entry
        print(f"pulse {path}: {status}")

    if kuma_key:
        auth = base64.b64encode(f":{kuma_key}".encode()).decode()
        status, body = get(args.kuma.rstrip("/") + "/metrics", {"Authorization": f"Basic {auth}"})
        result["kuma"]["/metrics"] = {"status": status, "metrics": metrics_shape(body)}
        print(f"kuma /metrics: {status}")

    text = json.dumps(result, indent=1, ensure_ascii=False)
    if (pulse_token and pulse_token in text) or (kuma_key and kuma_key in text):
        sys.exit("A token ended up in the output. Nothing was saved.")
    with open(args.out, "w", encoding="utf-8") as file:
        file.write(text + "\n")
    print(f"Saved {args.out}")


if __name__ == "__main__":
    main()
