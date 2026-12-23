# Checking the gateway against the real sources

The check reads Pulse and Uptime Kuma once and prints counts. It opens no port, stores nothing and names no machine.

1. Next to the `docker-compose.yml` of the monitoring create `vmon.env`, readable only by you (`chmod 600 vmon.env`):

```
VMON_MODE=live
VMON_PULSE_URL=http://pulse:7655
VMON_PULSE_TOKEN=
VMON_KUMA_URL=http://uptime-kuma:3001
VMON_KUMA_KEY=
```

The token needs the `monitoring:read` scope only. The key comes from Settings, API Keys.

2. In the same folder:

```bash
net=$(sudo docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' "$(sudo docker compose ps -q pulse)" | awk '{print $1}')
sudo docker run --rm --pull always --env-file vmon.env --network "$net" ghcr.io/mmzlopasa/vmon-gateway:edge node dist/check.js
```
