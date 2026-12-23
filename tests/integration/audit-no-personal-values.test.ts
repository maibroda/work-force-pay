import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createBankAccount } from "@/server/services/bank-reconciliation";
import { createClient, updateClient } from "@/server/services/clients";
import { createEmployee } from "@/server/services/employees";
import { updateHrPolicy } from "@/server/services/hr-policy";
import { createVendor } from "@/server/services/payables";
import { addContact, addGuarantor, removeContact, updateContact, updateGuarantor, verifyGuarantor } from "@/server/services/personal-records";
import { isolatedOrg, uid } from "../helpers";

/**
 * docs/plans/audit-no-personal-values.md: real actions, with made-up values that are easy to spot, must leave none of those
 * values in the audit log, while still saying which record was touched and which fields changed.
 */
const rows = async (orgId: string, action: string) => db.auditLog.findMany({ where: { organizationId: orgId, action }, orderBy: { createdAt: "asc" } });
const written = async (orgId: string) => {
  const all = await db.auditLog.findMany({ where: { organizationId: orgId } });
  return JSON.stringify(all.map((r) => [r.oldValue, r.newValue]));
};
const expectAbsent = async (orgId: string, secrets: string[]) => {
  const text = (await written(orgId)).toLowerCase();
  for (const s of secrets) expect(text, `"${s}" reached the audit log`).not.toContain(s.toLowerCase());
};

describe("the audit log keeps no names, contact details or account numbers", () => {
  it("for a vendor and a company bank account: account numbers as their last four", async () => {
    const t = await isolatedOrg();
    const fin = t.ctx("FINANCE");
    const vendor = await createVendor(fin, {
      name: `Sample Supplies ${uid()}`, category: "OTHER", contactPerson: "Qqcontact Person", phone: "08000001111", email: "qq.vendor@sample.test",
      address: "1 Qqvendor Road", bankName: "Sample Bank", accountNumber: "1112223334", accountName: "QQVENDOR ACCOUNT",
    });
    const account = await createBankAccount(fin, { name: `Operating ${uid()}`, bankName: "Sample Bank", accountNumber: "5556667778", openingBalance: 0, openingDate: "2026-01-01" });

    await expectAbsent(t.org.id, ["1112223334", "5556667778", "Qqcontact", "08000001111", "qq.vendor@sample.test", "Qqvendor"]);
    const [v] = await rows(t.org.id, "VENDOR_CREATE");
    expect(v.entityId).toBe(vendor.id);
    expect(v.newValue).toMatchObject({ name: vendor.name, bankName: "Sample Bank", accountNumber: "****3334" });
    const [b] = await rows(t.org.id, "BANK_ACCOUNT_CREATE");
    expect(b.entityId).toBe(account.id);
    expect(b.newValue).toMatchObject({ accountNumber: "****7778" });
  });

  it("for a client's contact person, including which of those details changed", async () => {
    const t = await isolatedOrg();
    const admin = t.ctx("COMPANY_ADMIN");
    const name = `Sample Client ${uid()}`;
    const client = await createClient(admin, { name, contactPerson: "Qqfirst Contact", phone: "08000002222", email: "qq.client@sample.test", address: "2 Qqclient Road" });
    await updateClient(admin, client.id, { name, contactPerson: "Qqsecond Contact", phone: "08000002222", email: "qq.client@sample.test", address: "2 Qqclient Road" });

    await expectAbsent(t.org.id, ["Qqfirst", "Qqsecond", "08000002222", "qq.client@sample.test", "Qqclient"]);
    const [u] = await rows(t.org.id, "CLIENT_UPDATE");
    expect(u.newValue).toMatchObject({ name, personalFieldsChanged: ["contactPerson"] });
  });

  it("for the HR policy: no data protection officer and no reminder addresses, only counts", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    await updateHrPolicy(hr, { dpoName: "Qqofficer Sample", dpoEmail: "qq.officer@sample.test", dpoPhone: "08000003333", reminderExtraEmails: ["qq.reminder@sample.test"] });
    await updateHrPolicy(hr, { dpoPhone: "08000004444" });

    await expectAbsent(t.org.id, ["Qqofficer", "qq.officer@sample.test", "08000003333", "08000004444", "qq.reminder@sample.test"]);
    const changes = await rows(t.org.id, "HR_POLICY_UPDATE");
    expect(changes).toHaveLength(2);
    expect(changes[1].newValue).toMatchObject({ reminderExtraEmails: "1 address", personalFieldsChanged: ["dpoPhone"] });
  });

  it("for next of kin and guarantors: the record's id instead of the person", async () => {
    const t = await isolatedOrg();
    const hr = t.ctx("HR_ADMIN");
    const other = t.ctx("HR_ADMIN", null, 2);
    const emp = await createEmployee(hr, { firstName: "Sam", lastName: "Sample", employmentDate: "2024-01-08", categoryId: t.guardId });

    const contact = await addContact(hr, emp.id, { kind: "NEXT_OF_KIN", fullName: "Qqkin Person", relationship: "Spouse", phone: "08000005555" });
    await updateContact(hr, contact.id, { fullName: "Qqkin Renamed", relationship: "Spouse", phone: "08000006666" });
    await removeContact(hr, contact.id);
    const guarantor = await addGuarantor(hr, emp.id, {
      fullName: "Qqguarantor Person", relationship: "Friend", phone: "08000007777", address: "7 Qqguarantor Road", idType: "NIN", idNumber: "QQID-000001", formReference: "GF-1",
    });
    await updateGuarantor(hr, guarantor.id, {
      fullName: "Qqguarantor Person", relationship: "Friend", phone: "08000008888", address: "7 Qqguarantor Road", idType: "NIN", idNumber: "QQID-000001", formReference: "GF-1",
    });
    await verifyGuarantor(other, guarantor.id, "Called and visited.");

    await expectAbsent(t.org.id, ["Qqkin", "Qqguarantor", "08000005555", "08000006666", "08000007777", "08000008888", "QQID-000001"]);
    for (const action of ["CONTACT_ADD", "CONTACT_UPDATE", "CONTACT_REMOVE"]) {
      const [r] = await rows(t.org.id, action);
      expect([r.entityId, JSON.stringify([r.oldValue, r.newValue])], action).toEqual([emp.id, expect.stringContaining(contact.id)]);
    }
    for (const action of ["GUARANTOR_ADD", "GUARANTOR_UPDATE", "GUARANTOR_VERIFY"]) {
      const [r] = await rows(t.org.id, action);
      expect([r.entityId, JSON.stringify([r.oldValue, r.newValue])], action).toEqual([emp.id, expect.stringContaining(guarantor.id)]);
    }
  });
});
