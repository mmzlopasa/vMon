# Decisions

**The repository is public, so nothing about the real installation goes in.** No machine names, addresses, domains, screenshots or logs. Real settings live in `.env` on the server.

**The API stays demo only until phase 2.** The gateway refuses to start with a real source while device authentication does not exist.

**Silence is `unknown`.** A source that fails or hangs makes the overall status unknown. The app maps every status it does not recognise to unknown too.

**Demo builds use a public debug key and their own app id.** That lets one demo install over the last. Builds with real access will be signed with a private key kept in GitHub Secrets.

**One contract file, tested from both sides.** The gateway validates `contract/examples/state.json` and the app parses it.

**No ktlint or detekt yet.** Android lint, unit tests and rendered screenshots run in CI. A style tool is added once it supports the current Kotlin version.

**Hilt, Room and SQLite wait for the phase that needs them.**
