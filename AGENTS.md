# Working on plyst

plyst is an Electron app in TypeScript, one code base for Windows and macOS. Read [docs/decisions.md](docs/decisions.md) before changing what the app does.

## Layout

- `src/` the app. `npm run build` compiles it to `dist/`. `src/ui/solar/` is the AI view's solar system, plain JavaScript on three.js; `still.webp` beside it is its picture for computers that cannot draw it.
- `scripts/` build steps.
- `site/` the download website: its texts in nine languages, legal pages and pictures. `npm run build:site` builds it.
- `src/shared/i18n/` every text a person reads; `en.ts` is the source and the typecheck holds the others to it. How they are written stands under Writing.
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
npm run test:ai     # the AI view and reading a CV, with a stand-in for Claude; their own CI job, on Windows
npm run test:views  # small views, with a stand-in for Claude; its own CI job, on Windows
npm run test:sun    # the solar system in the AI view; its own CI job, on Windows
npm run try:win     # or try:mac: installs or unpacks the built app and opens it
```

`npm run try:win` installs plyst for the current person and uninstalls it again, and runs the backups journey on the unpacked app. It refuses to run where plyst is already installed.

CI also scans the whole history for secrets with [gitleaks](https://github.com/gitleaks/gitleaks). The whole CI run has to stay within five minutes.

## Writing

- **Plain first.** Every text is short, friendly and correct, in easy words. No slang, idioms, puns or emoji. A button says what it does.
- **A little fun, in named places only.** The greeting of the first start, the sleeping sun, the AI view without cards or messages, the empty dashboard, a day with nothing to do, a running job search, an application sent and an interview today. Each has a `// fun:` note above it in `en.ts` with the fact and the friendly part. A new one needs the owner's yes.
- **How a fun line is built.** First the fact, then one short friendly sentence about plyst or the moment. Never about the person, an employer or a failure. At most two on one screen, and none on a day an application ended.
- **Always plain.** Buttons, reminders, rejections, errors, money, privacy, settings, cards, and everything plyst writes for an employer.
- **Errors** say what happened, what is safe and what to do. The computer's own wording stands only under "Details for getting help".
- **Settings.** A name is a noun or says the action. One short sentence follows only where the name does not show what changes, who gets data, what it costs or what cannot be undone.
- **Nine languages.** A change in `en.ts` changes all eight translations in the same pull request. A fun line is written anew from its note, not translated; where no natural line exists, the fact stands alone. German says du, Spanish tú, French vous, Portuguese você, Indonesian Anda, Hindi आप. Japanese and Arabic stay polite, as today. A text fits its place in every language, also in a window 480 pixels wide.
- **Not ours to change.** Words a company requires, a person's own words and job ads.

## Rules

- **Dependencies.** Every dependency needs an open licence that fits AGPL 3.0, except the fixed `@anthropic-ai/claude-agent-sdk` 0.3.234 covered by the narrow Section 7 permission in `NOTICE`. Read a licence before adding it. The SDK's optional bundled Claude Code binaries are removed on install and are never shipped; the person's installed Claude Code is the only client. OpenAI's Sign in with ChatGPT DevKit is never added.
- **Copied code, fonts and icons.** Keep the copyright line in each copied file and add its terms to `NOTICE`. Names and logos of other projects are not copied.
- **Nothing private.** This repository is public. No keys, tokens, personal data or real job applications, in files or in history.
- **Version.** `package.json` holds it. Which version adds what is in the decisions page.
- **Releases.** Only the owner approves them. Never publish a release or push a `v*` tag as part of a change.
- **Commits.** `type(scope): summary` or `type: summary`, with `feat`, `fix`, `chore`, `test`, `refactor`, `docs` or `perf`. No credit lines for tools or AI.
