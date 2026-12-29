# The WorkforcePay user manual: how it is written

The plan is `docs/plans/user-manual.md`. This folder is the ONE source of the manual: the Help Centre inside the app (`/help`) reads it, and `npm run manual:build` makes the PDF and Word files from it.

## Where things are

| What | Where |
|---|---|
| Chapters (Markdown) | `docs/manual/chapters/NN-name.md` (the slug is the name without its number: `10-getting-started.md` is `/help/getting-started`) |
| Pictures (step M2) | `public/manual/img/` (only pictures from this folder can be shown); the list of them is `scripts/manual/manifest.ts`; when each was taken is `docs/manual/shots-log.json` |
| The reader, rules and access code | `src/lib/help/` |
| The pages | `src/app/(app)/help/` |

## A chapter's header

```
---
title: Getting started
summary: One sentence for the list.
audiences: [all]
order: 10
journey: payroll        (optional)
status: draft           (draft, under_review, approved or published)
version: 1.0            (required when approved or published)
reviewedBy: Name        (required when approved or published: who approved it)
reviewedOn: 2026-12-20  (required when approved or published)
history: 2026-12-20 | 1.0 | approved | Name   (one line for each change, oldest first)
---
```

`audiences` is `[all]` (every signed-in person, a client's people included) or one or more of: `payroll_officer`, `payroll_checker`, `approver`, `operations`, `client`, `auditor`, `platform_admin`, `administration`. A client's own people can open only chapters that name `all` or `client`; staff can open every chapter that is not for the client alone.

**Only the founder marks a chapter approved or published.** Until then the page, the PDF and the Word file show "Draft, not yet reviewed" or "Under review, not yet approved".

| Status | Meaning | What the reader sees |
| --- | --- | --- |
| `draft` | Being written | "Draft, not yet reviewed." |
| `under_review` | Ready for the founder to check | "Under review, not yet approved." |
| `approved` | The founder has checked this version | Who approved it, when, and the version |
| `published` | The approved version released to users | "Published", the version, and who approved it |

Every status is still shown to the readers named in `audiences`; the status changes the label, not who can read. Changing an approved chapter means giving it a new version and going back to `draft` or `under_review`. The `history` lines are never edited or removed; git keeps the record of who changed the file. The older word `reviewed` still reads as approved.

## Rules every chapter must keep (a test fails the build if one is broken)

- Synthetic data only: no email that does not end in `.test`, no run of 10 or 11 digits, no real name, salary or account.
- No statutory rate or amount typed into the text (a percentage or naira amount in a sentence about PAYE, pension, NHF, NSITF, ITF or tax). Say where the setting lives instead.
- No raw HTML. Links go to a page of the app, a section of the same chapter, or an `https` address. A link to a page must name a page that exists; a link to `/help/name` must name a chapter that exists.
- Pictures: only `![words](/manual/img/file.png)`, and the picture must exist. Every file in the folder must have an entry in the picture manifest (so nothing stray is left in it).
- Company policies are described as the company's own policies, never as law.

## Journey chapters and generated tables

- A chapter of a journey has `journey: payroll` in its header. In it, **bold means a name on the screen** (a button, a heading, a menu entry), and a test fails if the words are not in the app's code, so a renamed button is caught. For emphasis, use plain words.
- A table headed **If you see** quotes messages the app really shows, in quotation marks. A test fails if one is no longer in the code. Quote a part of the message that does not change (no names, months or counts).
- A line holding only `{{payroll-roles}}` becomes the roles-and-rights table, made from the app's permissions (`src/lib/help/generated.ts`) each time the chapter is read. The page, the PDF and the Word file all show it, and it cannot be typed out of date.
- What no test can tell: whether the sentences around those names still describe what the app does. That is what the founder's review is for.

## Switching the Help Centre on

It is OFF unless the server setting `HELP_CENTRE` is exactly `on`. No database change is involved.

## The pictures (step M2)

Every picture is taken by a script, never by hand, of the **synthetic demo company** in a **scratch database of its own**, with the "Demo company" banner left in.

```
npm run build                                       # once: the pictures are taken from the built app
set MANUAL_DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/workforcepay_manual
npm run manual:shots                                # all pictures (about a minute, plus the reseed)
npm run manual:shots -- --only dashboard,problems   # some of them
npm run manual:shots -- --skip-seed                 # reuse the scratch database as it is
npm run manual:shots -- --stale                     # which pictures are out of date (no browser, no database)
```

- **The safety rule.** The demo seed empties every table first. So the script refuses to run unless `MANUAL_DATABASE_URL` is a database on **this machine** whose name **ends in `_manual`**. It never reads `DATABASE_URL` or `TEST_DATABASE_URL`, so the development database, the test databases and the hosted database cannot be reached. There is no override. The rule and its tests are `scripts/manual/scratch-db.ts` and `tests/unit/manual-scratch-db.test.ts`.
- **Browser.** The Chrome already installed (`CHROMIUM_PATH` if it is somewhere unusual). Nothing is downloaded.
- **One window size** for every picture (`VIEWPORT` in the manifest).
- **Adding a picture.** Add an entry to `scripts/manual/manifest.ts` (route, the role that signs in, a caption), run `npm run manual:shots -- --only <id>`, and commit the PNG and `shots-log.json`. A test fails if the page does not exist, if the role may not open it, if a caption states a statutory figure, or if a file and the manifest disagree. Pictures of one record (a single payslip, a single run) need a named setup step; the first ten need none.
- **Pictures go out of date.** No test can tell that a page still looks like its picture. `--stale` lists every picture whose page file changed since it was taken, and re-taking them is a step of the release checklist. Pages that show "today" show the day the picture was taken.
- **Who may see the files.** The folder is served by the app, and the sign-in gate only checks that a session cookie is present, so treat the pictures as public: they hold the invented demo company and nothing else.

## The PDF and Word files (step M3)

```
npm run manual:build                        # the whole manual and one booklet per audience, PDF and Word, into dist/manual
npm run manual:build -- --only manual-full  # one of them
npm run manual:build -- --no-pdf            # Word only (no Chrome needed)
```

- **What goes in each file.** `manual-full` has every chapter. Each booklet (`manual-payroll-officer`, `manual-client`, ...) has the chapters for everyone and the chapters that name that audience. The client booklet follows the same rule as the Help Centre, so a staff chapter cannot end up in it. A booklet with no chapters is not made.
- **What differs from the app.** A link into the app keeps its words and loses the address (it would lead nowhere from a document). The draft band, or the reviewer's name, is on every chapter. Each file says the date and the commit it was built from.
- **No database, no `.env`, no network.** Only the chapters and the pictures are read. The PDF needs the installed Chrome (`CHROMIUM_PATH` if it is somewhere unusual).
- **Not committed.** `dist/manual/` is ignored by git: the files are built at a release and kept with it.

## Downloading from the Help Centre

When the files have been built **on the machine the app runs on**, `/help` lists them under "Download the manual", with the date and version they were built from. Nothing is listed while there are none, or while the Help Centre is off.

- **Who gets which.** A file is offered to you, and served to you, only if you could open every chapter inside it in the Help Centre. A client's own people get the client booklet only. The check is made on the server on every request (`src/lib/help/downloads.ts`).
- **The record.** Each build writes `dist/manual/manifest.json`: what went into each file. No record, no downloads. Closing a chapter after a build takes the old file away from those it is now closed to, so build again after changing who a chapter is for.
- **On a hosted site** the files have to be made on, or copied to, the server as part of the release. The PDF needs Chrome there; `--no-pdf` makes the Word files without it. **Not tried on a host.**
