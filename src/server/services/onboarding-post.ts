import type { Prisma } from "@prisma/client";
import type { Ctx } from "@/lib/auth/context";
import { normaliseState } from "@/lib/nigeria-states";
import { watDate } from "@/lib/payroll/hourly";
import { readOnboardingWorkbook } from "@/lib/bulk-onboarding/reader";
import { planPosting, type PlanClient, type PlanSite, type PostPlan } from "@/lib/bulk-onboarding/post-plan";
import { validateOnboarding } from "@/lib/bulk-onboarding/validate";
import { assertCan, BusinessError, db, toJson, type Tx } from "./_base";
import { logAudit } from "./audit";
import { beatSchema, clientSchema, contractSchema, createBeatRecord, createClientRecord, createContractRecord } from "./clients";
import { loadOwned, loadReference, openFile, requireOn, shape, type PostSummary } from "./onboarding-batch";
import { createStructureInTx, structureSchema } from "./structures";

/**
 * Bulk onboarding, phase 3a (docs/plans/bulk-onboarding.md, section 4c): POST the setup sheets of a checked workbook: clients, contracts, sites with their quota, and salary structures.
 *
 *  - A DIFFERENT person from the uploader posts (checked here, on the server), holding the right to post and the rights of what is made (client.manage, structure.manage).
 *  - The stored file is read and checked AGAIN now; one error stops everything before anything is made. What is made is worked out by the same pure planner the preview uses.
 *  - A client that already exists, a contract, a site or a structure that is already there is NEVER changed: it is listed as "already there".
 *  - Salary structures are made as DRAFT; someone with the structure right activates them. Nothing here touches pay, tax or any employee.
 *  - One transaction for each client (its contract, sites, quota and structures together or not at all). A ledger row for each record, and one "unit" row for each finished client, make posting
 *    repeatable: if it stops half-way, the clients already done stay, and posting again skips them and carries on.
 *  - Audit entries carry ids, codes and counts, never a name or a contact.
 */
const TX = { timeout: 60_000, maxWait: 10_000 } as const;
/** A posting that started more than this long ago and never finished (the server stopped) may be taken up again. */
const STALE_MS = 30 * 60_000;

type Unit = { kind: "CLIENT" | "CONTRACT" | "SITE" | "QUOTA" | "STRUCTURE_PARENT" | "STRUCTURE"; key: string; id: string | null; outcome: "CREATED" | "EXISTS" };

const codePart = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 20);

/** What stops a posting before anything is made: a missing job category or a structure code that is taken. Messages carry codes and grades only. */
async function preflight(ctx: Ctx, plan: PostPlan): Promise<{ categories: Map<string, { id: string; code: string }> }> {
  const cats = await db.employeeCategory.findMany({ where: { organizationId: ctx.orgId }, select: { id: true, code: true, name: true } });
  const categories = new Map(cats.map((c) => [c.name.toLowerCase(), { id: c.id, code: c.code }]));
  const grades = new Set<string>();
  for (const s of plan.sites) for (const q of s.quotas) grades.add(q.grade);
  for (const g of plan.structures) for (const r of g.roles) grades.add(r.grade);
  const missing = [...grades].filter((g) => !categories.has(g.toLowerCase()));
  if (missing.length) throw new BusinessError(`These grades are not job categories in your company yet: ${missing.join(", ")}. Add them under Settings, then post again.`);
  const wanted: string[] = [];
  for (const g of plan.structures) {
    wanted.push(`${codePart(g.clientCode)}-STR`);
    for (const r of g.roles) if (!r.exists) wanted.push(`${codePart(g.clientCode)}-${codePart(categories.get(r.grade.toLowerCase())!.code)}`);
  }
  if (wanted.length) {
    const taken = await db.salaryStructure.findMany({ where: { organizationId: ctx.orgId, code: { in: wanted } }, select: { code: true, clientId: true, parentId: true } });
    // a client's own "-STR" parent from an earlier posting is reused, not a clash; anything else with these codes is
    const clash = taken.filter((t) => !(t.code.endsWith("-STR") && t.clientId && !t.parentId)).map((t) => t.code);
    if (clash.length) throw new BusinessError(`Salary structure codes already in use by another structure: ${clash.join(", ")}. Nothing was posted. Rename or remove those structures, or tell your administrator.`);
  }
  return { categories };
}

