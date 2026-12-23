# vMon

Android monitoring app by SCYDE. Read docs/PLAN.md and docs/STATUS.md first.

## Hard rules
- This repository is PUBLIC. Never commit machine names, addresses, domains, tokens, logs or screenshots of the real installation, not in tests or commit messages either.
- The app talks only to the gateway.
- A source that does not answer is `unknown`, never healthy.
- No real data without device authentication (phase 2).
- Never guess an upstream endpoint or field. Take it from the collected samples.
- No action on the hypervisor host, no forced stop, no deleting machines.
- Test actions only against a fake, never against real machines.

## How to work
- All work happens on GitHub and in cloud sessions. Nothing is installed on the owner's machines except the gateway container.
- One phase per branch and pull request. Merge when CI is green, then update docs/STATUS.md.
- Make technical decisions yourself and record them in docs/DECISIONS.md. Ask the owner only for sign-ins, secrets and phone tests.
- Secrets are typed by the owner into GitHub or the server, never into a chat.
- Speak Croatian with the owner. Code, comments and app text are in English.

## Checks
- Gateway: `cd gateway && npm run lint && npm run typecheck && npm test`
- Scripts: `python3 -m unittest discover -s scripts -p 'test_*.py'`
- Android builds only in CI: cloud sessions usually cannot reach Google's Maven repository. After UI changes look at the `screenshots` branch, which CI replaces on every run. It holds demo data only.
