# Decisions

**The repository is public, so nothing about the real installation goes in.** No machine names, addresses, domains, screenshots or logs. Real settings live in `.env` on the server.

**The API stays demo only until phase 2.** The gateway refuses to start with a real source while device authentication does not exist.

**Silence is `unknown`.** A source that fails or hangs makes the overall status unknown. The app maps every status it does not recognise to unknown too.

**Demo builds use a public debug key and their own app id.** That lets one demo install over the last. Builds with real access will be signed with a private key kept in GitHub Secrets.

**One contract file, tested from both sides.** The gateway validates `contract/examples/state.json` and the app parses it.

**No ktlint or detekt yet.** Android lint, unit tests and rendered screenshots run in CI. A style tool is added once it supports the current Kotlin version.

**Hilt and Room wait for the phase that needs them.**

**Live mode can only be checked, not served.** `node dist/check.js` reads the real sources once, prints counts and opens no port. The server itself still refuses real sources until phase 2.

**Field names come from the samples, meanings from the upstream source.** The samples hide most values, so the resource types, health verdicts and percent units were confirmed in the Pulse 6.11.0 code, and the monitor states in Uptime Kuma's metric help text.

**Pulse judges, the gateway translates.** Status comes from Pulse's `health.verdict`. `stale` and anything unfamiliar become `unknown`. Pulse data older than five minutes counts as no answer.

**A silent source keeps its items on the list, marked unknown.** Its last alerts stay too, because a problem seen before the silence is still worth showing.

**An acknowledged critical alert counts as a warning.** It stays visible, but a new critical problem still changes the overall status.

**History stores changes of status only, for a year.** Pulse already keeps the numbers for charts. When a source goes silent that is one event, not one for each machine.

**SQLite comes from Node itself (`node:sqlite`).** No native package to build for the image.

**The stream sends the whole state after each check.** It is small, and the app never has to merge partial updates.
