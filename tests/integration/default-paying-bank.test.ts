import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { defaultPayingBank } from "@/server/services/paying-banks";
import { isolatedOrg } from "../helpers";

/**
 * docs/plans/unordered-reads-fixes.md (answer 4): the service keeps one default paying bank per company, but the database does not forbid two. If two ever exist, "the default" must still be the
 * same bank every time: the OLDEST one (then the lower id), whatever order the database returns the rows in. Own companies; invented names.
 */
const bank = (organizationId: string, name: string, createdAt: string, isDefault: boolean) =>
  db.payingBank.create({ data: { organizationId, name, isDefault, createdBy: "Test", createdAt: new Date(createdAt) } });

describe("the default paying bank", () => {
  it("with two marked as default, is the oldest, whichever was written first", async () => {
    const t = await isolatedOrg();
    const newer = await bank(t.org.id, "Newer Bank", "2026-12-10T08:00:00Z", true); // written first
    const older = await bank(t.org.id, "Older Bank", "2026-11-01T08:00:00Z", true);
    await bank(t.org.id, "Not a default", "2026-10-01T08:00:00Z", false);
    expect((await defaultPayingBank(t.org.id))?.id).toBe(older.id);
    expect((await defaultPayingBank(t.org.id))?.id).not.toBe(newer.id);
  }, 60_000);

  it("is nothing when no bank is marked, and never another company's bank", async () => {
    const t = await isolatedOrg();
    const other = await isolatedOrg();
    await bank(t.org.id, "Plain Bank", "2026-11-01T08:00:00Z", false);
    await bank(other.org.id, "Their Default", "2026-11-01T08:00:00Z", true);
    expect(await defaultPayingBank(t.org.id)).toBeNull();
    expect((await defaultPayingBank(other.org.id))?.id).toBeTruthy();
  }, 60_000);
});
