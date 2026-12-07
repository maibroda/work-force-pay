-- D3, slice 3a: a client's own limits for the roster warnings (weekly paid hours, minimum rest). One new table.
-- Additive only: no existing table or row is changed. Blank (NULL) means "use the default" (60 hours a week, 8 hours of rest, held in code).
-- Nothing reads this table for pay, attendance, deployments or payroll; it only feeds warnings on rosters, which never block anything.
-- CreateTable
CREATE TABLE "ClientRosterRule" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "weeklyHoursCap" INTEGER,
    "minRestHours" INTEGER,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientRosterRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientRosterRule_clientId_key" ON "ClientRosterRule"("clientId");

-- CreateIndex
CREATE INDEX "ClientRosterRule_organizationId_idx" ON "ClientRosterRule"("organizationId");

-- AddForeignKey
ALTER TABLE "ClientRosterRule" ADD CONSTRAINT "ClientRosterRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientRosterRule" ADD CONSTRAINT "ClientRosterRule_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A limit is a whole number of hours in range (a week has 168 hours; rest is at most a day).
ALTER TABLE "ClientRosterRule" ADD CONSTRAINT "ClientRosterRule_weeklyHoursCap_check" CHECK ("weeklyHoursCap" IS NULL OR ("weeklyHoursCap" >= 1 AND "weeklyHoursCap" <= 168));
ALTER TABLE "ClientRosterRule" ADD CONSTRAINT "ClientRosterRule_minRestHours_check" CHECK ("minRestHours" IS NULL OR ("minRestHours" >= 0 AND "minRestHours" <= 24));
