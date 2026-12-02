-- Legal governance, piece G1 (docs/plans/legal-governance-plan.md): the register of the seven payroll policies P1 to P7, the review records and their evidence, the founder's decision on a conflict, and the grants that say who may record a review.
-- Nothing here changes pay or stops any setting (the activation gate is piece G2).

-- CreateEnum
CREATE TYPE "PolicyReviewOutcome" AS ENUM ('OUTSTANDING', 'APPROVED_AS_BUILT', 'APPROVED_WITH_AMENDMENTS', 'CONFLICT');

-- CreateEnum
CREATE TYPE "FounderDecisionKind" AS ENUM ('AMEND_POLICY', 'ACCEPT_DOCUMENTED_DIFFERENCE');

-- CreateEnum
CREATE TYPE "PolicyCapability" AS ENUM ('RECORD_REVIEW');

-- CreateTable
CREATE TABLE "PayrollPolicy" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyReview" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "outcome" "PolicyReviewOutcome" NOT NULL DEFAULT 'OUTSTANDING',
    "reviewerName" TEXT,
    "reviewerFirm" TEXT,
    "reviewerCapacity" TEXT,
    "submittedOn" DATE,
    "reviewedOn" DATE,
    "approvedWording" TEXT,
    "requiredAmendments" TEXT,
    "enteredBy" TEXT,
    "enteredByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PolicyReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PolicyReviewEvidence" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT,
    "addedBy" TEXT NOT NULL,
    "addedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PolicyReviewEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FounderPolicyDecision" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "kind" "FounderDecisionKind" NOT NULL,
    "decision" TEXT NOT NULL,
    "supportingReference" TEXT NOT NULL,
    "decidedBy" TEXT NOT NULL,
    "decidedByUserId" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FounderPolicyDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserPolicyGrant" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "capability" "PolicyCapability" NOT NULL,
    "reason" TEXT NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "grantedBy" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endsOn" DATE,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revokedBy" TEXT,

    CONSTRAINT "UserPolicyGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayrollPolicy_organizationId_ref_key" ON "PayrollPolicy"("organizationId", "ref");

-- CreateIndex
CREATE INDEX "PolicyReview_policyId_createdAt_idx" ON "PolicyReview"("policyId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FounderPolicyDecision_reviewId_key" ON "FounderPolicyDecision"("reviewId");

-- CreateIndex
CREATE INDEX "UserPolicyGrant_organizationId_userId_idx" ON "UserPolicyGrant"("organizationId", "userId");

-- AddForeignKey
ALTER TABLE "PayrollPolicy" ADD CONSTRAINT "PayrollPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyReview" ADD CONSTRAINT "PolicyReview_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyReview" ADD CONSTRAINT "PolicyReview_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "PayrollPolicy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyReviewEvidence" ADD CONSTRAINT "PolicyReviewEvidence_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PolicyReviewEvidence" ADD CONSTRAINT "PolicyReviewEvidence_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "PolicyReview"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FounderPolicyDecision" ADD CONSTRAINT "FounderPolicyDecision_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FounderPolicyDecision" ADD CONSTRAINT "FounderPolicyDecision_reviewId_fkey" FOREIGN KEY ("reviewId") REFERENCES "PolicyReview"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPolicyGrant" ADD CONSTRAINT "UserPolicyGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserPolicyGrant" ADD CONSTRAINT "UserPolicyGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
