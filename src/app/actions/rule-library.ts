"use server";
import { actFor } from "./_run";
import * as lib from "@/server/services/rule-library";
import { BusinessError } from "@/server/services/_base";
import { minimumWageFormToInput } from "@/lib/minimum-wage-view";
const act = actFor("rule-library.ts");

type V = Record<string, unknown>;
const PATHS = ["/bureau/rules"];

/** The bureau enters a version of the statutory minimum wage in its own tables. It reaches clients only after HR and Finance sign it. A form that cannot be read is refused whole: nothing half-read is saved. */
export async function createMinimumWageRuleAction(v: V) {
  return act(
    "rules.manage",
    async (ctx) => {
      const read = minimumWageFormToInput(v);
      if (!read.input) throw new BusinessError(read.problems.join(" "));
      const rule = await lib.createMinimumWageRule(ctx, read.input);
      return { message: `Minimum wage version ${rule.version} is entered. Put it forward below so HR and Finance can verify it.` };
    },
    PATHS,
  );
}

export async function proposeReleaseAction(v: V) {
  return act(
    "rules.manage",
    async (ctx) => {
      // the form sends the rule as "KIND:id"
      const [kind, ruleId] = String(v.rule ?? "").split(":");
      const r = await lib.proposeRelease(ctx, { kind, ruleId, summary: String(v.summary ?? ""), source: String(v.source ?? ""), jurisdiction: String(v.jurisdiction ?? ""), category: String(v.category ?? "") } as never);
      return { message: `${r.label} proposed. It needs HR and Finance to verify it.`, redirectTo: `/bureau/rules/${r.id}` };
    },
    PATHS,
  );
}

export async function verifyReleaseAction(id: string, note?: string) {
  return act(
    "rules.verify",
    async (ctx) => {
      const r = await lib.verifyRelease(ctx, id, note ?? "");
      return { message: r.verified ? "Verified. Both HR and Finance have signed off, so it can be published." : "Your verification is recorded. The other sign-off is still needed." };
    },
    PATHS,
  );
}

export async function withdrawReleaseAction(id: string, reason?: string) {
  return act(
    "rules.manage",
    async (ctx) => {
      await lib.withdrawRelease(ctx, id, reason ?? "");
      return { message: "Release withdrawn." };
    },
    PATHS,
  );
}

export async function publishReleaseAction(id: string) {
  return act(
    "rules.manage",
    async (ctx) => {
      const results = await lib.publishRelease(ctx, id);
      const n = (o: string) => results.filter((r) => r.outcome === o).length;
      const failed = results.filter((r) => r.outcome === "FAILED");
      return {
        message: `Published to ${n("PUBLISHED")} client(s)${n("ALREADY_HELD") ? `, ${n("ALREADY_HELD")} already held it` : ""}${failed.length ? `. ${failed.length} could not take it: ${failed.map((f) => `${f.clientName} (${f.message})`).join("; ")}` : "."}`,
      };
    },
    PATHS,
  );
}
