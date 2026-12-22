# The WorkforcePay user manual: how it is written

The plan is `docs/plans/user-manual.md`. This folder is the ONE source of the manual: the Help Centre inside the app (`/help`) reads it, and the PDF and Word files (step M3, not built yet) will be made from it.

## Where things are

| What | Where |
|---|---|
| Chapters (Markdown) | `docs/manual/chapters/NN-name.md` (the slug is the name without its number: `10-getting-started.md` is `/help/getting-started`) |
| Pictures (from step M2) | `public/manual/img/` (only pictures from this folder can be shown) |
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
status: draft           (draft or reviewed)
reviewedBy: Name        (required when reviewed)
reviewedOn: 2026-12-20  (required when reviewed)
---
```

`audiences` is `[all]` (every signed-in person, a client's people included) or one or more of: `payroll_officer`, `payroll_checker`, `approver`, `operations`, `client`, `auditor`, `platform_admin`, `administration`. A client's own people can open only chapters that name `all` or `client`; staff can open every chapter that is not for the client alone.

**Only the founder marks a chapter reviewed.** Until its header names who reviewed it and when, the page, the PDF and the Word file show "Draft, not yet reviewed".

## Rules every chapter must keep (a test fails the build if one is broken)

- Synthetic data only: no email that does not end in `.test`, no run of 10 or 11 digits, no real name, salary or account.
- No statutory rate or amount typed into the text (a percentage or naira amount in a sentence about PAYE, pension, NHF, NSITF, ITF or tax). Say where the setting lives instead.
- No raw HTML. Links go to a page of the app, a section of the same chapter, or an `https` address. A link to a page must name a page that exists; a link to `/help/name` must name a chapter that exists.
- Pictures: only `![words](/manual/img/file.png)`, and every picture in the folder must be used.
- Company policies are described as the company's own policies, never as law.

## Switching the Help Centre on

It is OFF unless the server setting `HELP_CENTRE` is exactly `on`. No database change is involved.
