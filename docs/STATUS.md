# Status

| Phase | State |
| --- | --- |
| 0. Foundation | Done |
| 1. Gateway | Done, confirmed with one [check](CHECK.md) against the real sources |
| 2. Pairing and overview | Done, confirmed on a real phone |
| 3. Notifications | Code done when its pull request is merged. Still to confirm on a real phone. Missing: acknowledging an alert from the phone |
| 4 to 8 | Not started |

## Waiting for the owner

- The Proxmox token in `vmon.env` and the Firebase project, sections 5 and 6 of [SETUP.md](SETUP.md).

## Not tested yet

- Live readings against the real Proxmox. Tests use invented data in the collected format.
- A notification through the real Firebase, and one on a phone that has been idle for 30 minutes.