/** Makes one client's records inside the caller's transaction and returns the ledger lines. Everything already there is left exactly as it is. */
async function postClient(ctx: Ctx, tx: Tx, batchId: string, plan: PostPlan, c: PlanClient, categories: Map<string, { id: string; code: string }>): Promise<Unit[]> {
  const units: Unit[] = [];
  const existingClient = await tx.client.findFirst({ where: { organizationId: ctx.orgId, code: c.code } });
  const client = existingClient ?? (await createClientRecord(ctx, tx, clientSchema.parse({ code: c.code, name: c.name, status: c.status, contactPerson: c.contactPerson, email: c.email, startDate: c.startDate }), { idsOnlyAudit: true }));
  units.push({ kind: "CLIENT", key: c.code, id: client.id, outcome: existingClient ? "EXISTS" : "CREATED" });

  const existingContract = await tx.contract.findFirst({ where: { organizationId: ctx.orgId, contractNumber: c.contract.number } });
  if (existingContract && existingContract.clientId !== client.id) throw new BusinessError(`Contract ${c.contract.number} already belongs to another client. Nothing was posted for client ${c.code}.`);
  const contract =
    existingContract ??
    (await createContractRecord(ctx, tx, contractSchema.parse({ clientId: client.id, contractNumber: c.contract.number, name: c.contract.name, startDate: c.contract.start, endDate: c.contract.end ?? undefined, status: c.contract.status }), { idsOnlyAudit: true }));
  units.push({ kind: "CONTRACT", key: c.contract.number, id: contract.id, outcome: existingContract ? "EXISTS" : "CREATED" });

  for (const site of plan.sites.filter((s: PlanSite) => s.clientCode === c.code)) {
    const found = await tx.beat.findFirst({ where: { organizationId: ctx.orgId, code: site.code } });
    if (found) {
      if (found.clientId !== client.id) throw new BusinessError(`Site ${site.code} already belongs to another client. Nothing was posted for client ${c.code}.`);
      units.push({ kind: "SITE", key: site.code, id: found.id, outcome: "EXISTS" });
      for (const q of site.quotas) units.push({ kind: "QUOTA", key: `${site.code}|${q.grade.toLowerCase()}|${q.shift}`, id: null, outcome: "EXISTS" });
      continue;
    }
    const beat = await createBeatRecord(
      ctx,
      tx,
      beatSchema.parse({ contractId: contract.id, code: site.code, name: site.name, region: site.region, state: normaliseState(site.state) ?? site.state, lga: site.lga, address: site.address, approvedStrength: site.approvedStrength, startDate: site.startDate }),
      { idsOnlyAudit: true },
    );
    units.push({ kind: "SITE", key: site.code, id: beat.id, outcome: "CREATED" });
    const rows = site.quotas.map((q) => ({ organizationId: ctx.orgId, beatId: beat.id, categoryId: categories.get(q.grade.toLowerCase())!.id, shift: q.shift, headcount: q.headcount, hoursPerWeek: q.hoursPerWeek, onboardingBatchId: batchId }));
    await tx.siteQuota.createMany({ data: rows });
    for (const q of site.quotas) units.push({ kind: "QUOTA", key: `${site.code}|${q.grade.toLowerCase()}|${q.shift}`, id: null, outcome: "CREATED" });
    await logAudit(ctx, { action: "SITE_QUOTA_CREATE", entity: "Beat", entityId: beat.id, newValue: { rows: rows.length, approvedStrength: site.approvedStrength, fields: ["quota"] } }, tx);
  }

  const group = plan.structures.find((g) => g.clientCode === c.code);
  if (group) {
    let parent = await tx.salaryStructure.findFirst({ where: { organizationId: ctx.orgId, clientId: client.id, parentId: null, isDefault: false }, orderBy: { createdAt: "asc" } });
    let parentOutcome: "CREATED" | "EXISTS" = "EXISTS";
    const toMake = group.roles.filter((r) => !r.exists);
    if (!parent && toMake.length) {
      const first = toMake[0];
      parent = await createStructureInTx(
        ctx,
        tx,
        structureSchema.parse({
          code: `${codePart(c.code)}-STR`,
          name: group.parentName.length >= 3 ? group.parentName : `${c.code} salary structure`,
          description: "Made from the bulk onboarding workbook (the first grade's split). Draft until activated.",
          effectiveFrom: first.effectiveFrom,
          components: first.components.map((x) => ({ code: x.code, name: x.name, calcType: "PERCENTAGE", percentage: Number(x.percentage), taxable: x.taxable, pensionable: x.pensionable })),
          activate: false,
          clientId: client.id,
        }),
        { idsOnlyAudit: true },
      );
      parentOutcome = "CREATED";
    }
    if (parent) units.push({ kind: "STRUCTURE_PARENT", key: c.code, id: parent.id, outcome: parentOutcome });
    for (const role of group.roles) {
      const key = `${c.code}|${role.grade.toLowerCase()}`;
      if (role.exists || !parent) {
        units.push({ kind: "STRUCTURE", key, id: null, outcome: "EXISTS" });
        continue;
      }
      const cat = categories.get(role.grade.toLowerCase())!;
      const made = await createStructureInTx(
        ctx,
        tx,
        structureSchema.parse({
          code: `${codePart(c.code)}-${codePart(cat.code)}`,
          name: `${c.name} — ${role.grade}`,
          description: "Made from the bulk onboarding workbook. Draft until activated.",
          effectiveFrom: role.effectiveFrom,
          effectiveTo: role.effectiveTo ?? undefined,
          components: role.components.map((x) => ({ code: x.code, name: x.name, calcType: "PERCENTAGE", percentage: Number(x.percentage), taxable: x.taxable, pensionable: x.pensionable })),
          activate: false,
          parentId: parent.id,
          categoryId: cat.id,
        }),
        { idsOnlyAudit: true },
      );
      units.push({ kind: "STRUCTURE", key, id: made.id, outcome: "CREATED" });
    }
  }
  return units;
}

