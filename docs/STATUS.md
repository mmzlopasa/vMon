# Status

| Phase | State |
| --- | --- |
| 0. Foundation | Done |
| 1. Gateway | Done, confirmed with one [check](CHECK.md) against the real sources |
| 2. Pairing and overview | Done, confirmed on a real phone |
| 3. Notifications | Done, confirmed on a real phone |
| 4. Details | Done: charts, backups, storage and pool, history, widget |
| 5. Managing the monitoring | Done for monitors, acknowledging and muting. Thresholds stay in Pulse, see [DECISIONS.md](DECISIONS.md) |
| 6. Machine actions | Done, off until the owner adds a token |
| 7. Hosting | Done, read only, off until the owner adds a token |
| 8. Release 1.0 | Done: updates from the app, accessibility |

## Waiting for the owner

- The optional access in sections 7 to 9 of [SETUP.md](SETUP.md). `node dist/check.js` says for each part whether it works.

## Tested how

- Monitor management: against a real, empty Uptime Kuma on every CI run.
- Machine actions: only against a fake Proxmox, on purpose.
- Hosting: only against invented answers in the documented format of cPanel.
- Charts: against invented answers in the format of the Pulse source code.
- The finished app: start, scanner, pairing and an encrypted notification on an emulator. The pages behind pairing are tested before shrinking only.
