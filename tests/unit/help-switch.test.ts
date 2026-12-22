import { describe, expect, it } from "vitest";
import { helpCentreEnabled } from "@/lib/help/switch";

/**
 * The Help Centre ships OFF (CLAUDE.md rule 8; the founder's answer 4 of 2026-12-19: a server setting HELP_CENTRE=on, default OFF, no migration).
 * Only the exact word "on" turns it on, so a typo or a vague value can never switch it on by accident.
 */
describe("the Help Centre switch", () => {
  it("is OFF when nothing is set", () => {
    expect(helpCentreEnabled({})).toBe(false);
    expect(helpCentreEnabled({ HELP_CENTRE: undefined })).toBe(false);
    expect(helpCentreEnabled({ HELP_CENTRE: "" })).toBe(false);
  });
  it("is ON only for the word on (any capitals, spaces around it ignored)", () => {
    expect(helpCentreEnabled({ HELP_CENTRE: "on" })).toBe(true);
    expect(helpCentreEnabled({ HELP_CENTRE: "ON" })).toBe(true);
    expect(helpCentreEnabled({ HELP_CENTRE: "  On " })).toBe(true);
  });
  it("is OFF for anything else, including values that look like yes", () => {
    for (const v of ["off", "0", "1", "true", "yes", "enabled", "onn", "no", "false"]) expect(helpCentreEnabled({ HELP_CENTRE: v }), v).toBe(false);
  });
});