/** The "already there" structures of a plan are counted from the plan itself (the planner knows the company's records at the time of posting). */
async function reconcile(ctx: Ctx, batchId: string, plan: PostPlan): Promise<PostSummary> {
  const items = await db.onboardingPostedItem.groupBy({ by: ["kind", "outcome"], where: { batchId, organizationId: ctx.orgId }, _count: { _all: true } });
  const n = (kind: string, outcome: "CREATED" | "EXISTS") => items.find((i) => i.kind === kind && i.outcome === outcome)?._count._all ?? 0;
  const line = (file: number, kind: string) => ({ file, created: n(kind, "CREATED"), exists: n(kind, "EXISTS") });
  const kinds = {
    clients: line(plan.counts.clients.file, "CLIENT"),
    contracts: line(plan.counts.contracts.file, "CONTRACT"),
    sites: line(plan.counts.sites.file, "SITE"),
    quotas: line(plan.counts.quotas.file, "QUOTA"),
    structures: line(plan.counts.structures.file, "STRUCTURE"),
  };
  const balanced = Object.values(kinds).every((k) => k.created + k.exists === k.file);
  return { kinds, notPosted: plan.notPosted, balanced, finishedAt: new Date().toISOString() };
}

/**
 * Posts the setup sheets of a READY (or half-posted) batch. Returns the batch view. Throws before anything is made if the person may not post, the file fails its check again, or a job
 * category or structure code is missing or taken. If posting stops part-way the batch is POST_FAILED and posting again resumes.
 */
