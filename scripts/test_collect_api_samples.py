import json
import unittest

from collect_api_samples import metrics_shape, shape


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


if __name__ == "__main__":
    unittest.main()
