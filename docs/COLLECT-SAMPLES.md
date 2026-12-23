# Collecting API samples

The script records which fields the installed Pulse and Uptime Kuma return. It replaces names, addresses and numbers with placeholders, and it only reads. Nothing is installed.

1. In Pulse create an API token with the `monitoring:read` scope only.
2. In Uptime Kuma create an API key: Settings, API Keys. It only opens the metrics page.
3. On the machine that runs both containers:

```bash
curl -fsSLO https://raw.githubusercontent.com/mmzlopasa/vMon/main/scripts/collect_api_samples.py
ip() { sudo docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$(sudo docker compose ps -q "$1")" | awk '{print $1}'; }
python3 collect_api_samples.py --pulse "http://$(ip pulse):7655" --kuma "http://$(ip uptime-kuma):3001"
```

Run it from the folder with `docker-compose.yml`. Read `vmon-samples.json` before sharing it.
