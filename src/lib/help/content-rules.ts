/**
 * The manual's content rules, checked by a test over every chapter (plan docs/plans/user-manual.md, section 6; CLAUDE.md rules 3 and 6):
 *
 *  - email: no address that does not end in .test (the demo company's invented addresses do); no real person's address in a chapter.
 *  - long-number: no run of 10 or 11 digits (an account number, a NIN or a BVN could look like one), also when written in groups with spaces or hyphens.
 *  - statutory-figure: no percentage and no naira amount in a sentence that speaks of PAYE, pension, NHF, NSITF, ITF or tax. A rate is data in the Statutory Rule Library, verified by
 *    people; the manual points there and never states one. (A figure from the demo company's own policies, in a sentence that does not speak of those items, is allowed.)
 *  - html: no raw HTML tag.
 *
 * It is a net, not a proof: it cannot tell what a sentence means. A chapter writer is still responsible; the founder's review is the second check.
 */
export interface ContentProblem {
  rule: "email" | "long-number" | "statutory-figure" | "html";
  line: number;
  text: string;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LONG_NUMBER = /(?<![\d,.])\d(?:[ -]?\d){9,10}(?![\d,.])/g;
const HTML_TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/;
const STATUTORY_WORD = /\b(PAYE|pension|NHF|NSITF|ITF|tax|taxes|taxable)\b/i;
const PERCENT = /\d(?:\.\d+)?\s?(?:%|percent\b|per cent\b)/i;
const NAIRA = /(?:₦|\bNGN\b|\bNaira\b)\s?\d/i;

export function checkChapterText(body: string): ContentProblem[] {
  const out: ContentProblem[] = [];
  const lines = body.split("\n");
  lines.forEach((line, idx) => {
    const n = idx + 1;
    for (const m of line.matchAll(EMAIL)) if (!/\.test$/i.test(m[0])) out.push({ rule: "email", line: n, text: m[0] });
    for (const m of line.matchAll(LONG_NUMBER)) out.push({ rule: "long-number", line: n, text: m[0] });
    if (HTML_TAG.test(line)) out.push({ rule: "html", line: n, text: line.trim().slice(0, 80) });
    // a sentence ends at a full stop followed by a space, or at the end of the line
    for (const sentence of line.split(/(?<=[.!?])\s+/)) {
      if (STATUTORY_WORD.test(sentence) && (PERCENT.test(sentence) || NAIRA.test(sentence))) out.push({ rule: "statutory-figure", line: n, text: sentence.trim().slice(0, 100) });
    }
  });
  return out;
}
