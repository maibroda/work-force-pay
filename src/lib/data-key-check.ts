/**
 * Does the master key in hand open what is stored? (docs/plans/restore-proves-the-key.md.) A backup holds the sealed numbers and each company's wrapped data keys, never the master key, so
 * the only proof that the key kept aside is the right one is to open them with it. Used by `npm run db:restore-check` on a restored copy and by the Launch Checklist.
 *
 * Pure: rows and environment in, counts out. Nothing opened is returned or kept, and nothing reported holds a key, a sealed value or a number.
 */
import { openField, versionOf, type FieldBinding } from "@/lib/field-crypto";
import { SEALED_COLUMNS, SEALED_JSON } from "@/lib/sealed-read";

export type StoredDataKey = { id: string; organizationId: string; version: number; wrappedEnc: string; wrappedMac: string; status: string };
/** One sealed value and where it lives. */
export type SealedSample = { table: string; column: string; rowId: string; organizationId: string; stored: string };

export type KeyCheck = {
  /** Company keys that should open (destroyed ones are left out). */
  keys: number;
  opened: number;
  destroyed: number;
  /** Master key versions the stored keys need that are not set, or are not 32 bytes. */
  missing: number[];
  samples: number;
  samplesOpened: number;
  /** Where a sample did not open, as Table.column. */
  failedColumns: string[];
};

type Env = Record<string, string | undefined>;

/** Where a wrapped data key is bound: its own row, so it cannot be moved to another row or company. */
export const dataKeyBinding = (orgId: string, rowId: string, column: "wrappedEnc" | "wrappedMac"): FieldBinding => ({ orgId, table: "OrganizationDataKey", column, rowId });

/** Unlocks a company's stored pair of keys. The one way they are opened, by the app and by the check alike. Throws if the master key is not the one. */
export function unwrapDataKey(orgId: string, row: { id: string; wrappedEnc: string; wrappedMac: string }, masterFor: (version: number) => Buffer): { enc: Buffer; mac: Buffer } {
  const open = (stored: string, column: "wrappedEnc" | "wrappedMac") => Buffer.from(openField(stored, masterFor, dataKeyBinding(orgId, row.id, column)), "base64");
  return { enc: open(row.wrappedEnc, "wrappedEnc"), mac: open(row.wrappedMac, "wrappedMac") };
}

const masterFrom = (env: Env, version: number): Buffer | null => {
  const key = Buffer.from(env[`FIELD_MASTER_KEY_V${version}`] ?? "", "base64");
  return key.length === 32 ? key : null;
};

export function checkDataKeys(keys: readonly StoredDataKey[], samples: readonly SealedSample[], env: Env): KeyCheck {
  const opened = new Map<string, Buffer>();
  const destroyed = new Set<string>();
  const missing = new Set<number>();
  let total = 0;
  for (const row of keys) {
    const at = `${row.organizationId}:${row.version}`;
    if (row.status === "DESTROYED") {
      destroyed.add(at);
      continue;
    }
    total++;
    try {
      const needed = versionOf(row.wrappedEnc);
      const master = masterFrom(env, needed);
      if (!master) {
        missing.add(needed);
        continue;
      }
      opened.set(at, unwrapDataKey(row.organizationId, row, () => master).enc);
    } catch {
      // the wrong master key, or a damaged stored key: counted as not opened
    }
  }

  let tried = 0;
  let good = 0;
  const failed = new Set<string>();
  for (const s of samples) {
    try {
      const at = `${s.organizationId}:${versionOf(s.stored)}`;
      if (destroyed.has(at)) continue; // shut on purpose
      tried++;
      const key = opened.get(at);
      if (!key) throw new Error("no key");
      openField(s.stored, () => key, { orgId: s.organizationId, table: s.table, column: s.column, rowId: s.rowId }); // the number itself is thrown away
      good++;
    } catch {
      failed.add(`${s.table}.${s.column}`);
    }
  }
  return { keys: total, opened: opened.size, destroyed: destroyed.size, missing: [...missing].sort((a, b) => a - b), samples: tried, samplesOpened: good, failedColumns: [...failed].sort() };
}

export const keyCheckPassed = (c: KeyCheck) => c.opened === c.keys && c.samplesOpened === c.samples && c.failedColumns.length === 0;

export function describeKeyCheck(c: KeyCheck): string[] {
  const skipped = c.destroyed ? [`${c.destroyed} destroyed company key(s) were skipped.`] : [];
  if (!c.keys && !c.samples) return ["Encryption key: nothing is sealed yet, so the key was not tested.", ...skipped];
  const out = [`${keyCheckPassed(c) ? "✔" : "✘"} Encryption key: ${c.opened} of ${c.keys} company key(s) opened, ${c.samplesOpened} of ${c.samples} sealed sample value(s) opened.`];
  for (const v of c.missing) out.push(`✘ FIELD_MASTER_KEY_V${v} is needed by this backup and is not set here (or is not 32 bytes in base64).`);
  if (c.failedColumns.length) out.push(`✘ Could not open: ${c.failedColumns.join(", ")}.`);
  return [...out, ...skipped];
}

export const DATA_KEYS_QUERY = `select id, "organizationId", version, "wrappedEnc", "wrappedMac", status::text as status from "OrganizationDataKey"`;

/** One sealed value for each company in each sealed column, the columns the app seals on write and the national ID number. */
export function sealedSampleQuery(): string {
  const one = (table: string, column: string, value: string) =>
    `(select distinct on ("organizationId") '${table}' as "table", '${column}' as "column", id as "rowId", "organizationId", ${value} as stored from "${table}" where ${value} like 'enc:%' order by "organizationId", id)`;
  const parts = [
    ...Object.entries(SEALED_COLUMNS).flatMap(([table, columns]) => columns.map((c) => one(table, c, `"${c}"`))),
    ...Object.entries(SEALED_JSON).flatMap(([table, json]) => Object.entries(json).flatMap(([column, keys]) => keys.map((k) => one(table, `${column}.${k}`, `"${column}"->>'${k}'`)))),
    one("Employee", "ninEnc", `"ninEnc"`),
  ];
  return parts.join(" union all ");
}
