# vMon

Android app that keeps an eye on a homelab: servers, sites, storage, backups and alerts in one place. Made by SCYDE.

**Status:** 1.0. Live status, charts, history, notifications, monitor management, machine actions, hosting overview and a widget.

| Folder | What it holds |
| --- | --- |
| `app/` | Android app, Kotlin and Jetpack Compose |
| `gateway/` | Small server that merges the sources into one API |
| `contract/` | Example answer that both sides are tested against |
| `scripts/` | Records the shape of the upstream APIs, makes the signing key |
| `docs/` | Plan, status, decisions and [setup](docs/SETUP.md) |

APKs, the real one and a demo, are on the [Releases](https://github.com/mmzlopasa/vMon/releases) page.

Run the gateway locally:

```bash
cd gateway && npm ci && VMON_MODE=mock npm run dev
```
