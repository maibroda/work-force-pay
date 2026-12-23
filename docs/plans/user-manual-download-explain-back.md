# Explain-back note: who may download the manual from the Help Centre

1. The Help page lists the manual's PDF and Word files only when they have been built on the machine the app runs on, and only when the Help Centre is switched on.
2. Each build writes a record beside the files: for every file, which chapters are inside it and who each chapter was for at that moment.
3. **The rule:** you may have a file only if you could open every chapter in it in the Help Centre (the founder's answers of 2026-12-19 and 2026-12-22 on who reads what).
4. A client's own people (Client Approver, Client HR) get the client booklet and nothing else, even where they could read every chapter of another file.
5. The check is made on the server each time a file is asked for, not only when the page draws the links. Typing the address does not get round it.
6. Both the record and today's chapters must allow it: closing a chapter after a build takes the old file away from those it is now closed to; opening a chapter does not open an old file.
7. You must be signed in, with two-factor where your role requires it. A support session should be refused as well, because the existing sign-in check turns it away from every download address; I did not test that for this one.
8. **Worked example:** the client booklet holds 2 chapters, "Getting started" (everyone) and, later, "Your portal" (clients). A Client Approver may open 2 of 2, so gets the file. A Payroll Administrator may open 1 of 2 in the Help Centre, so is refused it. The full manual would hold those 2 plus "Running a payroll" (staff): the Client Approver may open 2 of 3 and is refused; so is the Payroll Administrator (2 of 3).
9. **What could go wrong:** that last part of the example. Once a chapter written for clients alone exists, staff lose the full manual, because staff cannot open that chapter in the Help Centre today. No such chapter exists yet. It needs your decision before one is written.
10. Downloads are not written to the audit log: the files hold the manual's text and pictures of the invented demo company, no company data.
11. Proof: `tests/unit/help-downloads.test.ts` (who gets which file, the address itself, stale and broken records, names that try to leave the folder).
