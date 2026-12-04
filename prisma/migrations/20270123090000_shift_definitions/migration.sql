-- D3, slice 1: a company's own list of shift definitions (code, start and end as minutes from midnight, unpaid break, night flag).
-- Additive only: one new table. No existing table or row is changed, and nothing reads this table for pay.
CREATE TABLE "ShiftDefinition" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    "unpaidBreakMinutes" INTEGER NOT NULL DEFAULT 0,
    "isNight" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShiftDefinition_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ShiftDefinition_startMinute_range" CHECK ("startMinute" >= 0 AND "startMinute" <= 1439),
    CONSTRAINT "ShiftDefinition_endMinute_range" CHECK ("endMinute" >= 0 AND "endMinute" <= 1439),
    CONSTRAINT "ShiftDefinition_break_range" CHECK ("unpaidBreakMinutes" >= 0 AND "unpaidBreakMinutes" < 1440)
);

CREATE UNIQUE INDEX "ShiftDefinition_organizationId_code_key" ON "ShiftDefinition"("organizationId", "code");
CREATE INDEX "ShiftDefinition_organizationId_active_idx" ON "ShiftDefinition"("organizationId", "active");

ALTER TABLE "ShiftDefinition" ADD CONSTRAINT "ShiftDefinition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
