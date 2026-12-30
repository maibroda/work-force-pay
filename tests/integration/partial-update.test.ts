import { describe, expect, it } from "vitest";
import { isolatedOrg } from "../helpers";
import { addRequirement, updateRequirement } from "@/server/services/training";

/** An update that sends some fields changes those fields only. A field left out keeps what is saved: it is never reset to the form's starting value. */
describe("a partial update", () => {
  it("keeps the saved grace days when only the active switch is sent", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const r = await addRequirement(hr, { courseName: "First Aid", graceDays: 10 });
    const off = await updateRequirement(hr, r.id, { active: false });
    expect(off).toMatchObject({ active: false, graceDays: 10, courseName: "First Aid" });
  });
});
