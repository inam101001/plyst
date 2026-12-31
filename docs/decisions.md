# Product decisions

This page says what plyst is meant to be and why, so that anyone building it works from the same picture. It describes the plan. Most of it is not built yet; the [README](../README.md) says what exists today.

When a decision changes, change this page in the same pull request.

## What plyst is

A desktop app that helps one person with their job search: it finds open jobs, shows which fit and why, helps write the CV and the letter, keeps every date, and opens the employer's form with everything ready.

- Each person uses their own AI subscription. There is no plyst account and no plyst server, and the people who make plyst receive no data.
- Everyone can use it, in any country. There is no limit by region.
- It is free and open source (AGPL 3.0). Money comes only from gifts and grants: a link to Ko-fi and to GitHub Sponsors, never a pop-up.

## Platforms and installing

- Windows and macOS, from one code base (Electron and TypeScript). No Linux version.
- Installers are offered only on plyst's own website, [inam101001.github.io/plyst](https://inam101001.github.io/plyst/), hosted on GitHub Pages. No Microsoft Store and no Apple developer programme.
- The download page shows both installers side by side and does not guess the visitor's system.
- Both systems get version 1.0 on the same day.

Without a paid signature, installing takes extra steps, and the website has to show them:

- **Windows** says it protected the computer: "More info", then "Run anyway". The warning can return with each new version. Where Smart App Control is on, Windows blocks plyst completely; the only way in is to turn that protection off.
- **macOS** refuses the first start: System Settings, Privacy & Security, "Open Anyway" twice, then an administrator's name and password. Macs with Apple processors start no unsigned program at all, so plyst is signed with a signature of its own.

A test of empty test copies without Apple's signature, not yet of plyst itself, showed that a Mac copy can replace itself with a new version after checking that version's own signature, and go back if it does not start; a new version downloaded by hand is refused again. Reminders appeared after one Allow, also after an update, on Apple processors; on Intel not every kind was seen. Where an account may not change Applications, plyst says that a new version is ready and opens the website.

## The four AIs

Claude, ChatGPT, Google and Grok, all four from version 1.0. "Start without an AI" is always offered.

| AI | How plyst reaches it | What limits a night search |
|---|---|---|
| Claude | Anthropic's Agent SDK starts the person's installed Claude Code in an account-specific profile | The person's plan limits, see below |
| ChatGPT | Codex's sign-in, run through the Pi library (MIT), with the five-hour and weekly limits read from ChatGPT | Codex's sign-in has no weekly share to set, so the limit for a night is still to be set with the night search |
| Google | Starts Google's own Antigravity program | 6% of the week for one night. Judging starts after the person opens plyst, until it is clear that Google allows planned runs |
| Grok | A device-code sign-in or a paid key, run through the Pi library; an account that xAI refuses there can use the person's Grok Build instead | At most 10 ads a night, and it stops at the first limit message |

- People sign in on the company's own page. plyst never sees a password.
- Before the first use, plyst names the company that will receive the CV. For Google it first says what Google's terms allow and what a breach costs, with links to the terms and the FAQ, and that staff may read what people send, and how to switch that off. Nothing is signed in before that.
- One AI is the main one. plyst asks before a second company gets the CV; a setting can change that.
- Disconnecting Claude runs Claude Code's sign-out in its dedicated `~/.claude-plyst-<account>` folder and removes only that folder; the terminal's own sign-in stays untouched. Antigravity and Grok Build keep their own sign-ins. The ChatGPT and Grok sign-ins that plyst made belong to it alone, so they are removed.
- On a Mac, the key that locks plyst's own sign-in and paid keys is kept in the Keychain through Apple's `security` program, which does not ask for the Mac password after each update. Other programs of the same person can read that key without asking.
- Screens say "your AI" wherever any of the four can be meant, and a document says which AI wrote it.
- plyst never shows a limit it cannot read.
- When an AI says its limit is reached, plyst keeps that over a restart and sends it nothing until the limit resets, a reading shows more left or the person presses Try again. An AI that refuses the account is paused until Try again, a new sign-in or another version of its program. plyst never changes to another AI by itself.
- ChatGPT is reached as Codex reaches it. OpenAI's documentation tells open-source apps to use their own sign-in instead, so OpenAI can end this way without notice. plyst names itself in each request. The library also marks job requests to ChatGPT with the originator `pi`, and the Grok sign-in with the referrer `pi`.
- The Claude Agent SDK is used at the fixed version 0.3.234 under the narrow AGPL section 7 permission in `NOTICE`; its optional bundled Claude Code executables are pruned on install. OpenAI's Sign in with ChatGPT DevKit (noncommercial licence) stays refused.
- These companies can change their rules without notice. An AI that stops being allowed is removed; the person's data and everything that needs no AI keep working.

