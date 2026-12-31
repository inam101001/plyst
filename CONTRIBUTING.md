# Contributing

plyst is young: the base is in place and the features are being built. Open an issue before starting anything larger than a small fix, so that work is not done twice.

## Making a change

1. Fork the repository and make a branch.
2. Build and check it as [AGENTS.md](AGENTS.md) describes. That file is for people too.
3. Open a pull request against `main`. Say what changes for the person using plyst and how you checked it. Pull requests are squashed when merged.

## Test builds

Every change on `main` builds test installers, for testing only. Open the latest run of [Checks and installers](https://github.com/inam101001/plyst/actions/workflows/ci.yml?query=branch%3Amain), then take `plyst-test-windows` or `plyst-test-mac` at the bottom of the page. GitHub asks you to sign in for that, and keeps the files for a limited time.

A test build installs like a released one, and the warnings and the steps to remove it are the same. Until the website is online, those steps are in [site/text/en.ts](site/text/en.ts), under `windows`, `mac` and `remove`.

## The website

`site/` holds the download website's words and pictures. `npm run build:site` builds it into `site-dist/`. A release publishes it to GitHub Pages; the Impressum's details come from the repository variables `SITE_OPERATOR`, `SITE_ADDRESS` and `SITE_EMAIL`, so they are not in the code. The `github-pages` environment must also allow tags `v*` to deploy, as it first allows only the default branch and would refuse the publishing after a release.

## Licence of contributions

What you contribute is licensed under the [GNU AGPL 3.0](LICENSE), like the rest of plyst. Contribute only what you have the right to license this way, and say where copied material comes from.

## What does not fit

[docs/decisions.md](docs/decisions.md) lists what was decided. To change a decision, open an issue that says why.
