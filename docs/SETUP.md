# Setting up the gateway and the first phone

Everything secret is typed by the owner into GitHub or the server.

## 1. Signing key

On any Linux machine with openssl:

```bash
curl -fsSLO https://raw.githubusercontent.com/mmzlopasa/vMon/main/scripts/make-signing-key.sh && sh make-signing-key.sh
```

Store the printed values as repository secrets with the same names: `VMON_KEYSTORE_PASSWORD` and `VMON_KEYSTORE_BASE64`. Keep `vmon-signing.p12` and the password somewhere safe. Without them the installed app can never be updated.

## 2. Cloudflare

1. Zero Trust, Access, Service credentials: create a service token.
2. Access, Applications: a self-hosted application for the address of the gateway, with one policy. Action *Service Auth*, include that service token. Do this before the next step, so the address is never open.
3. In the tunnel add a public hostname for that address, service `http://vmon-gateway:8080`.

## 3. Gateway

Add to `vmon.env` from [CHECK.md](CHECK.md), then fill in:

```
VMON_HOST=0.0.0.0
VMON_PUBLIC_URL=https://
VMON_ACCESS_CLIENT_ID=
VMON_ACCESS_CLIENT_SECRET=
```

Add to `docker-compose.yml`, on the same network as the tunnel, Pulse and Uptime Kuma. No `ports:`.

```yaml
  vmon-gateway:
    image: ghcr.io/mmzlopasa/vmon-gateway:edge
    container_name: vmon-gateway
    restart: unless-stopped
    env_file: vmon.env
    volumes:
      - vmon-data:/data
```

and under the top level `volumes:` the line `vmon-data:`.

## 4. Phone

```bash
sudo docker compose exec vmon-gateway node dist/pair.js
```

Scan the code in vMon. List phones with `node dist/manage-devices.js`, remove one with `node dist/manage-devices.js revoke <id>`.

## 5. Live CPU and running state

Optional. On the Proxmox server make a token with read only rights (role `PVEAuditor`) and add to `vmon.env`:

```
VMON_PROXMOX_URL=http://pve-proxy:8006
VMON_PROXMOX_TOKEN=user@realm!name=secret
```

## 6. Notifications

1. In the [Firebase console](https://console.firebase.google.com) create a project. The free Spark plan is enough, Analytics is not needed.
2. Add an Android app with the package name `dev.scyde.vmon` and download `google-services.json`. Skip the remaining steps of that wizard.
3. Project settings, Service accounts, Generate new private key. Save the file as `service-account.json`. It is a secret.
4. Put both files into a folder `firebase` next to `docker-compose.yml`. The gateway runs as user 1000, which has to be able to read them.
5. Add `VMON_FIREBASE_DIR=/firebase` to `vmon.env`, and to the `volumes` of `vmon-gateway` the line `- ./firebase:/firebase:ro`.
6. Restart the gateway, open the app and choose *Send test*.
