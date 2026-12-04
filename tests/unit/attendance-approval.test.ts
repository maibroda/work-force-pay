import { describe, expect, it } from "vitest";
import { PERMISSIONS, ROLE_PERMISSIONS, can, type Permission, type Role } from "@/lib/auth/permissions";
import { changedFields, statusForDay, type DayValues } from "@/lib/attendance-approval";

const roles = Object.keys(ROLE_PERMISSIONS) as Role[];

describe("who may approve attendance", () => {
  it("is the Operations role and the Company Administrator, and nobody else (not the platform's super administrator, not finance, payroll, HR, the auditor or a supervisor)", () => {
    expect(PERMISSIONS).toContain("attendance.approve");
    expect(roles.filter((r) => can(r, "attendance.approve" as Permission)).sort()).toEqual(["COMPANY_ADMIN", "OPERATIONS"]);
  });

  it("switching the company requirement on and off is for the administrators who hold the settings right", () => {
    const holders = roles.filter((r) => can(r, "settings.manage")).sort();
    expect(holders).toContain("COMPANY_ADMIN");
    expect(can("OPERATIONS", "settings.manage")).toBe(false);
    expect(can("SUPERVISOR", "settings.manage")).toBe(false);
  });
});

const day = (o: Partial<DayValues> = {}): DayValues => ({
  beatId: "b1",
  shift: "FULL",
  attendanceStatus: "PRESENT",
  hoursWorked: 12,
  overtimeHours: 0,
  supervisor: null,
  remarks: null,
  ...o,
});

describe("changedFields: what makes a save a correction", () => {
  it("an identical save changes nothing", () => {
    expect(changedFields(day(), day())).toEqual([]);
  });

  it("names exactly the fields that differ", () => {
    expect(changedFields(day(), day({ attendanceStatus: "ABSENT", hoursWorked: 0 })).sort()).toEqual(["attendanceStatus", "hoursWorked"]);
    expect(changedFields(day(), day({ beatId: "b2" }))).toEqual(["beatId"]);
    expect(changedFields(day(), day({ overtimeHours: 2 }))).toEqual(["overtimeHours"]);
    expect(changedFields(day(), day({ shift: "NIGHT" }))).toEqual(["shift"]);
  });

  it("treats an empty note and no note as the same, and 12 and 12.00 as the same", () => {
    expect(changedFields(day({ remarks: null }), day({ remarks: "" }))).toEqual([]);
    expect(changedFields(day({ hoursWorked: 12 }), day({ hoursWorked: 12.0 }))).toEqual([]);
  });

  it("a changed note is a correction", () => {
    expect(changedFields(day({ remarks: null }), day({ remarks: "Sick, certificate seen" }))).toEqual(["remarks"]);
  });
});

describe("statusForDay: where a day starts", () => {
  it("is NOT_REQUIRED while the company has not switched approval on", () => {
    expect(statusForDay({ required: false, from: null, day: "2085-03-05" })).toBe("NOT_REQUIRED");
    expect(statusForDay({ required: false, from: "2085-03-01", day: "2085-03-05" })).toBe("NOT_REQUIRED");
  });

  it("is WAITING from the day the switch applies to, and NOT_REQUIRED before it", () => {
    expect(statusForDay({ required: true, from: "2085-03-10", day: "2085-03-09" })).toBe("NOT_REQUIRED");
    expect(statusForDay({ required: true, from: "2085-03-10", day: "2085-03-10" })).toBe("WAITING");
    expect(statusForDay({ required: true, from: "2085-03-10", day: "2085-04-01" })).toBe("WAITING");
  });

  it("is WAITING for every day when approval is on and no start date was kept", () => {
    expect(statusForDay({ required: true, from: null, day: "2001-01-01" })).toBe("WAITING");
  });
});
