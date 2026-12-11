/**
 * A short, unique, upper-case tag for test data (emails, client codes, contract numbers, ...), 8 characters of 0-9 and A-Z.
 *
 * WHY IT IS BUILT THIS WAY (2026-12-11): the old version was `Math.random().toString(36).slice(2, 7)`: about 60 million values, and sometimes fewer than 5
 * characters. Hundreds of test files build unique-constrained values from it against ONE database, so two calls could return the same tag. That happened
 * once in CI ("Unique constraint failed on the fields: (email)" in survey-engagement-a2.test.ts) on a branch that had not touched that test.
 *
 * Shape: INSTANCE (4 characters) + COUNTER (4 characters).
 *  - COUNTER goes up by one on every call, so two calls in the same test file (the same loaded copy of this module) can NEVER return the same tag.
 *    It is 4 base-36 digits (1,679,616 values) and starts at a random point; asking for more than that in one copy throws instead of repeating.
 *  - INSTANCE is chosen once, when this module is loaded: a few bytes from the operating system's random source, mixed with the process id and the worker
 *    thread id. Every test file loads its own copy, so two files (or two workers) get different INSTANCE parts, and the tag also carries the counter.
 *    Two tags from different copies can only be equal if the INSTANCE parts match (about 1 in 1.7 million per pair of copies) AND the counters match.
 *    That is a probability, not a guarantee; it is thousands of times less likely than the old tag.
 */
import { randomBytes } from "node:crypto";
import { threadId } from "node:worker_threads";

const PART = 4;
const SPACE = 36 ** PART; // 1,679,616 values per part

const part = (n: number) => (n % SPACE).toString(36).toUpperCase().padStart(PART, "0");
const randomPart = () => randomBytes(4).readUInt32BE(0) % SPACE;

const instance = part(randomPart() + process.pid * 7919 + threadId * 104729);
const start = randomPart();
let used = 0;

export const uid = (): string => {
  if (used >= SPACE) throw new Error("uid() was called more than 1,679,616 times in one test file; it would start repeating.");
  return instance + part(start + used++);
};
