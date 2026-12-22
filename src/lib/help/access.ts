import type { Role } from "@/lib/auth/permissions";
import { audiencesFor, isClientRole } from "./audiences";
import type { Chapter } from "./chapter";

/**
 * Which chapters a person may open and which the Help Centre lists for them (plan docs/plans/user-manual.md, sections 2 and 4; tests/unit/help-access.test.ts).
 *
 * - A client's own people (Client Approver, Client HR) may open ONLY the general chapters ("all") and the chapters that name the client audience. The staff chapters describe internal
 *   controls and are refused to them on the server, even by typing the address. (Assumption, for the founder to confirm: the plan said clients see "only the portal chapter"; the general
 *   Getting started chapter, which applies to them too, is also open to them.)
 * - Staff may open every chapter that is not for the client alone (the whole manual); the "for your role" list is a convenience, not a lock.
 * Nothing here opens anything in the rest of the app: this is a reading list.
 */
export function canReadChapter(role: Role, chapter: Pick<Chapter, "audiences">): boolean {
  if (isClientRole(role)) return chapter.audiences.some((a) => a === "all" || a === "client");
  return chapter.audiences.some((a) => a !== "client");
}

const byOrder = (a: Chapter, b: Chapter) => a.order - b.order || a.title.localeCompare(b.title);

/** The whole manual for this role: everything it may read, in order. */
export function chaptersForRole(role: Role, chapters: Chapter[]): Chapter[] {
  return chapters.filter((c) => canReadChapter(role, c)).sort(byOrder);
}

/** "For your role": the general chapters and those for the audiences this role belongs to. Never includes a chapter the role may not read. */
export function chaptersForYou(role: Role, chapters: Chapter[]): Chapter[] {
  const mine = new Set<string>(audiencesFor(role));
  return chapters
    .filter((c) => canReadChapter(role, c) && c.audiences.some((a) => a === "all" || mine.has(a)))
    .sort(byOrder);
}
