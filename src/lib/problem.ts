/**
 * Structured problems (docs/plans/structured-errors.md). A business error still carries its plain message, exactly as before; a PROBLEM adds what a person needs in order to act on it:
 * a code, a short title, the likely cause, the next step and, where one exists, the screen that fixes it. Pure: no database, no server code, so the same shapes serve the server and the screen.
 * Nothing here changes whether an action is allowed or what a message says.
 */
export type Problem = {
  /** Stable, upper-case, never shown to a user as text; used by support, tests and the screen to tell kinds of problem apart. */
  code: string;
  /** The catalog reference people can quote (PAY-001, INV-004...), when the catalog has an entry for this problem (src/lib/problem-catalog.ts). */
  ref?: string;
  /** A few words, as a heading. */
  title: string;
  /** The likely reason, in plain words. Never a guess about another company's data. */
  cause?: string;
  /** What to do next, in plain words. */
  nextStep?: string;
  /** A screen in this app that fixes it (a path, optionally with a query). */
  fixPath?: string;
  fixLabel?: string;
  /** True when trying the same thing again may well work (a temporary fault), false when it will fail the same way until something changes. */
  retry?: boolean;
};

import { catalogEntry, withRef } from "./problem-catalog";

const REFRESH = "Refresh the page to see where it stands now.";
/** A hand-written catalog problem (src/lib/problem-catalog.ts), with its reference. */
const fromCatalog = (ref: string): Problem => withRef(catalogEntry(ref)!.problem);

type Rule = { test: RegExp; make: (m: RegExpMatchArray) => Problem };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The wordings that account for most of the app's business errors, in the order they are tried. Each is a long-standing message; matching them here, rather than editing hundreds of throw sites,
 * keeps every message and every test as it was. A message that matches none gets no problem (the screen then shows it as plain text, as before).
 */
const RULES: Rule[] = [
  // the hand-written catalog entries that a real message already stands for (src/lib/problem-catalog.ts)
  { test: /^only an approved payroll can be locked\.?$/i, make: () => fromCatalog("PAY-009") },
  { test: /^invoices can only be generated from a locked payroll\.?$/i, make: () => fromCatalog("INV-001") },
  { test: /^no gl mapping for payroll head\b/i, make: () => fromCatalog("INV-004") },
  {
    test: /^(.{2,60}?) not found\.?$/i,
    make: (m) => ({ code: "NOT_FOUND", title: `${cap(m[1].trim())} not found`, cause: "It may have been removed, or you may not have access to it.", nextStep: `${REFRESH} If you followed a link, go back and open it from the list instead.`, retry: false }),
  },
  {
    test: /already (been )?decided|^already decided|has already been (decided|actioned)/i,
    make: () => ({ code: "ALREADY_DECIDED", title: "Already decided", cause: "Someone else has dealt with this, or you have, in another window.", nextStep: REFRESH, retry: false }),
  },
  {
    test: /no longer active|not an active user|has already left|has left\b/i,
    make: () => ({ code: "PERSON_NOT_ACTIVE", title: "That person is no longer active", cause: "They have left, or their access has been switched off.", nextStep: "Choose someone who is still active, or reinstate them first.", retry: false }),
  },
  {
    test: /^there is already an? .{1,60}? called\b/i,
    make: () => ({ code: "NAME_IN_USE", title: "That name is already in use", cause: "Something with the same name is already there, and names must be different.", nextStep: "Use a different name, or open the existing one instead.", retry: false }),
  },
  {
    test: /\b(is|was|has|have) already\b(?! been (decided|closed|cancelled|canceled))|already (asked|answered|left|erased|locked|executed)/i,
    make: () => ({ code: "ALREADY_DONE", title: "Already done", cause: "This has already happened, or it has moved on since the page was opened.", nextStep: REFRESH, retry: false }),
  },
  {
    test: /^(this|that|the|x)\b[^.;:,—]{0,40}?\b(is|was|has been) (closed|cancelled|canceled)\b/i,
    make: () => ({ code: "NO_LONGER_OPEN", title: "No longer open", cause: "It has been closed or cancelled, so it can't be changed.", nextStep: `${REFRESH} A new one may need to be started.`, retry: false }),
  },
  {
    test: /^give a reason/i,
    make: () => ({ code: "REASON_REQUIRED", title: "A reason is needed", cause: "This step is recorded in the audit trail and must say why.", nextStep: "Type a short reason and try again.", retry: false }),
  },
  {
    test: /^enter (the |a |an )?/i,
    make: () => ({ code: "FIELD_REQUIRED", title: "Something is missing", cause: "A required detail was left empty.", nextStep: "Fill it in and try again.", retry: false }),
  },
  {
    test: /isn't valid|is not valid|valid date|use the form|must be a valid/i,
    make: () => ({ code: "DATE_INVALID", title: "That date isn't valid", cause: "A date or month was typed in a form the system can't read.", nextStep: "Use the date picker, or type it as YYYY-MM-DD (a month as YYYY-MM).", retry: false }),
  },
  {
    test: /cannot be before the start date|can't be before the start date|end date .*before/i,
    make: () => ({ code: "DATE_ORDER", title: "The dates are the wrong way round", cause: "The end date comes before the start date.", nextStep: "Correct one of the two dates.", retry: false }),
  },
  {
    test: /amount must be|must be above zero|must be more than zero/i,
    make: () => ({ code: "AMOUNT_INVALID", title: "The amount isn't allowed", cause: "An amount of zero, or a negative amount, was entered where only a positive one is allowed.", nextStep: "Enter an amount above zero.", retry: false }),
  },
  {
    test: /someone else has to|can't (approve|evaluate|review|release|certify|sign) your own|cannot (approve|evaluate|review|release|certify|sign) your own|you made this/i,
    make: () => ({ code: "SEPARATION_OF_DUTIES", title: "Someone else has to do this step", cause: "Two different people must be involved, so nobody signs off their own work.", nextStep: "Ask a colleague who holds the right role to do this step.", retry: false }),
  },
  {
    test: /only your own|only the (person|user) who/i,
    make: () => ({ code: "OWN_ONLY", title: "You can only do this to your own", cause: "This action is limited to records you made yourself.", nextStep: "Ask the person who made it, or a manager.", retry: false }),
  },
];

