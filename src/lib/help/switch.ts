/**
 * The Help Centre switch (plan docs/plans/user-manual.md, the founder's answer 4 of 2026-12-19; CLAUDE.md rule 8: new modules start OFF).
 *
 * It is a server setting, `HELP_CENTRE=on`, not a company setting, so it needs no migration and no table. Only the exact word "on" (any capitals, spaces around it ignored) switches
 * it on: "true", "1", "yes" or a typo leave it OFF. While it is OFF the Help pages say so and the sidebar shows no Help link.
 */
export function helpCentreEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.HELP_CENTRE ?? "").trim().toLowerCase() === "on";
}
