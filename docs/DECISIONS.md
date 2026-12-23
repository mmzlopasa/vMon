# Decisions

**The repository is public, so nothing about the real installation goes in.** No machine names, addresses, domains, screenshots or logs. Real settings live in `.env` on the server.

**Everything needs a paired phone.** The gateway closes every address by default, also in mock mode. Only the health check, pairing and sign-in are open.

**Silence is `unknown`.** A source that fails or hangs makes the overall status unknown. The app maps every status it does not recognise to unknown too.

**Demo builds use a public debug key and their own app id.** That lets one demo install over the last. Builds with real access will be signed with a private key kept in GitHub Secrets.

**One contract file, tested from both sides.** The gateway validates `contract/examples/state.json` and the app parses it.

**No ktlint or detekt yet.** Android lint, unit tests and rendered screenshots run in CI. A style tool is added once it supports the current Kotlin version.

**Hilt and Room wait for the phase that needs them.**

**The check command prints counts.** `node dist/check.js` reads the real sources once and opens no port. With `--names` it also names what is not fine.

**Field names come from the samples, meanings from the upstream source.** The samples hide most values, so the resource types, health verdicts and percent units were confirmed in the Pulse 6.11.0 code, and the monitor states in Uptime Kuma's metric help text.

**Pulse judges, the gateway translates.** Status comes from Pulse's `health.verdict`. `stale` and anything unfamiliar become `unknown`. Pulse data older than five minutes counts as no answer.

**A silent source keeps its items on the list, marked unknown.** Its last alerts stay too, because a problem seen before the silence is still worth showing.

**One pool problem is one alert.** Pulse 6.11 attaches the only ZFS pool of a server to every storage on it, so one missing disk arrives once per storage. Alerts with the same type, pool and disk are merged. The storages themselves keep the status Pulse gives them.

**An acknowledged critical alert counts as a warning.** It stays visible, but a new critical problem still changes the overall status.

**History stores changes of status only, for a year.** Pulse already keeps the numbers for charts. When a source goes silent that is one event, not one for each machine.

**SQLite comes from Node itself (`node:sqlite`).** No native package to build for the image.

**The stream sends the whole state when it changes, and every 5 seconds as a sign of life.** It is small, and the app never has to merge partial updates.

**A phone signs in with a key from its own hardware.** Pairing sends the public half (P-256) with a one-time code. Signing in means signing a fresh challenge, `vmon-session-v1` plus the challenge, for a session of one hour. The gateway stores nothing that could be used to sign in.

**Revoking works at once.** Every request and every message on the stream checks the device. The app then removes everything it had stored. Only an answer from the gateway itself counts as revoked, a Cloudflare page never does.

**Pairing codes come only from the command line of the gateway.** There is no page that could be found from outside.

**The Cloudflare service token travels in the QR code.** It only opens the outer door. Without a paired key it shows nothing. Every phone has the same one, so replacing it means pairing again.

**Without a connection nothing keeps its old status.** The lists stay, marked unknown, with the time of the last update.

**Demo builds never connect. Real builds are signed with the private key.** Pull requests use a throwaway key, so signing is tested on every run.

**Google's code scanner reads the QR code.** It needs no camera permission. The text can be entered by hand too.

**The finished app is used on an emulator before it is published.** Unit tests run the app before shrinking, and build 11 crashed on the scan button only after it. `scripts/smoke.py` opens the scanner and goes through pairing up to the network.

**The gateway reads every 2 seconds while a phone is watching, otherwise every 15.** Each source has its own timer, so a slow one does not hold back the others.

**The app says how old the numbers are.** The age counts from when Pulse last heard from the server, not from when the phone received them. Pulse reads Proxmox every 10 seconds at best, and Uptime Kuma at the interval set for each monitor.