/** The problem a plain message stands for, if it is one of the common wordings. Null otherwise. */
/** A message longer than this is a specific, self-explaining one (it names figures, dates or consequences); a generic cause would only dilute it, so it is left as plain text. */
const GENERIC_MAX = 110;

export function classifyMessage(message: string): Problem | null {
  const text = message.trim();
  if (text.length > GENERIC_MAX) return null;
  for (const r of RULES) {
    const m = text.match(r.test);
    if (m) return r.make(m);
  }
  return null;
}

export const PERMISSION_DENIED: Problem = {
  code: "PERMISSION_DENIED",
  title: "You don't have permission for this",
  cause: "Your role does not include this action.",
  nextStep: "If you need it, ask a company administrator to change your role. Nothing was changed.",
  retry: false,
};
export const INPUT_INVALID: Problem = { code: "INPUT_INVALID", title: "Some details need fixing", cause: "One or more fields are missing or not in the expected form.", nextStep: "Correct the fields named in the message and try again.", retry: false };
export const ALREADY_EXISTS: Problem = { code: "ALREADY_EXISTS", title: "That already exists", cause: "A record with the same unique value (a code, number or name) is already there.", nextStep: "Use a different value, or open the existing record instead.", retry: false };
export const UNEXPECTED: Problem = { code: "UNEXPECTED", title: "Something went wrong on our side", cause: "An unexpected fault, which has been logged.", nextStep: "Try again in a moment. If it keeps happening, tell support what you were doing and the time.", retry: true };

/** The problem to show for an error: the one it was thrown with, else what its wording stands for. */
export function problemFor(message: string, explicit?: Problem | null): Problem | null {
  return explicit ?? classifyMessage(message);
}

/** A problem with a fix link keeps the person on the screen long enough to follow it. */
export function hasFix(p: Problem | null | undefined): p is Problem & { fixPath: string } {
  return !!p?.fixPath;
}
