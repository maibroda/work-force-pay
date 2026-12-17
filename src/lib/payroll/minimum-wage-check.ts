/**
 * The pay-run warning for pay below the statutory minimum wage (docs/plans/minimum-wage-pay-warning.md; the founder's four answers of 2026-12-17). Pure: no database, no framework.
 *
 * It compares the person's FULL-MONTH pay (never what a part month earned) with the floor of the minimum wage rule in force, and gives one WARNING when the pay is strictly below it. It only warns:
 * the pay is not changed, nothing is blocked, and there is no bypass. No figure is built in: the floor, the state amounts, the counted components, the categories and the exemptions note all come
 * from the rule it is given (a statutory setting held as data, CLAUDE.md rule 3). The floor itself is worked out by the shared functions in src/lib/minimum-wage.ts, the same ones the rule's own page uses.
 *
 * With sites in several states the HIGHEST floor among them applies (answer 2). Hourly-only people and people with no pay are left out by the caller (answer 3). A rule that is not verified still warns,
 * and the sentence says so (answer 4). All money is whole kobo.
 */
import { countedPayKobo, floorFor, isBelowFloor, type MinimumWageRuleInput } from "../minimum-wage";
import { subKobo, type Kobo } from "../money-exact";
import { naira } from "./hourly-minimum";

export interface MinimumWageCheckInput {
  employeeId: string;
  /** How the person is named in the sentence, for example "EMP-000012 Ada Test". */
  label: string;
  /** The rule in force on the period's end date. */
  rule: MinimumWageRuleInput;
  /** Whether the rule has been signed by HR and Finance and is unchanged since (the shared verdict). */
  verified: boolean;
  /** The person's category code; null when the person has none (a rule that covers only some categories then skips them). */
  category: string | null;
  /** The person's FULL-MONTH pay at the rate in force (never the part-month earned amount). */
  rateKobo: Kobo;
  /** The full-month amount of each pay component. Required when the rule lists the components that count; ignored when it does not. */
  components: ReadonlyArray<{ code: string; kobo: Kobo }> | null;
  /** The sites the person was paid at this month, with each site's state (null when the site has none). */
  sites: ReadonlyArray<{ name: string; state: string | null }>;
}

export interface MinimumWageFinding {
  employeeId: string;
  category: "SALARY";
  severity: "WARNING";
  code: "BELOW_MINIMUM_WAGE";
  message: string;
}

export function minimumWageFinding(i: MinimumWageCheckInput): MinimumWageFinding | null {
  // the pay that counts: the whole full-month pay when the rule lists no components, otherwise only the listed ones
  let counted: Kobo;
  if (i.rule.countedComponents.length === 0) counted = i.rateKobo;
  else {
    if (!i.components) throw new Error("The minimum wage rule lists the pay components that count, so the person's full-month components are needed to check the pay.");
    counted = countedPayKobo(i.components, i.rule.countedComponents);
  }
  // the floor: the highest among the sites (answer 2); no site, or a site with no state, gives the national figure
  const places = i.sites.length ? i.sites : [{ name: "", state: null }];
  const floors = places.map((s) => ({ site: s, f: floorFor(i.rule, { state: s.state, category: i.category }) }));
  if (!floors.every((x) => x.f.applies)) return null; // a category the rule does not cover
  floors.sort((a, b) => (b.f.kobo === a.f.kobo ? a.site.name.localeCompare(b.site.name) : b.f.kobo - a.f.kobo));
  const top = floors[0];
  if (!isBelowFloor(counted, top.f.kobo)) return null;
  const short = subKobo(top.f.kobo, counted);
  const where = top.site.name ? ` at ${top.site.name}${top.f.source === "STATE" && top.site.state ? ` in ${top.site.state}` : ""}` : "";
  const note = i.rule.exemptionsNote.trim() ? ` The rule's exemptions: ${i.rule.exemptionsNote.trim()}` : "";
  const caveat = i.verified ? "" : " This figure has not been verified.";
  return {
    employeeId: i.employeeId,
    category: "SALARY",
    severity: "WARNING",
    code: "BELOW_MINIMUM_WAGE",
    message: `${i.label}'s full-month pay counted towards the minimum wage is NGN ${naira(counted)}, which is NGN ${naira(short)} below the statutory minimum wage of NGN ${naira(top.f.kobo)} a month${where} (rule ${i.rule.version}). This is a warning only: the pay is not changed.${note}${caveat}`,
  };
}
