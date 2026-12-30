/**
 * D8-5 (docs/plans/d8-foundation.md): the logic of the hook that opens sealed bank, tax and pension numbers wherever they are READ, so that nothing that reads them has to know they can be sealed.
 * Pure: no database, no environment. src/lib/db.ts wires it into the database client; the key service (src/server/services/field-keys.ts) is what actually opens a value.
 *
 * Two jobs:
 *  - `planFor` widens a query that SELECTS a sealed column so that the row's id and company come back too (a sealed value is bound to them and cannot be opened without them), and remembers
 *    what it added; `openResult` takes those back out of what the caller sees.
 *  - `openResult` walks what came back, through any depth of nested includes, and replaces each sealed value with the number it holds. An old, unsealed value is left exactly as it is.
 *
 * It never lets sealed text through as if it were a number: a sealed value it cannot place, or cannot open, stops the request with an error.
 *
 * What it does not do: write. Sealing on write, back-filling old rows and searching a sealed column are later steps; until then everything still writes plain numbers.
 */

export class SealedReadError extends Error {
  constructor(message = "A sealed value was read without its row id and company, so it cannot be opened.") {
    super(message);
    this.name = "SealedReadError";
  }
}

/** The columns that may hold a sealed value. Each model must have `id` and `organizationId`: they are what a sealed value is bound to. */
export const SEALED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  Employee: ["accountNumber", "taxId", "pensionPin"],
  PayrollRecord: ["accountNumber", "taxId", "pensionPin"],
  PaymentTransaction: ["accountNumber"],
  // the secret behind a person's authenticator app (docs/plans/two-step-secret-sealing.md)
  User: ["totpSecret"],
};

/**
 * Numbers held INSIDE a JSON column: model -> JSON column -> the keys in it that hold a number. A change request keeps the old and the new account number, tax ID or pension PIN this way.
 * Each is sealed on its own, bound to the column and the key (for example "proposed.accountNumber").
 */
export const SEALED_JSON: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  EmployeeChangeRequest: {
    proposed: ["accountNumber", "taxId", "pensionPin"],
    previous: ["accountNumber", "taxId", "pensionPin"],
  },
};

export type Place = { table: string; column: string; rowId: string };
export type Opener = (orgId: string, place: Place, stored: string) => Promise<string | null>;

/** model -> relation field -> the model it points to. */
export type RelationMap = Record<string, Record<string, string>>;
export type Plan = { inject: string[]; children: Record<string, Plan> };

const NO_PLAN: Plan = { inject: [], children: {} };
const NEEDED = ["id", "organizationId"] as const;

export function buildRelations(models: ReadonlyArray<{ name: string; fields: ReadonlyArray<{ name: string; kind: string; type: string }> }>): RelationMap {
  const out: RelationMap = {};
  for (const m of models) {
    const r: Record<string, string> = {};
    for (const f of m.fields) if (f.kind === "object") r[f.name] = f.type;
    out[m.name] = r;
  }
  return out;
}

const entriesCache = new WeakMap<RelationMap, Map<string, Array<[string, string]>>>();
export function relationsOf(rel: RelationMap, model: string): Array<[string, string]> {
  let m = entriesCache.get(rel);
  if (!m) entriesCache.set(rel, (m = new Map()));
  let e = m.get(model);
  if (!e) m.set(model, (e = Object.entries(rel[model] ?? {})));
  return e;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Widens `args` (the arguments of a query on `model`) and says what it added. The caller's own object is never changed. */
export function planFor(model: string, args: unknown, rel: RelationMap): { args: unknown; plan: Plan } {
  if (!isObject(args)) return { args, plan: NO_PLAN };
  const out: Record<string, unknown> = { ...args };
  const plan: Plan = { inject: [], children: {} };
  for (const key of ["select", "include"] as const) {
    const block = args[key];
    if (!isObject(block)) continue;
    const next: Record<string, unknown> = { ...block };
    if (key === "select" && [...(SEALED_COLUMNS[model] ?? []), ...Object.keys(SEALED_JSON[model] ?? {})].some((c) => next[c])) {
      for (const k of NEEDED)
        if (!next[k]) {
          next[k] = true;
          plan.inject.push(k);
        }
    }
    for (const [field, target] of relationsOf(rel, model)) {
      const v = next[field];
      if (!isObject(v)) continue; // `true` (or absent) returns whole rows, which already carry the id and company
      const child = planFor(target, v, rel);
      next[field] = child.args;
      plan.children[field] = child.plan;
    }
    out[key] = next;
  }
  return { args: out, plan };
}

/** Opens every sealed value in `value` (a row, a list of rows, or nothing), in place, then takes out what `planFor` added. */
export async function openResult(model: string, value: unknown, plan: Plan, rel: RelationMap, open: Opener): Promise<void> {
  if (Array.isArray(value)) {
    for (const v of value) await openResult(model, v, plan, rel, open);
    return;
  }
  if (!isObject(value)) return;
  for (const col of SEALED_COLUMNS[model] ?? []) {
    const stored = value[col];
    if (typeof stored !== "string" || !stored.startsWith("enc:")) continue;
    const rowId = value.id;
    const orgId = value.organizationId;
    if (typeof rowId !== "string" || typeof orgId !== "string") throw new SealedReadError();
    const plain = await open(orgId, { table: model, column: col, rowId }, stored);
    if (plain === null) throw new SealedReadError("A sealed value could not be opened.");
    value[col] = plain;
  }
  for (const [col, keys] of Object.entries(SEALED_JSON[model] ?? {})) {
    const json = value[col];
    if (!isObject(json)) continue;
    let copy: Record<string, unknown> | null = null;
    for (const k of keys) {
      const stored = json[k];
      if (typeof stored !== "string" || !stored.startsWith("enc:")) continue;
      const rowId = value.id;
      const orgId = value.organizationId;
      if (typeof rowId !== "string" || typeof orgId !== "string") throw new SealedReadError();
      const plain = await open(orgId, { table: model, column: `${col}.${k}`, rowId }, stored);
      if (plain === null) throw new SealedReadError("A sealed value could not be opened.");
      (copy ??= { ...json })[k] = plain;
    }
    if (copy) value[col] = copy;
  }
  for (const [field, target] of relationsOf(rel, model)) {
    const child = value[field];
    if (child !== null && typeof child === "object") await openResult(target, child, plan.children[field] ?? NO_PLAN, rel, open);
  }
  for (const k of plan.inject) delete value[k];
}
