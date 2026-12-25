# Working on plyst

plyst is an Electron app in TypeScript, one code base for Windows and macOS. Read [docs/decisions.md](docs/decisions.md) before changing what the app does.

## Layout

- `src/` the app. `npm run build` compiles it to `dist/`. `src/ui/solar/` is the AI view's solar system, plain JavaScript on three.js; `still.webp` beside it is its picture for computers that cannot draw it.
- `scripts/` build steps.
- `src/shared/i18n/` every text a person reads; `en.ts` is the source and the typecheck holds the others to it.
- `data/` which employers each country's search asks. Made by `node scripts/make-country-files.ts`. A line added by hand needs a person's check, and the script writes `data/` anew, so add it again after a run.
- `tests/` `*.test.ts` run on every change; `*.journey.ts` open the app.
- `.github/workflows/` the checks, the installers and the release.

## Checks

Run all of these before asking for a merge. CI runs them on Windows and macOS.

```sh
npm ci
npm test            # licences and notices, themes, formats, the text catalogue, the data file and backups
npm run typecheck
npm run dist:win    # or dist:mac; both check licences first
npm run test:window # opens the built window and uses it; CI runs it on Windows
npm run test:sun    # the solar system in the AI view; its own CI job, on Windows
npm run try:win     # or try:mac: installs or unpacks the built app and opens it
```

`npm run try:win` installs plyst for the current person and uninstalls it again, and runs the backups journey on the unpacked app. It refuses to run where plyst is already installed.

CI also scans the whole history for secrets with [gitleaks](https://github.com/gitleaks/gitleaks). The whole CI run has to stay within five minutes.

## Rules

- **Dependencies.** Every dependency needs an open licence that fits AGPL 3.0. `scripts/check-licences.ts` holds the allowed list; add a licence only after reading it. The Claude Agent SDK and OpenAI's Sign in with ChatGPT DevKit are never added.
- **Copied code, fonts and icons.** Keep the copyright line in each copied file and add its terms to `NOTICE`. Names and logos of other projects are not copied.
- **Nothing private.** This repository is public. No keys, tokens, personal data or real job applications, in files or in history.
- **Version.** `package.json` holds it. Which version adds what is in the decisions page.
- **Releases.** Only the owner approves them. Never publish a release or push a `v*` tag as part of a change.
- **Commits.** `type(scope): summary` or `type: summary`, with `feat`, `fix`, `chore`, `test`, `refactor`, `docs` or `perf`. No credit lines for tools or AI.
