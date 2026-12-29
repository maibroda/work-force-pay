/**
 * Seals the bank, tax and pension numbers written before sealing existed (docs/plans/d8-backfill-script.md). Run from scripts/backfill-sealed.ts, never from a screen.
 *
 * It saves through the normal database client, so there is one way of sealing (src/lib/sealed-write.ts). A read through that client OPENS sealed values, so whether a value is
 * still plain is decided by asking the database to filter on what is stored, one column (or one key of a change request) at a time.
 *
 * Nothing here returns, logs or records a number: counts only.
 */
import { versionOf } from "@/lib/field-crypto";
import { unwrapDataKey } from "@/lib/data-key-check";
import { SEALED_COLUMNS, SEALED_JSON } from "@/lib/sealed-read";
import { db } from "./_base";
import { logAudit } from "./audit";
import { currentMasterVersion, dataKeys, FieldKeyError, masterKey } from "./field-keys";

export type Count = { table: string; column: string; plain: number };
export type SealResult = { sealed: Count[]; skipped: number; left: number };

/** A sealed value did not open to what was there. Its text names the column and the row and never the value, so the script can print it. */
export class ReadBackError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReadBackError";
  }
}

type Row = Record<string, unknown> & { id: string };
type Delegate = {
  findMany(args: unknown): Promise<Row[]>;
  findFirst(args: unknown): Promise<Row | null>;
  findUnique(args: unknown): Promise<Row | null>;
  update(args: unknown): Promise<unknown>;
};
const delegate = (client: unknown, model: string) => (client as Record<string, Delegate>)[model.charAt(0).toLowerCase() + model.slice(1)];

/** One place a number is stored: a column, or a key inside a JSON column. */
type Spot = { model: string; column: string; key?: string };
const SPOTS: Spot[] = [
  ...Object.entries(SEALED_COLUMNS).flatMap(([model, columns]) => columns.map((column) => ({ model, column }))),
  ...Object.entries(SEALED_JSON).flatMap(([model, json]) => Object.entries(json).flatMap(([column, keys]) => keys.map((key) => ({ model, column, key })))),
];
const MODELS = [...new Set(SPOTS.map((s) => s.model))];
const label = (s: Spot) => (s.key ? `${s.column}.${s.key}` : s.column);

/** The database's own test for "this spot holds a plain value". An empty one is left alone; one of spaces only is dropped once read (isNumber). */
const holdsPlain = ({ column, key }: Spot) =>
  key
    ? { AND: [{ [column]: { path: [key], string_contains: "" } }, { NOT: { [column]: { path: [key], string_starts_with: "enc:" } } }, { NOT: { [column]: { path: [key], equals: "" } } }] }
    : { AND: [{ [column]: { not: null } }, { [column]: { not: "" } }, { NOT: { [column]: { startsWith: "enc:" } } }] };

const valueAt = (row: Row, s: Spot): string => String(s.key ? (row[s.column] as Record<string, unknown>)[s.key] : row[s.column]);
/** Spaces only is not a number. The normal save would clear it, so it is left as it is stored. */
const isNumber = (row: Row, s: Spot) => valueAt(row, s).trim() !== "";
/** Only while the row still holds what was read. */
const unchanged = (s: Spot, value: string) => (s.key ? { [s.column]: { path: [s.key], equals: value } } : { [s.column]: value });

async function countPlain(orgId: string): Promise<Count[]> {
  const counts: Count[] = [];
  for (const s of SPOTS) {
    const rows = await delegate(db, s.model).findMany({ where: { organizationId: orgId, ...holdsPlain(s) }, select: { id: true, organizationId: true, [s.column]: true } });
    const plain = rows.filter((row) => isNumber(row, s)).length;
    if (plain) counts.push({ table: s.model, column: label(s), plain });
  }
  return counts;
}

/**
 * Proves the master key in hand is the right one, without making a key: a company's key is made on first use, and one made under the wrong master key could not be opened by the
 * application. It must open this company's keys, and at least one of the keys other companies already have under the same version.
 */
async function checkKey(orgId: string): Promise<"ready" | "not made yet"> {
  const version = currentMasterVersion();
  masterKey(version);
  const opens = (row: { id: string; organizationId: string; wrappedEnc: string; wrappedMac: string }) => {
    try {
      unwrapDataKey(row.organizationId, row, (v) => masterKey(v));
      return true;
    } catch {
      return false;
    }
  };
  const rows = await db.organizationDataKey.findMany();
  const own = rows.filter((r) => r.organizationId === orgId);
  if (own.some((r) => r.status === "DESTROYED")) throw new FieldKeyError("This company's data keys have been destroyed, so nothing is sealed for it.");
  if (!own.every(opens)) throw new FieldKeyError("The master key does not open this company's data key. Nothing was changed.");
  if (own.length) return "ready";
  const sameVersion = rows.filter((r) => r.status !== "DESTROYED" && r.wrappedEnc.startsWith("enc:") && versionOf(r.wrappedEnc) === version);
  if (sameVersion.length && !sameVersion.some(opens)) throw new FieldKeyError("The master key opens none of the company keys already in this database, so it is not this database's key. Nothing was changed.");
  return "not made yet";
}

