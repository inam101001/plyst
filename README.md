# plyst

A desktop app for Windows and macOS that helps with a job search, using your own AI subscription. No plyst account, no plyst server.

**Status: you can keep your applications in it, search for jobs and connect an AI.** Today plyst holds each application on a timeline with its ad, documents, notes, contacts and dates, reminds you before an interview or a closing date and after 10 days of silence, searches all of it and exports it as one file. Its AI view shows one card at a time for what needs you, takes your answer with a click or the keyboard, lets you write to your AI under a card or in the message box, shows and stops its work, and keeps your rules. Ask it for a small view, such as answers by country: the AI writes it, plyst runs it shut off from the network and your files, and you can keep it as a tab, rename, hide or delete it. At the first start it asks which AI you have: Claude, ChatGPT, Google or Grok, through your own subscription or, except for Google, a paid key of your own; you can also start without one. It then reads a PDF or Word CV (with an AI) or LinkedIn’s data export, keeps only the facts you say yes to, and asks what to search for. It has settings for themes, for your AI, for the AI view’s music, for nine languages (eight of them AI-made drafts) and for backups: a backup folder, "Continue here" between computers and a password lock. Its Find jobs page lists job ads in the countries you choose, from an open daily job file and then employers’ job feeds and job pages, from public job services and, for Germany, from stellenonline.de, follows employers you name and reads a pasted link. It finds a job title under its other names, labels which languages an ad asks for, and hides at first, with the reason, the ads that do not fit you. A found job or a link goes on the timeline in one press. Its People page holds the contacts you add, from your own typing, LinkedIn’s connections file or an invitation, shows who could introduce you and why, says who is owed a thank-you or one reminder, and opens a short message in your mail program. On an application’s page it makes a CV and a letter for that job from your confirmed facts: your AI writes the sentences, or you write them yourself, and plyst saves them as PDF. In the test letters for 20 made-up people, Claude invented nothing. Google’s AI overstated two skills in one of its 20 letters. ChatGPT and Grok have not been through them yet. Small views have not been tried with ChatGPT, Google or Grok. The ChatGPT and Grok sign-ins have not been tried with paid accounts, connecting an AI has not been tried on a Mac, and the LinkedIn reader has not been tried on a real export. A scanned CV and the old Word .doc format are not read. Of a very long CV, plyst reads the first 30 PDF pages and at most 60,000 characters, and tells you so.

Claude requires Claude Code installed by the person. Anthropic's Agent SDK starts it with a separate account profile, so plyst never reads or changes the terminal's sign-in. ChatGPT and Grok need no program of their own: plyst signs in to them itself. Google needs Antigravity installed by the person.

Closing the window keeps plyst running as a small icon by the clock, so that reminders still arrive. Quit it from that icon. [docs/decisions.md](docs/decisions.md) says what it is going to do.

## Try a test build

Every change on `main` builds test installers. Open the latest run of [Checks and installers](https://github.com/inam101001/plyst/actions/workflows/ci.yml?query=branch%3Amain), then download `plyst-test-windows` or `plyst-test-mac` at the bottom of the page. GitHub asks you to sign in for that, and keeps the files for a limited time.

Test builds are for testing. There is no released version yet.

### Windows

Run the `.exe`. It installs for you alone and asks for no administrator rights. Because plyst has no paid signature, Windows may show "Windows protected your PC": press **More info**, then **Run anyway**. A computer with Smart App Control turned on blocks plyst.

To remove it, open Settings, Apps, Installed apps, and uninstall plyst. Your job search stays on the computer: to delete it too, delete the folder `%LOCALAPPDATA%\plyst`.

### macOS

Open the `.dmg` and drag plyst to Applications. It runs on Apple and Intel processors. macOS refuses the first start because plyst uses no Apple developer account: open **System Settings**, **Privacy & Security**, press **Open Anyway** and enter your password.

To remove it, drag plyst from Applications to the Bin. Your job search stays on the Mac: to delete it too, delete the folder `~/Library/Application Support/plyst`, and the item `plyst` in Keychain Access if you connected an AI.

## Build it yourself

You need [Node.js](https://nodejs.org) 24 or newer and Git.

```sh
git clone https://github.com/inam101001/plyst.git
cd plyst
npm ci
npm start          # open plyst from source
npm run dist:win   # on Windows: the .exe installer, in release/
npm run dist:mac   # on a Mac: the universal .dmg, in release/
```

## Licence

plyst is free software under the [GNU Affero General Public License, version 3](LICENSE), with a narrow additional permission for Anthropic's Claude Agent SDK 0.3.234 in [NOTICE](NOTICE). The SDK remains under its own terms; its optional bundled Claude Code executables are removed from the build. Other material from others stays under its own terms, also listed in [NOTICE](NOTICE). The licence gives no right to the name plyst.

## More

- [Contributing](CONTRIBUTING.md)
- [Reporting a security problem](SECURITY.md)
- [Product decisions](docs/decisions.md)
