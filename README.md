# vMon

Android app that keeps an eye on a homelab: servers, sites, storage, backups and alerts in one place. Made by SCYDE.

**Status:** phase 1. The gateway can read Pulse and Uptime Kuma. The app still shows invented demo data.

| Folder | What it holds |
| --- | --- |
| `app/` | Android app, Kotlin and Jetpack Compose |
| `gateway/` | Small server that merges the sources into one API |
| `contract/` | Example answer that both sides are tested against |
| `scripts/` | Helper that records the shape of the upstream APIs |
| `docs/` | Plan, status and decisions |

Demo APKs are on the [Releases](https://github.com/mmzlopasa/vMon/releases) page.

Run the gateway locally:

```bash
cd gateway && npm ci && VMON_MODE=mock npm run dev
```