export async function postOnboardingBatch(ctx: Ctx, id: string) {
  assertCan(ctx, "onboarding.post");
  assertCan(ctx, "client.manage");
  assertCan(ctx, "structure.manage");
  await requireOn(ctx);
  const batch = await loadOwned(ctx, id);
  if (batch.uploadedByUserId === ctx.userId) throw new BusinessError("A different person must post this workbook: the person who uploaded it cannot also post it.");
  if (batch.status === "SETUP_POSTED") throw new BusinessError("This workbook has already been posted.");
  if (batch.status === "DISCARDED") throw new BusinessError("That upload was discarded.");
  const previous = batch.status;
  const stale = batch.status === "POSTING" && batch.postStartedAt && Date.now() - batch.postStartedAt.getTime() > STALE_MS;
  const claimable: Prisma.OnboardingBatchWhereInput = stale
    ? { id: batch.id, organizationId: ctx.orgId, status: "POSTING", postStartedAt: batch.postStartedAt }
    : { id: batch.id, organizationId: ctx.orgId, status: { in: ["READY", "POST_FAILED"] } };
  if (batch.status !== "READY" && batch.status !== "POST_FAILED" && !stale) {
    throw new BusinessError(batch.status === "POSTING" ? "This workbook is being posted right now." : "Only a workbook that passed its check can be posted. Fix the errors and check it again.");
  }
  const claimed = await db.onboardingBatch.updateMany({
    where: claimable,
    data: { status: "POSTING", postStartedAt: new Date(), postError: null, postedBy: ctx.name, postedByUserId: ctx.userId, postAttempts: { increment: 1 } },
  });
  if (claimed.count !== 1) throw new BusinessError("This workbook is being posted right now.");
  const back = async (message: string, status: "READY" | "POST_FAILED") => {
    await db.onboardingBatch.update({ where: { id: batch.id }, data: { status, postError: message.slice(0, 500) } });
  };
  const fallback: "READY" | "POST_FAILED" = previous === "POST_FAILED" || stale ? "POST_FAILED" : "READY";
  await logAudit(ctx, { action: "ONBOARDING_POST_STARTED", entity: "OnboardingBatch", entityId: batch.id, newValue: { attempt: batch.postAttempts + 1, fields: ["status"] } });

  let plan: PostPlan;
  let categories: Map<string, { id: string; code: string }>;
  try {
    const parsed = await readOnboardingWorkbook(await openFile(ctx, batch));
    const reference = await loadReference(ctx.orgId);
    const result = validateOnboarding(parsed, reference);
    if (parsed.fatal.length || result.totalErrors > 0) {
      throw new BusinessError(`The file no longer passes its check (${result.totalErrors} error(s)). Nothing was posted. Check it again and fix what is listed.`);
    }
    plan = planPosting(parsed, { today: watDate(new Date()), existing: reference.existing });
    ({ categories } = await preflight(ctx, plan));
  } catch (e) {
    await back(e instanceof BusinessError ? e.message : "The file could not be read for posting. Nothing was posted.", fallback);
    throw e;
  }

  const done = new Set((await db.onboardingPostedItem.findMany({ where: { batchId: batch.id, kind: "UNIT" }, select: { naturalKey: true } })).map((u) => u.naturalKey));
  for (const c of plan.clients) {
    if (done.has(c.code)) continue;
    try {
      await db.$transaction(async (tx) => {
        const units = await postClient(ctx, tx, batch.id, plan, c, categories);
        await tx.onboardingPostedItem.createMany({
          data: [...units, { kind: "UNIT" as const, key: c.code, id: null, outcome: "CREATED" as const }].map((u) => ({ batchId: batch.id, organizationId: ctx.orgId, kind: u.kind, naturalKey: u.key, entityId: u.id, outcome: u.outcome })),
        });
      }, TX);
    } catch (e) {
      const msg = e instanceof BusinessError ? e.message : `Posting stopped at client ${c.code}. Nothing was made for it; the clients before it were posted. Try again, and if it keeps failing, tell your administrator.`;
      await back(msg, "POST_FAILED");
      await logAudit(ctx, { action: "ONBOARDING_POST_FAILED", entity: "OnboardingBatch", entityId: batch.id, newValue: { clientCode: c.code, fields: ["status"] } });
      throw new BusinessError(msg);
    }
  }

  const summary = await reconcile(ctx, batch.id, plan);
  await db.$transaction(async (tx) => {
    await tx.onboardingBatch.update({ where: { id: batch.id }, data: { status: "SETUP_POSTED", postedAt: new Date(), postSummary: toJson(summary), postError: null } });
    await logAudit(
      ctx,
      { action: "ONBOARDING_POSTED", entity: "OnboardingBatch", entityId: batch.id, newValue: { clients: summary.kinds.clients, contracts: summary.kinds.contracts, sites: summary.kinds.sites, quotas: summary.kinds.quotas, structures: summary.kinds.structures, balanced: summary.balanced, fields: ["status"] } },
      tx,
    );
  });
  return shape(await loadOwned(ctx, id));
}
