import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from collect_api_samples import metrics_shape, proxmox_samples, refusal, shape


class ShapeTest(unittest.TestCase):
    def test_no_private_value_survives(self):
        private = ["secret-host", "10.9.8.7", "me@example.com", "4242", "101", "pool-a/vm-7"]
        data = {
            "nodes": [
                {"name": "secret-host", "ip": "10.9.8.7", "status": "online", "load": 4242},
                {"name": "x", "status": "offline", "owner": "me@example.com"},
            ],
            "byId": {"101": {"path": "pool-a/vm-7"}, "102": {"path": "b"}},
        }
        out = json.dumps(shape(data))
        for value in private:
            self.assertNotIn(value, out)

    def test_keeps_status_words_and_optional_fields(self):
        out = shape([{"status": "online"}, {"status": "offline", "extra": None}])
        self.assertEqual(out, [{"status": {"<oneOf>": ["online", "offline"]}, "extra": None}])

    def test_metrics_keep_names_only(self):
        text = '# TYPE monitor_status gauge\nmonitor_status{monitor_name="Bank, \\"x\\"",monitor_url="https://a.b"} 1\n'
        self.assertEqual(
            metrics_shape(text),
            ["# TYPE monitor_status gauge", "monitor_status{monitor_name,monitor_url}"],
        )

    def test_names_who_refused_without_quoting_the_answer(self):
        self.assertEqual(refusal(403, {}, "error code: 1010"), "Cloudflare error 1010")
        page = {"CF-RAY": "x", "Content-Type": "text/html"}
        self.assertEqual(refusal(403, page, "<title>secret-host</title>"), "a page from Cloudflare")
        self.assertEqual(refusal(401, {}, ""), "the token was not accepted")

    def test_proxmox_hides_names_and_notices_changes(self):
        reads = []

        class Fake(BaseHTTPRequestHandler):
            def do_GET(self):
                reads.append(self.path)
                row = {"node": "secret-host", "name": "secret-vm", "status": "running", "cpu": 0.1}
                if self.path.endswith("/qemu"):
                    row["cpu"] += len(reads)
                known = self.headers["Authorization"] == "PVEAPIToken=a@pve!b=c"
                known = known and "Python" not in self.headers["User-Agent"]
                self.send_response(200 if known else 401)
                self.end_headers()
                self.wfile.write(json.dumps({"data": [row]}).encode())

            def log_message(self, *_args):
                pass

        server = HTTPServer(("127.0.0.1", 0), Fake)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            out = proxmox_samples(f"http://127.0.0.1:{server.server_port}", "a@pve!b=c")
        finally:
            server.shutdown()
            server.server_close()
        self.assertNotIn("secret", json.dumps(out))
        self.assertTrue(out["/nodes/<node>/qemu"]["changesWithin3Seconds"])
        self.assertFalse(out["/nodes/<node>/lxc"]["changesWithin3Seconds"])


if __name__ == "__main__":
    unittest.main()