/** The dry run. Writes nothing. */
export async function planSealing(orgId: string): Promise<{ counts: Count[]; key: "ready" | "not made yet" }> {
  const key = await checkKey(orgId);
  return { counts: await countPlain(orgId), key };
}

/** One batch of one table: all of it is saved and read back, or none of it. */
async function sealBatch(orgId: string, model: string, ids: string[], keepDate: boolean, afterRead: (() => Promise<void>) | undefined) {
  const spots = SPOTS.filter((s) => s.model === model);
  const found = new Map<string, { row: Row; values: Array<{ spot: Spot; value: string }> }>();
  for (const spot of spots) {
    const rows = await delegate(db, model).findMany({
      where: { organizationId: orgId, id: { in: ids }, ...holdsPlain(spot) },
      select: { id: true, organizationId: true, [spot.column]: true, ...(keepDate ? { updatedAt: true } : {}) },
    });
    for (const row of rows.filter((r) => isNumber(r, spot))) {
      const entry = found.get(row.id) ?? { row, values: [] };
      // the first key of a JSON column brings the whole column; later keys are read from their own row
      entry.row = { ...entry.row, [spot.column]: row[spot.column] };
      entry.values.push({ spot, value: valueAt(row, spot) });
      found.set(row.id, entry);
    }
  }
  await afterRead?.();

  const done: Spot[] = [];
  let skipped = 0;
  await db.$transaction(
    async (tx) => {
      for (const [id, { row, values }] of found) {
        const where = { id, organizationId: orgId, AND: values.map((v) => unchanged(v.spot, v.value)) };
        if (!(await delegate(tx, model).findFirst({ where, select: { id: true } }))) {
          skipped++;
          continue;
        }
        const columns = [...new Set(values.map((v) => v.spot.column))];
        // a change request's column is written back whole, as read; the client seals each number in it again
        const data: Record<string, unknown> = Object.fromEntries(columns.map((c) => [c, row[c]]));
        if (keepDate) data.updatedAt = row.updatedAt; // sealing is not a change to the person
        await delegate(tx, model).update({ where, data });
        const back = await delegate(tx, model).findUnique({ where: { id }, select: { id: true, organizationId: true, ...Object.fromEntries(columns.map((c) => [c, true])) } });
        for (const { spot, value } of values) {
          if (!back || valueAt(back, spot) !== value.trim()) throw new ReadBackError(`A sealed value did not read back as it was (${model}.${label(spot)}, row ${id}). The batch was cancelled.`);
          done.push(spot);
        }
      }
    },
    { maxWait: 30_000, timeout: 10 * 60_000 },
  );
  return { done, skipped };
}

/** Seals one company's plain numbers. Safe to run again: only plain values are picked up. */
export async function sealCompany(orgId: string, options: { batchSize?: number; afterRead?: () => Promise<void> } = {}): Promise<SealResult> {
  const { batchSize = 500, afterRead } = options;
  await checkKey(orgId);
  if (!(await countPlain(orgId)).length) return { sealed: [], skipped: 0, left: 0 };
  await dataKeys(orgId); // made now, outside any batch

  const tally = new Map<string, Count>();
  let skipped = 0;
  try {
    for (const model of MODELS) {
      const spots = SPOTS.filter((s) => s.model === model);
      let after = "";
      for (;;) {
        const ids = (
          await delegate(db, model).findMany({
            where: { organizationId: orgId, id: { gt: after }, OR: spots.map(holdsPlain) },
            select: { id: true },
            orderBy: { id: "asc" },
            take: batchSize,
          })
        ).map((r) => r.id);
        if (!ids.length) break;
        const batch = await sealBatch(orgId, model, ids, model === "Employee", afterRead);
        for (const spot of batch.done) {
          const at = `${model}.${label(spot)}`;
          tally.set(at, { table: model, column: label(spot), plain: (tally.get(at)?.plain ?? 0) + 1 });
        }
        skipped += batch.skipped;
        after = ids[ids.length - 1];
      }
    }
  } finally {
    // recorded even when a later batch fails: what earlier batches sealed stays sealed
    if (tally.size)
      await logAudit(
        { userId: "system", orgId, role: "COMPANY_ADMIN", name: "System (sealing older numbers)", email: "system@localhost", employeeId: null },
        { action: "FIELD_BACKFILL", entity: "Organization", entityId: orgId, newValue: { sealed: [...tally.values()], skipped } },
      );
  }
  return { sealed: [...tally.values()], skipped, left: (await countPlain(orgId)).reduce((n, c) => n + c.plain, 0) };
}
