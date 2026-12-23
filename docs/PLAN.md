# vMon plan

The goal: thirty days without opening a monitoring dashboard or a chat app to notice or handle an everyday problem.

The app talks only to the gateway. The gateway reads Pulse and Uptime Kuma, keeps history and sends push messages. Tokens for those systems stay on the gateway.

| Phase | Result | Done when |
| --- | --- | --- |
| 0. Foundation | Structure, CI, contract, demo app | CI builds the APK and the Docker image |
| 1. Gateway | Pulse and Kuma, SQLite history, WebSocket | A stopped source shows as unknown, never as healthy |
| 2. Pairing and overview | QR pairing, fingerprint, Home, Servers, Sites, offline view | A phone on mobile data sees everything, a revoked phone sees nothing |
| 3. Notifications | FCM, severity levels, acknowledge, repeat, grouping by cause, fallback | A critical test alert reaches a phone that has been idle for 30 minutes |
| 4. Detail | Charts, storage, pools, backups, history, widgets | Five random values match the sources |
| 5. Managing the monitoring | Create and edit monitors, thresholds, mute | A monitor made in the app appears in Kuma and the other way round |
| 6. Machine actions | Start, shutdown, reboot, backup, audit log | Works on a test machine, and the gateway itself refuses forbidden actions |
| 7. Hosting | Read-only control panel overview | A stopped service is visible and raises an alert |
| 8. Release 1.0 | In-app updates, accessibility, performance | Thirty days as described above |

Not planned: consoles, deleting machines, or any action on the hypervisor host itself.