Without an AI the job lists, the timeline, reminders, contacts, a hand-written CV with its PDF, and backups still work.

## Accounts, terms and Anthropic's rules

- Each person is responsible for their own AI account and for following its provider's terms. An AI can make mistakes, so every fact it writes has to be checked before anyone relies on it. The app shows no notice about this; the download website's terms are to say both.
- Anthropic's Agent SDK starts the unmodified Claude Code each person installed, with `pathToClaudeCodeExecutable` set to that program. Claude signs in on Anthropic's page inside plyst's account-specific profile; the terminal profile is never read, used or changed. plyst pays for and resells nothing.
- Claude Code signed in to a pay-per-use account works like a paid key. Anthropic bills each request. There is no plan limit, so no limit is read or shown.
- Claude Code starts with no settings sources, no user tools or MCP servers, and no ambient Claude or Anthropic credential variables. Access configured only in the terminal profile or its environment is not used.
- When Anthropic refuses an account, plyst pauses Claude: it sends nothing more until the person asks it to try again. Messages are kept, and plyst never changes to another AI by itself.

What Anthropic's pages said on 25 December 2026:

- [Claude Code's legal page](https://code.claude.com/docs/en/legal-and-compliance): a product that runs Claude Code needs the maker's agreement to the [Commercial Terms](https://www.anthropic.com/legal/commercial-terms). It must not modify the program, remove or restrict any of its sign-in methods, or pay for or resell its users' use. A person may sign in to the unmodified program with their own subscription.
- The same page: developers building products should use API keys. Anthropic does not permit them to offer Claude.ai sign-in in their own applications or to send requests through people's plan sign-ins on their behalf, and it may enforce this without notice.
- [The Agent SDK page](https://code.claude.com/docs/en/agent-sdk/overview): the same about offering Claude.ai sign-in, unless approved beforehand.
- The Commercial Terms, section D.3: users must be told not to rely on facts in an AI's answers without checking them.

These pages can be read as not allowing what plyst does with a person's subscription, and leaving settings unread can be read as restricting a sign-in method. The project's owner has accepted the risk that Anthropic blocks Claude in plyst. No approval was asked from Anthropic, and version 1.0 does not wait for one or for a separate acceptance of the terms.

## Finding jobs

- Each person chooses where plyst searches: one or more countries, the kind of job, and for remote jobs, which countries they must accept people from. Nothing is ticked in advance. There is no choice of the whole world: every country is in the list, and several are picked quickly.
- Each computer reads public job sources itself. There is no server in between.
- Sources are official job services (such as EURES, named as the source), employer systems that publish feeds (such as Greenhouse, Lever, Ashby, Workable, Recruitee, Personio, Teamtailor and Manatal), and employer job pages whose own rules let automatic readers in (such as SuccessFactors, Phenom, Gupy, Zoho Recruit, BambooHR, Breezy, JazzHR, Pinpoint, Keka, Beisen and Comeet). Canada's Job Bank is read through the feed it publishes, when Canada is chosen. Workday’s own pages are read only for employers the person follows.
- On a job page, plyst asks the site's robots file first and keeps to it, also to a wider spacing it asks for. HERP is not read: its terms forbid automatic collecting. Job Bank forbids automated devices to people who register an account there; plyst registers none and reads only the feed.
- An on-site or hybrid ad whose place cannot be read is listed with the mark "Place unclear" when the person follows its employer, or when its employer mostly hires in a chosen country. Beisen lists name no place, so no Beisen employer is in a country file, and the on-site ads of a followed one carry that mark.
- EURES is asked for the words of a title in the ad's title, once for each of its names, so that it brings the jobs searched for and not every ad that mentions a word of them. The words of its ads are read for the language. One question brings at most the newest 1,000 ads. Where there are more, and the person says they speak less German than B2, plyst also asks for those in Germany, Austria, Switzerland and Liechtenstein that name "Englisch" anywhere. A request is sent every ten seconds, as its robots file asks.
- A search for titles first looks in the open daily job file of [ats-scrapers](https://github.com/kalil0321/ats-scrapers) (`storage.stapply.ai`, one Parquet file for each employer system). It downloads parts only, at most 8 at a time: the countries, then the titles of a chosen country’s ads, then employer, place, link and date where a title fits. The parts are kept until their file changes, or until no search has used them for a day. Nothing about the search, the person or their CV is sent with these requests. The store sees that a computer downloads job data.
- Each fitting ad’s words are then read from the employer: through its feed, as for a followed employer, or from the ad’s own page, where most systems describe the job for search engines (schema.org `JobPosting`). A site is asked at most once a second for these ads, within its robots file. Workday, Oracle, Cornerstone and Amazon ads take their words from the file, and so does a page that describes no job. An ad's lines and points are kept apart, since each is read by itself. A page that answers “not found” is shown as closed, and so is an ad that the file listed and no longer does.
- On BambooHR, Phenom, SuccessFactors, Keka, Workday, Cornerstone and Eightfold each employer numbers its own ads, so plyst tells those ads apart by the employer's site and the number together. One ad that several sources carry, or that a group shows on the sites of two of its companies, is one row. It is left out when a rule of the person names either company.
- From the file plyst takes these systems beside the ones it reads itself: softgarden, join.com, b-ite, rexx, d.vinci, coveto, concludis, onlyfy, Eightfold, Amazon, Oracle Recruiting, Cornerstone and Workday. A system is added only after its rules were read. SmartRecruiters, Tesla, Avature and HERP shut programs out, and the file’s copy of arbeitsagentur.de is not used, since that site forbids automatic reading. EURES is asked directly.
- Where the file is missing or older than three days, plyst reads every employer of the country files itself. It does the same for one system whose file cannot be read, for “Any title” and for followed employers.
- With Germany chosen for on-site work, plyst also asks stellenonline.de, through the search it offers to programs (`https://www.stellenonline.de/mcp`, no account, no key, no AI). One call is made for each search and name searched, five seconds apart, for the newest ads; plyst asks no further page, and a refusal ends the asking. Each ad is credited to the site and linked. An ad that drops out of the newest is not marked closed for that. The site gives no words of an ad, and its robots file shuts `/job/` and `/api/`, so plyst never reads those pages: the words come from the employer's own feed where plyst finds the same job there, and otherwise the person pastes them. The site has no page of terms of use (25 December 2026); its pages for programs invite any program.
- A found job or a pasted link is kept as an application in one press, with its ad's words, employer, place and link. One that is already there is not added again.
- In every country a person can also paste a link, follow an employer, open a search on a local job site in their browser, or add their own free key for a job service.
- LinkedIn, Indeed, StepStone and Xing are never read. A source whose rules shut out automatic readers is not read.
- Each country is one text file in this repository (`data/countries/`, and `data/remote/` for remote jobs). A program makes and checks these files, and a person checks each line someone adds by hand. There is no file for China. An employer with a site for each region is listed with the one that holds all its jobs. plyst reads the newest files from the repository and keeps the ones it shipped with for when that fails.
- A typed job title also finds its other names, in English and in the languages of the chosen countries. plyst ships a name list for common jobs, checked by hand and based on ESCO. The person sees the names and can remove or add one. A question sent to a job service carries the title and up to eight of its other names.
- A name matches when the job's word is in the ad's title with its other words right before it. A more specific job wins: a payroll clerk is not listed for an accountant. From six letters a word may also end a longer one, so "Entwickler" finds "Softwareentwickler". One word that plyst has no names for is also found at the start or end of a longer word.
- Plain code, with or without an AI, reads from an ad's words which languages it asks for and how well, and the years it asks for. The row says German not needed, German not mentioned, German is a must or Language unclear (and the same for other languages), with the ad's own sentence. The language of the application is not one the job needs. A language listed under a heading such as “Nice to have” is not needed, and of two named levels the lower one counts. For an employer's ad whose list carries no words, plyst fetches them, at most 40 for each employer in a search.
- The person picks their languages and levels in the search; they and the years of work are filled in from the profile where it has them.
- Some ads are hidden at first, and one line counts them by reason, with one press to show each: a needed language the person does not speak well enough, student jobs, internships and training, leading roles for a person with fewer than 8 years, and ads without an opening, such as open applications and demo ads that hold only filler text. A job that is also open to students is not a student job. A kind the person searches for is not hidden.
- A language hides ads only where at least 60 ads were checked by hand, which today is German alone. Other languages are labelled. Without given languages nothing is hidden for a language.
- Asked years only move a job down. One ad for many cities is one row. Remote ads that do not say from where come last; before that, "not needed" comes first for a person who does not speak the language well, then newer ads.
- The rules are measured on ads rated by hand, kept as addresses and ratings without their text (`tests/rated-ads.json`). `node scripts/measure-matching.ts <file outside the repository>` keeps the ads' words in that file and fails when fewer than 81 of 100 shown ads fit the four people with little or no German, or more than 1 in 10 good ads are hidden. A change must not lower the one or raise the other.
- A search stops asking after 30 minutes and goes on the next time with what it did not reach. Personio refuses fast asking, so it is asked once a second; without the job file, where a country has thousands of employers on it, as Germany has, one search reads under half of them.
- An ad that no source has listed for 30 days is shown as closed.

## The night search

- Plain code filters first: place, new since the last run, job title, language and kind of job (by the rules above), copies. Only what is left goes to the AI: a small model reads each ad, and a strong model judges the best ones against the CV.
- The best 10 ads are judged. A person can set 5 to 30.
- A night uses at most 40% of a limit. A person can set 5% to 60%. For Claude it stops at 40 points of its own use or when the five-hour limit reaches 60%, whichever comes first. It does not start above 50% of the five-hour limit or 80% of the week, and it stops at 85% of the week.
- It never moves into paid extra use. If a limit cannot be read where it should be, the AI is not started and plyst says so. A paid key or a pay-per-use account has no plan limit to read.
- It starts between 2:30 and 3:00 AM when the computer is awake and plugged in. Otherwise it runs once after plyst is opened. It never wakes the computer.
- Nothing is lost when it stops early: every new job is listed, and one button judges the rest.

## Writing and applying

- Nothing is invented in a CV or a letter. Every sentence an AI writes about the person rests on a fact they confirmed, and plain code checks that. No proof is asked of the person: what they type or edit is theirs, and plyst never flags it or blocks saving, printing or sending because of it.
- plyst offers all four AIs for writing. A release waits until Claude invents nothing in the test letters (`scripts/test-letters.ts`). Google and Grok are tested as far as their free plans allow, so they may be offered untested, or with a known fault: one of Google’s 20 letters said a person masters two programs when the facts only name them. ChatGPT needs a paid plan or a key and is offered untested.
- An application's CV and letter are written on its own page. Names, employers, job titles, dates and skills are copied from the facts by code; the AI writes the sentences and translates.
- An AI's sentence the person has not edited is unfinished, and blocks the PDF, while it links no fact, or holds a number its facts do not state or something the ad asks for that no fact holds. plyst asks whether the person has that thing; only their yes adds it.
- What plyst can check in plain code is those links, numbers and demanded words. The list of demanded things comes from the AI's own answer, and only numbers written in digits are caught, so "five years" passes. It cannot tell whether a sentence says more than its facts in other ways, so the person reads before sending. The test letters measure that remaining risk.
- Photo, date of birth and length follow the job's country (`src/shared/customs.ts`) and each can be changed. Nationality, a letter sentence saved as a fact, and a work permit for another country are left out of a CV unless the person ticks them. The date of birth is never sent to an AI.
- A CV's PDF is one column of real text in the computer's own Arabic and Devanagari fonts, because the bundled ones lose letters when the text is read out of the file. A few PDF readers, among them the one plyst reads CVs with, still lose marks in Devanagari text.
- plyst opens the employer's page with the files and answers ready, and the person presses Send. plyst fills in and sends a form itself only where tests show that it works, and only after the person approves that application.
- Typed or spoken words never send anything. Only a press on the Send button does.
- A CV and a letter keep the language and writing direction of their job. They are printed from the app itself.

## Applications and reminders

- A person adds each role with its employer, and may add the place, the link, the closing date and the ad's words. The words stay in plyst when the employer removes the ad.
- Each application has one page with its ad, documents, notes, contacts and dates. A date keeps the time zone it was entered in.
- The buttons of that page say what happened: sent, written to again, replied, turned down. What was marked today can be undone, and so can a deletion until the window is closed.
- An application can be set aside until a day. On that day it comes back.
- Reminders are the system's own messages: the day before and the hour before an interview, three days and one day before the closing date of an application not sent, and once after 10 days without a reply. Each is shown once per computer. One that no longer says anything is dropped; several that are due at once arrive as one.
- Closing the window leaves plyst running as a small icon by the clock, which opens or quits it. plyst does not start by itself with the computer: after a restart, reminders wait until it is opened.
- A document opens as a read-only copy, so that no change is saved that plyst would not keep. plyst removes these copies when it starts and when it quits.
- One search looks through roles, ads, notes, contacts, document names and dates. It does not read inside documents.
- "Export everything" writes one JSON file with every application and its parts. It is not locked.

## People who can help

- plyst holds only the people the person brings: typed in, read from LinkedIn's connections file, or picked from an invitation (a calendar file, a mail file or its pasted text). Nothing about anyone is looked up on the web.
- Since 20 December 2026 LinkedIn's export holds no employer, title or email address of a connection ([LinkedIn's help page](https://www.linkedin.com/help/learning/answer/50191)). plyst reads what a file holds, older files included.
- Each suggestion names its reason: the person works where you applied, is on your application, worked where you did, or connected with you while you worked there.
- A contact added on an application is a person here too. A person can be on several applications and stays when one is deleted. Deleting a person removes them from all of them, with their messages.
- A thank-you is owed the next working day, Monday to Friday, after an interview or an answer. A request with no answer gets one reminder after 10 days, and never a second. plyst takes a message as sent only when the person says so.
- A message is for an introduction, thanks, a reminder or a reference, in the language of the job's ad. It opens in the person's own mail program; plyst sends nothing.
- With an AI, a draft has under 90 words and the request holds the person's profile and that one contact. A draft that states a claim or a number the profile does not hold is refused. The check cannot tell whether a sentence says more than its facts in other words, so the person reads it first. What the person types is not checked.
- Without an AI everything here works, and the person types the message.

## The window

- Two views, one switch at the top left, also Ctrl+Tab. One view shows at a time.
- The **AI view** opens first. It puts one question at a time on a card, with replies under the card, visible helpers that can be stopped, and rules the person states once. It can be talked to; speech is turned into text on the computer.
- A card is made by plain code for each job that needs the person: apply, a closing date that passed, ask after 10 days of silence, or a date today. Its buttons do what the job page's do. A small view that waits to be kept has a card too. The words of an ad and of an AI are only shown: they never make a button, a mark or a rule.
- A message is saved before the AI works on it. Closing plyst during the work ends the AI's program, and the message is answered once after the next start. Stop ends the program at once and keeps nothing half written; a failed answer is tried again only on a press.
- Rules are kept in Settings, where each can be forgotten. They go to the AI with every request. "Never this company" is also checked by plain code: the job search leaves that employer's ads out of its list, and the letter writer asks no AI to write for that employer. Writing by hand stays possible. A link the person pasted themselves stays.
- In the middle of the AI view stands a **solar system**: a sun with a face is plyst, and the helpers are planets. In a light theme it is drawn in daylight, without the stars. Search, Writer and Checker are always out, and Builder flies out while a small view is made. The sun sleeps without an AI; only the first start wakes it, to greet the person. A typed message breaks into dust and flies into it.
- With reduced motion it is one still picture, redrawn only on a change. Nothing is drawn while a card, the dashboard or Settings covers it or the window is minimized; otherwise 30 pictures a second, 60 while something quick happens, and a computer that cannot keep up draws it less sharp. A computer that cannot draw it shows a still picture.
- Its music is made as it plays. It is off until switched on in Settings, Appearance.
- The **dashboard** is a timeline: one line per job under shared days, with today as the wide band. It shows every job and date at once. Without an AI, plyst opens here.
- Both views show the same list of open questions. What is answered in one is answered in the other.
- Both views share one set of colours and typefaces (Space Grotesk and JetBrains Mono).
- Themes: ready-made ones, sliders, and a theme made from a wish in words. A theme changes colours only, keeps every word readable, and never changes how a CV or letter looks.
- The smallest window is 480 pixels wide.
- A theme made from a wish needs an AI. Every other part of Settings works without one. Nothing a wish or a slider makes is saved before "Save theme".
- The first start takes four steps: which AI, your CV or LinkedIn export, a yes, change or no to each fact found, and what to search for. Each step can be skipped, and closing plyst keeps the place.
- Of a CV, plyst reads the first 30 pages of a PDF and the first 60,000 characters of any file, and says so when it left something out. The person can stop the reading, which keeps nothing. A scanned page and an old Word file (.doc) are not read; plyst says what to do instead.
- People can ask for small extra views in the message box, such as answers by country. The AI writes the view's code. A card shows the result, names what the view reads and offers to keep it; a kept view is a tab beside Search, and can be renamed, hidden and deleted there or in Settings.
- A view runs closed off, in a second JavaScript engine (QuickJS) in a thread of its own, with a limit on its time and memory. It has no network, files or window, changes nothing and cannot reach another view. It gets one row for each application with only the fields it names, out of: employer, job title, place, country, status, the days it was saved, sent, written again and answered, the closing day and the interview days. Never the ad, notes, CV, letter, mail or contacts.
- The code is written in a request of its own, which carries a short description of the view, the field names and the language. plyst adds nothing from the person's applications to it. The description is written by the AI that answered the message, which has read them, and is told to leave the person out of it.
- A view gives words and numbers only: headings, text, figures, bars, tables and lists, which plyst draws itself. So every view reads in light, dark and right to left, and none can draw a map or a chart of its own.
- A saved view carries the version of the shape it was written for. A later plyst keeps drawing it, or says that it stopped working.
- People can connect mail and a calendar. plyst never sends or deletes a mail on its own.

## Languages

English, plus Spanish, French, Portuguese, German, Arabic, Hindi, Indonesian and Japanese as drafts made by an AI and marked as drafts. Right-to-left languages mirror the whole window. plyst starts in the computer's language where it has it. Dates and money follow the computer's regional setting, not the chosen language; a date written in words takes the language's order.

## Data and backups

- The data lives in one file in the app's local folder, never in a cloud folder. The theme and the language are kept in that file too, so they travel with a backup.
- plyst writes a finished backup into a folder the person picks: at most once an hour after a change, when its window is closed or it quits, and right after an application is sent. A cloud folder, a USB stick or a second disk all work.
- A backup holds jobs, contacts, documents as sent, conversations, themes, settings, small views, the CV and letter drafts, the CV photo and the person's confirmed facts, date of birth, nationality and work permits among them. Facts still waiting for an answer stay on the computer and are in no backup. A backup never holds an AI sign-in or a job-site sign-in.
- One computer works at a time. A second one can look, and takes over with "Continue here". If both changed something, plyst asks which version to continue with and keeps the other until the person deletes it. A version that was not picked opens as it was when it was passed over; what is deleted after that stays deleted. No clock decides which is newer.
- The folder keeps the newest two backups, one for each of the last 7 days and one for each of the last 4 weeks. A deleted contact is gone from older backups after four weeks, and opening an older backup does not bring it back.
- A half-copied or damaged backup is not opened, and plyst offers the last good one. A backup or data file from a newer plyst is left as it is.
- A password lock for backups is optional and off at first. Switching it on also locks the backups already in the folder. Without the password and the computer, nobody can open the backup, and plyst cannot recover a lost password.
- Every record has a random id and every field a version, so that joining changes from two computers can come later.

## Versions

Versions 0.1 to 0.4 are test versions. Every merged change builds test installers for Windows and macOS, marked "test" in the file name and the window title. Only 1.0 appears on the website.

| Version | What it adds |
|---|---|
| 0.1 The base | Public repository and installers, data file and backups, window with both views, the four AIs, profile |
| 0.2 Finding jobs | Job sources, night search, timeline, AI view |
| 0.3 Applying | CVs and letters, the employer's form ready, sending after approval, people who can help |
| 0.4 The rest | Mail and calendar, talking, small views |
| 1.0 For everyone | Everything on macOS, the download page, the release |

A release is published only after the project's owner approves it.

## Not proven yet

- A night search on a real plan with any of the four AIs.
- A CV and letter written by ChatGPT or Grok, and writing with any real AI in plyst's own window. Claude and Google wrote 20 each outside it.
- Devanagari, Arabic and Japanese CVs printed on a Mac.
- A message to a contact written by a real AI, a real LinkedIn connections file, and opening a message in a real mail program.
- How many employer forms plyst can fill in.
- Starting, reminders, updates and the night search on a Mac installed without Apple's programme.
- A real OneDrive, iCloud or Google Drive backup folder. The checks use a plain folder.
- Use with a screen reader. The checks read what Windows would be told, not what a screen reader says.
