---
title: Who may do what in a payroll
summary: The payroll steps and the roles that may do each, taken from the application itself.
audiences: [payroll_officer, payroll_checker, approver, operations, auditor, platform_admin, administration]
order: 80
status: draft
---
# Who may do what in a payroll

This table is made from the application's own permissions each time the manual is shown or built, so it matches the version you are using.

{{payroll-roles}}

The Platform Administrator is the sign-in of whoever runs the platform, not one of your company's people. It may prepare, approve, lock and pay a payroll and open welfare cases, in its own company and, for a bureau, in the bureau's client companies, so it always signs in with two-factor. It does not have the review step, and it cannot approve a payroll it prepared itself.

## A role is not the whole answer

Holding a right does not mean one person may use it twice on the same payroll or the same entry:

- whoever entered overtime, a deduction, an earning or arrears cannot approve it, unless they are the only person who may, and then they must write why;
- whoever prepared or submitted a payroll cannot approve it (one narrow exception, for a company where only one person can run payroll, is described in [Approving and locking](/help/approving-a-payroll));
- whoever prepared it cannot override its critical findings;
- whoever prepared it cannot review it, except in a company with no more than two payroll people, and then someone else must approve it;
- where your company requires a review, the person who reviewed a payroll cannot also approve it.

The application enforces these itself.
