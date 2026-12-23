# vMon

Android app that keeps an eye on a homelab: servers, sites, storage, backups and alerts in one place. Made by SCYDE.

**Status:** phase 2. The app pairs with your own gateway and shows live status. Notifications come next.

| Folder | What it holds |
| --- | --- |
| `app/` | Android app, Kotlin and Jetpack Compose |
| `gateway/` | Small server that merges the sources into one API |
| `contract/` | Example answer that both sides are tested against |
| `scripts/` | Records the shape of the upstream APIs, makes the signing key |
| `docs/` | Plan, status, decisions and [setup](docs/SETUP.md) |

Demo APKs are on the [Releases](https://github.com/mmzlopasa/vMon/releases) page.

Run the gateway locally:

```bash
cd gateway && npm ci && VMON_MODE=mock npm run dev
```
