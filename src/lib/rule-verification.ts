/**
 * Which statutory rules have been verified. Pure: no database, no framework.
 *
 * The bureau's Statutory Rule Library has HR and Finance each sign a rule version (neither the person who proposed it), and pins what they signed with a
 * checksum of the rule's content. A rule a client is about to be paid on is VERIFIED when its content is exactly what HR and Finance both signed, in a
 * release that has not been withdrawn. How the rule reached the client (published to it, or copied when it was onboarded) does not matter: only what it says.
 * A rule that was never put through the library (a "baseline"), or was changed after it was signed, is NOT verified.
 */
export type RuleKind = "TAX" | "PENSION" | "EMPLOYER_COST" | "MINIMUM_WAGE" | "NHF";
/** The kinds every production client must have verified. The minimum wage is a fourth kind that is added for a company it applies to (requiredKindsFor), which is what the payroll gate asks for since slice 1b-C (docs/plans/minimum-wage-gate-1b-c.md). */
export const REQUIRED_RULE_KINDS = ["TAX", "PENSION", "EMPLOYER_COST"] as const satisfies readonly RuleKind[];

/** Said whenever the statutory minimum wage is among the reasons a payroll is stopped: the only way the requirement goes away is the two-person switch-off (the founder's decision, 2026-12-16). It never makes an unverified rule verified. */
export const MINIMUM_WAGE_SWITCH_OFF_HINT =
  "If the minimum wage requirement does not apply to this company, it can be switched off on the Minimum wage page; a second person has to approve that.";
/**
 * Said when payroll is stopped for a company that has NO bureau but has been marked as a production company (docs/plans/minimum-wage-standalone-gaps.md, gap 1, the founder's choice of 2026-12-19).
 * The rules are verified in a bureau's Statutory Rule Library, so such a company has nothing to be verified against. There is no override.
 */
export const NO_BUREAU_LIBRARY_MESSAGE =
  "This company has no bureau, so its statutory rules cannot be verified. Payroll for a production company needs a bureau's Statutory Rule Library.";
/** Said on the Minimum wage page of a company with no bureau: nobody can name an approver for it, but a second Company Administrator already approves by role (plan gap 2). */
export const NO_BUREAU_APPROVER_HINT =
  "This company has no bureau, so no approver can be named for it. If the requirement has to be switched off, appoint a second Company Administrator, who can approve by role.";
export const RULE_KIND_NAMES: Record<RuleKind, string> = { TAX: "PAYE", PENSION: "pension", EMPLOYER_COST: "employer contribution", MINIMUM_WAGE: "statutory minimum wage (pay floor)", NHF: "NHF contribution rate" };

/**
 * The kinds that must be verified for a company: the three that are always required, the statutory minimum wage when it applies to the company (the founder's decision, 2026-12-13),
 * and the NHF rate when the payroll would actually take it: a rate above zero and someone who has chosen to contribute (the founder's decision, 2026-12-29).
 */
export function requiredKindsFor(company: { minimumWageApplies: boolean; nhfApplies?: boolean }): readonly RuleKind[] {
  return [...REQUIRED_RULE_KINDS, ...(company.minimumWageApplies ? (["MINIMUM_WAGE"] as const) : []), ...(company.nhfApplies ? (["NHF"] as const) : [])];
}

/** A bureau release as it is stored (with its signatures), in the shape the verdicts read. Both the payroll gate and the company's Minimum wage page build their facts with releaseFactsOf, so they cannot disagree. */
export interface ReleaseRow {
  kind: RuleKind;
  version: string;
  checksum: string;
  status: "PROPOSED" | "VERIFIED" | "PUBLISHED" | "WITHDRAWN";
  verifications: ReadonlyArray<{ slot: "HR" | "FINANCE"; verifierName: string; createdAt: Date; checksum: string }>;
}

export function releaseFactsOf(rows: readonly ReleaseRow[]): ReleaseFact[] {
  return rows.map((r) => ({
    kind: r.kind,
    version: r.version,
    checksum: r.checksum,
    status: r.status,
    signatures: r.verifications.map((v) => ({ slot: v.slot, name: v.verifierName, at: v.createdAt, checksum: v.checksum })),
  }));
}

export interface InForceRule {
  kind: RuleKind;
  label: string;
  version: string;
  /** A fingerprint of everything that decides what the rule does. */
  fingerprint: string;
}

export interface Signature {
  slot: "HR" | "FINANCE";
  name: string;
  at: Date;
  /** The fingerprint of the rule at the moment this person signed it. */
  checksum: string;
}

export interface ReleaseFact {
  kind: RuleKind;
  version: string;
  checksum: string;
  status: "PROPOSED" | "VERIFIED" | "PUBLISHED" | "WITHDRAWN";
  signatures: readonly Signature[];
}

export interface RuleVerdict {
  kind: RuleKind;
  label: string;
  verified: boolean;
  reason: string;
  signedBy: Array<{ slot: "HR" | "FINANCE"; name: string; at: Date }>;
}

/** Higher is closer to verified, so the best of several matching releases decides what is reported. */
const RANK: Record<ReleaseFact["status"], number> = { PUBLISHED: 3, VERIFIED: 3, PROPOSED: 2, WITHDRAWN: 1 };

function bothSigned(r: ReleaseFact): boolean {
  const ok = r.signatures.filter((s) => s.checksum === r.checksum);
  return ok.some((s) => s.slot === "HR") && ok.some((s) => s.slot === "FINANCE");
}

/** The verdict for each required kind, in order. `inForce` holds the rule in force on the date for each kind; a missing kind is a failure. */
export function assessRules(inForce: Partial<Record<RuleKind, InForceRule>>, releases: readonly ReleaseFact[], kinds: readonly RuleKind[] = REQUIRED_RULE_KINDS): RuleVerdict[] {
  return kinds.map((kind): RuleVerdict => {
    const rule = inForce[kind];
    if (!rule) return { kind, label: RULE_KIND_NAMES[kind], verified: false, reason: `There is no ${RULE_KIND_NAMES[kind]} rule in force on this date.`, signedBy: [] };

    const same = releases.filter((r) => r.kind === kind && r.checksum === rule.fingerprint);
    const signed = same.find((r) => (r.status === "VERIFIED" || r.status === "PUBLISHED") && bothSigned(r));
    if (signed) {
      const by = (slot: "HR" | "FINANCE") => signed.signatures.find((s) => s.slot === slot && s.checksum === signed.checksum)!;
      const hr = by("HR");
      const fin = by("FINANCE");
      return {
        kind,
        label: rule.label,
        verified: true,
        reason: `Verified by HR (${hr.name}) and Finance (${fin.name}).`,
        signedBy: [hr, fin].map((s) => ({ slot: s.slot, name: s.name, at: s.at })),
      };
    }

    const fail = (reason: string): RuleVerdict => ({ kind, label: rule.label, verified: false, reason, signedBy: [] });
    const best = [...same].sort((a, b) => RANK[b.status] - RANK[a.status])[0];
    if (best?.status === "PROPOSED") return fail(`Waiting for HR and Finance (${new Set(best.signatures.filter((s) => s.checksum === best.checksum).map((s) => s.slot)).size} of 2 signed).`);
    if (best?.status === "WITHDRAWN") return fail("Its verification was withdrawn.");
    if (best) return fail("It is not signed by both HR and Finance.");
    if (releases.some((r) => r.kind === kind && r.version === rule.version))
      return fail("Changed since it was verified: the rule held no longer matches what HR and Finance signed.");
    return fail("Never put through verification in the Statutory Rule Library.");
  });
}
