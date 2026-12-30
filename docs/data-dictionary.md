# Data dictionary

Generated from `prisma/schema.prisma` by `npm run docs:dictionary`. **Do not edit by hand**: a test fails if this file is out of date with the schema. To add a description, write a `///` comment above the table or field in the schema.

337 tables and 246 sets of fixed values. Money is stored as exact decimals (`Decimal`). "Required" means the field must always have a value (a field with a default is filled in for you). Fields shown as `→ Name` link to another table.

## Tables

### Organization

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| name | String | yes |  |
| code | String | yes | (unique) |
| address | String |  |  |
| phone | String |  |  |
| email | String |  |  |
| currency | String |  | ISO 4217 currency code this organization reports and bills in. See CURRENCIES in src/lib/money.ts for the supported set and their symbol/locale. Changing this is purely a display setting for now — amounts are not converted, and most of the app still assumes NGN. |
| isDemo | Boolean |  | True for a FICTIONAL company made by the seed (demo data, the founder approved on 2026-11-14 and 2026-11-19). Set only by the seed. A demo company shows a visible banner, cannot produce a bank payment file or a statutory remittance, and is the only kind of company the scoped demo reset may delete. Never set by a screen. |
| isProduction | Boolean |  | A company a SUPER ADMINISTRATOR has marked as a production company (legal governance, piece G2): the activation gate then guards the switches of hourly pay and of the recovery of overpaid holiday pay. A bureau's client with an ACTIVE engagement is production without this flag (the existing definition). Never set by the seed, never read for or against the demonstration flag. |
| productionSetBy | String |  |  |
| productionSetAt | DateTime |  |  |
| minimumWageApplies | Boolean |  | Whether the statutory minimum wage applies to this company (bulk onboarding 3b, slice 1b-B). Default ON. Nothing reads it until the payroll gate requires the minimum wage (slice 1b-C); changing it will need a reason, an audit entry and a second authorised person (built with the screens, slice 1b-D), so no screen or service can change it yet. |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| policyActivations | → PolicyActivation[] |  |  |
| users | → User[] |  |  |
| numberingRules | → NumberingRule[] |  |  |
| departments | → Department[] |  |  |
| categories | → EmployeeCategory[] |  |  |
| employees | → Employee[] |  |  |
| clients | → Client[] |  |  |
| contracts | → Contract[] |  |  |
| contractRates | → ContractRate[] |  |  |
| beats | → Beat[] |  |  |
| salaryStructures | → SalaryStructure[] |  |  |
| salaryOverrides | → EmployeeSalaryOverride[] |  |  |
| payRates | → EmployeePayRate[] |  |  |
| payRateProposals | → PayRateProposal[] |  |  |
| contractPayBases | → ContractPayBasis[] |  |  |
| publicHolidays | → PublicHoliday[] |  |  |
| hourlyPaySetting | → HourlyPaySetting |  |  |
| hourlyRates | → HourlyRate[] |  |  |
| compensationTypes | → EmployeeCompensationType[] |  |  |
| publicHolidayStates | → PublicHolidayState[] |  |  |
| employeeDocumentTypes | → EmployeeDocumentType[] |  |  |
| documentVersions | → EmployeeDocumentVersion[] |  |  |
| documentBlobs | → EmployeeDocumentBlob[] |  |  |
| documentRequirements | → EmployeeDocumentRequirement[] |  |  |
| holidayCalendarYears | → HolidayCalendarYear[] |  |  |
| jobDescriptions | → JobDescription[] |  |  |
| performanceFeedback | → PerformanceFeedback[] |  |  |
| probationDecisions | → ProbationDecision[] |  |  |
| trainingProgrammes | → TrainingProgramme[] |  |  |
| trainingSessions | → TrainingSession[] |  |  |
| trainingEnrolments | → TrainingEnrolment[] |  |  |
| trainingNeeds | → TrainingNeed[] |  |  |
| trainingRequests | → TrainingRequest[] |  |  |
| trainingEvaluations | → TrainingEvaluation[] |  |  |
| trainingEffectiveness | → TrainingEffectiveness[] |  |  |
| skills | → Skill[] |  |  |
| roleSkills | → RoleSkill[] |  |  |
| skillAssessments | → SkillAssessment[] |  |  |
| surveys | → Survey[] |  |  |
| surveyQuestions | → SurveyQuestion[] |  |  |
| surveyAccessCodes | → SurveyAccessCode[] |  |  |
| surveyKioskSessions | → SurveyKioskSession[] |  |  |
| surveyAggregates | → SurveyAggregate[] |  |  |
| surveyActions | → SurveyAction[] |  |  |
| recruitmentCostLines | → RecruitmentCostLine[] |  |  |
| metricTargets | → MetricTarget[] |  |  |
| hrBenefitCostLines | → HrBenefitCostLine[] |  |  |
| hrInitiatives | → HrInitiative[] |  |  |
| analyticsAlerts | → AnalyticsAlert[] |  |  |
| scorecardSnapshots | → ScorecardSnapshot[] |  |  |
| userFunctionGrants | → UserFunctionGrant[] |  |  |
| probationReviews | → ProbationReview[] |  |  |
| probationDeciders | → ProbationDecider[] |  |  |
| retentionRules | → RetentionRule[] |  |  |
| retentionHolds | → RetentionHold[] |  |  |
| retentionRuns | → RetentionRun[] |  |  |
| retentionRunItems | → RetentionRunItem[] |  |  |
| recognitionAwardTypes | → RecognitionAwardType[] |  |  |
| recognitionAwards | → RecognitionAward[] |  |  |
| careerPaths | → CareerPath[] |  |  |
| promotionProposals | → PromotionProposal[] |  |  |
| successionRoles | → SuccessionRole[] |  |  |
| successionCandidates | → SuccessionCandidate[] |  |  |
| kpis | → Kpi[] |  |  |
| appraisalKpis | → AppraisalKpi[] |  |  |
| deployments | → Deployment[] |  |  |
| movements | → StaffMovement[] |  |  |
| workRegister | → WorkRegister[] |  |  |
| timeEntries | → TimeEntry[] |  |  |
| timeEntrySegments | → TimeEntrySegment[] |  |  |
| hourlyPayLines | → HourlyPayLine[] |  |  |
| hourlyAllowanceLines | → HourlyAllowanceLine[] |  |  |
| hourlyPayPieces | → HourlyPayPiece[] |  |  |
| payrollPeriods | → PayrollPeriod[] |  |  |
| payrollRuns | → PayrollRun[] |  |  |
| payrollRecords | → PayrollRecord[] |  |  |
| allocations | → PayrollAllocation[] |  |  |
| validationIssues | → PayrollValidationIssue[] |  |  |
| overtime | → Overtime[] |  |  |
| arrears | → Arrears[] |  |  |
| deductions | → Deduction[] |  |  |
| otherEarnings | → OtherEarning[] |  |  |
| taxRules | → TaxRule[] |  |  |
| pensionRules | → PensionRule[] |  |  |
| minimumWageRules | → MinimumWageRule[] |  |  |
| minimumWageSettingChanges | → MinimumWageSettingChange[] |  |  |
| minimumWageApproverGrants | → MinimumWageApproverGrant[] |  |  |
| payrollRules | → PayrollRule[] |  |  |
| employerCostRules | → EmployerCostRule[] |  |  |
| paymentBatches | → PaymentBatch[] |  |  |
| runStatusEvents | → RunStatusEvent[] |  |  |
| supportAccessGrants | → SupportAccessGrant[] |  |  |
| payrollReviewRecords | → PayrollReviewRecord[] |  |  |
| paymentExceptions | → PaymentException[] |  |  |
| paymentOutcomeEvents | → PaymentOutcomeEvent[] |  |  |
| paymentOutsideBankRequests | → PaymentOutsideBankRequest[] |  |  |
| supportAccessEvents | → SupportAccessEvent[] |  |  |
| dataKeys | → OrganizationDataKey[] |  |  |
| paymentTxns | → PaymentTransaction[] |  |  |
| remittances | → StatutoryRemittance[] |  |  |
| auditLogs | → AuditLog[] |  |  |
| errorLogs | → ErrorLog[] |  |  |
| statutoryPackDrafts | → StatutoryPackDraft[] |  |  |
| subscription | → Subscription |  |  |
| subscriptionModules | → SubscriptionModule[] |  |  |
| subscriptionEvents | → SubscriptionEvent[] |  |  |
| moduleRequests | → ModuleRequest[] |  |  |
| approvalNotifications | → ApprovalNotification[] |  |  |
| clientBlueprints | → ClientBlueprint[] |  |  |
| auditSeals | → AuditSeal[] |  |  |
| leavePolicy | → LeavePolicy |  |  |
| leaveRequests | → LeaveRequest[] |  |  |
| sickSpells | → SickSpell[] |  |  |
| holidayAdjustments | → HolidayAdjustment[] |  |  |
| holidayAdjustmentRecoveries | → HolidayAdjustmentRecovery[] |  |  |
| payrollPolicies | → PayrollPolicy[] |  |  |
| policyReviews | → PolicyReview[] |  |  |
| policyReviewEvidence | → PolicyReviewEvidence[] |  |  |
| founderPolicyDecisions | → FounderPolicyDecision[] |  |  |
| userPolicyGrants | → UserPolicyGrant[] |  |  |
| glAccounts | → GlAccount[] |  |  |
| glMappings | → PayrollGlMapping[] |  |  |
| journalEntries | → JournalEntry[] |  |  |
| clientInvoices | → ClientInvoice[] |  |  |
| clientReceipts | → ClientReceipt[] |  |  |
| clientInvoiceDeductions | → ClientInvoiceDeduction[] |  |  |
| employeeDocuments | → EmployeeDocument[] |  |  |
| employeeTrainings | → EmployeeTraining[] |  |  |
| pensionFundAdministrators | → PensionFundAdministrator[] |  |  |
| shiftDefinitions | → ShiftDefinition[] |  |  |
| rosterRotations | → RosterRotation[] |  |  |
| rosters | → Roster[] |  |  |
| rosterEntries | → RosterEntry[] |  |  |
| rosterExceptions | → RosterException[] |  |  |
| attendancePeriodLocks | → AttendancePeriodLock[] |  |  |
| onboardingBatches | → OnboardingBatch[] |  |  |
| onboardingIssues | → OnboardingIssue[] |  |  |
| onboardingPostedItems | → OnboardingPostedItem[] |  |  |
| siteQuotas | → SiteQuota[] |  |  |
| attendancePunches | → AttendancePunch[] |  |  |
| clientRosterRules | → ClientRosterRule[] |  |  |
| beatShiftRequirements | → BeatShiftRequirement[] |  |  |
| beatPairingRules | → BeatPairingRule[] |  |  |
| disciplinaryRecords | → DisciplinaryRecord[] |  |  |
| onboardingTasks | → OnboardingTask[] |  |  |
| exitRecords | → ExitRecord[] |  |  |
| exitTasks | → ExitTask[] |  |  |
| passwordResetTokens | → PasswordResetToken[] |  |  |
| recurringDeductionRules | → RecurringDeductionRule[] |  |  |
| costCenters | → CostCenter[] |  |  |
| costCenterBudgets | → CostCenterBudget[] |  |  |
| vendors | → Vendor[] |  |  |
| purchaseOrders | → PurchaseOrder[] |  |  |
| goodsReceipts | → GoodsReceipt[] |  |  |
| isBureau | Boolean |  | A payroll bureau (ThreeRoots) serves client organizations. Each client is its own organization, so its data is isolated by construction; bureau staff are given access to the clients they work on and switch between them. |
| staffTwoFactorFrom | DateTime |  | The day two-factor sign-in becomes compulsory for every user of a bureau (any role), wherever they are working. Set when the bureau is set up and only ever brought forward, never put back. |
| bureauOrganizationId | String |  |  |
| bureauOrganization | → Organization |  |  |
| clientOrganizations | → Organization[] |  |  |
| engagementsAsBureau | → ClientEngagement[] |  |  |
| engagement | → ClientEngagement |  |  |
| staffAccessAsBureau | → StaffClientAccess[] |  |  |
| staffAccessAsClient | → StaffClientAccess[] |  |  |
| ruleReleases | → RuleRelease[] |  |  |
| clientApprovalRequired | Boolean |  | Whether a payroll needs the client's own sign-off, after the bureau's internal approval, before it can be locked. |
| clientApprovals | → PayrollClientApproval[] |  |  |
| clientQueries | → ClientQuery[] |  |  |
| clientQueryMessages | → ClientQueryMessage[] |  |  |
| hrEnquiries | → HrEnquiry[] |  |  |
| hrEnquiryMessages | → HrEnquiryMessage[] |  |  |
| probationReconsiderations | → ProbationReconsideration[] |  |  |
| probationExpectations | → ProbationExpectation[] |  |  |
| clientInputBatches | → ClientInputBatch[] |  |  |
| clientInputRows | → ClientInputRow[] |  |  |
| launchChecks | → LaunchCheck[] |  |  |
| leads | → Lead[] |  |  |
| leadStageChanges | → LeadStageChange[] |  |  |
| outreachActivities | → OutreachActivity[] |  |  |
| referralPartners | → ReferralPartner[] |  |  |
| referralPayouts | → ReferralPayout[] |  |  |
| pricingSetting | → PricingSetting |  |  |
| pricingPackages | → PricingPackage[] |  |  |
| pricingAddOns | → PricingAddOn[] |  |  |
| proposals | → Proposal[] |  |  |
| healthChecks | → HealthCheck[] |  |  |
| healthCheckItems | → HealthCheckItem[] |  |  |
| healthCheckFindings | → HealthCheckFinding[] |  |  |
| calendarSetting | → PayrollCalendarSetting |  |  |
| reminderSetting | → PayrollReminderSetting |  |  |
| bankCodes | → BankCode[] |  |  |
| payingBanks | → PayingBank[] |  |  |
| bankCodeSets | → BankCodeSet[] |  |  |
| crmSetting | → CrmSetting |  |  |
| crmAccounts | → CrmAccount[] |  |  |
| crmContacts | → CrmContact[] |  |  |
| crmLeads | → CrmLead[] |  |  |
| crmConsents | → CrmConsent[] |  |  |
| crmPipelines | → CrmPipeline[] |  |  |
| crmOpportunities | → CrmOpportunity[] |  |  |
| crmStageHistory | → CrmStageHistory[] |  |  |
| crmAssignmentRules | → CrmAssignmentRule[] |  |  |
| crmQuotes | → CrmQuote[] |  |  |
| crmQuoteApprovers | → CrmQuoteApprover[] |  |  |
| crmHandovers | → CrmHandover[] |  |  |
| crmHandoverEvents | → CrmHandoverEvent[] |  |  |
| crmHandoverAcceptors | → CrmHandoverAcceptor[] |  |  |
| crmActivities | → CrmActivity[] |  |  |
| crmTasks | → CrmTask[] |  |  |
| crmDigestRuns | → CrmDigestRun[] |  |  |
| crmAutomationRules | → CrmAutomationRule[] |  |  |
| crmAutomationRuns | → CrmAutomationRun[] |  |  |
| crmNotifications | → CrmNotification[] |  |  |
| crmCases | → CrmCase[] |  |  |
| crmCaseEvents | → CrmCaseEvent[] |  |  |
| crmSlaPolicies | → CrmSlaPolicy[] |  |  |
| crmBusinessHours | → CrmBusinessHours |  |  |
| crmHolidays | → CrmHoliday[] |  |  |
| crmRenewalLinks | → CrmRenewalLink[] |  |  |
| crmAccountHealth | → CrmAccountHealth[] |  |  |
| crmSuppressions | → CrmSuppression[] |  |  |
| crmDataRequests | → CrmDataRequest[] |  |  |
| crmTeams | → CrmTeam[] |  |  |
| crmTeamMembers | → CrmTeamMember[] |  |  |
| payslipSetting | → PayslipSetting |  |  |
| payslipDeliveries | → PayslipDelivery[] |  |  |
| paymentFileExports | → PaymentFileExport[] |  |  |
| reminderLogs | → PayrollReminderLog[] |  |  |
| calendarEntries | → PayrollCalendarEntry[] |  |  |
| inputItems | → PayrollInputItem[] |  |  |
| inputIssues | → PayrollInputIssue[] |  |  |
| rulePublications | → RulePublication[] |  |  |
| employeeImports | → EmployeeImportBatch[] |  |  |
| purchaseInvoices | → PurchaseInvoice[] |  |  |
| purchaseInvoiceDeductions | → PurchaseInvoiceDeduction[] |  |  |
| vendorPayments | → VendorPayment[] |  |  |
| fixedAssets | → FixedAsset[] |  |  |
| bankAccounts | → BankAccount[] |  |  |
| bankStatementLines | → BankStatementLine[] |  |  |
| hrPolicy | → HrPolicy |  |  |
| checklistTemplateItems | → ChecklistTemplateItem[] |  |  |
| employmentContracts | → EmploymentContract[] |  |  |
| jobRequisitions | → JobRequisition[] |  |  |
| candidates | → Candidate[] |  |  |
| interviews | → Interview[] |  |  |
| candidateChecks | → CandidateCheck[] |  |  |
| jobOffers | → JobOffer[] |  |  |
| interviewPanelMembers | → InterviewPanelMember[] |  |  |
| requisitionCriteria | → RequisitionCriterion[] |  |  |
| scorecardScores | → ScorecardScore[] |  |  |
| candidateSelections | → CandidateSelection[] |  |  |
| trainingCostLines | → TrainingCostLine[] |  |  |
| trainingBudgets | → TrainingBudget[] |  |  |
| screeningCriteria | → ScreeningCriterion[] |  |  |
| candidateScreenings | → CandidateScreening[] |  |  |
| candidateShortlists | → CandidateShortlist[] |  |  |
| relationsCases | → RelationsCase[] |  |  |
| relationsCaseNotes | → RelationsCaseNote[] |  |  |
| exitSettlements | → ExitSettlement[] |  |  |
| exitSettlementLines | → ExitSettlementLine[] |  |  |
| inventoryItems | → InventoryItem[] |  |  |
| stockMovements | → StockMovement[] |  |  |
| kitPacks | → KitPack[] |  |  |
| kitPackLines | → KitPackLine[] |  |  |
| staffLoans | → StaffLoan[] |  |  |
| loanInstallments | → LoanInstallment[] |  |  |
| letterTemplates | → LetterTemplate[] |  |  |
| generatedLetters | → GeneratedLetter[] |  |  |
| employeeContacts | → EmployeeContact[] |  |  |
| employeeGuarantors | → EmployeeGuarantor[] |  |  |
| trainingRequirements | → TrainingRequirement[] |  |  |
| employeeChangeRequests | → EmployeeChangeRequest[] |  |  |
| companyPolicies | → CompanyPolicy[] |  |  |
| dataAccessRequests | → DataAccessRequest[] |  |  |
| dataBreaches | → DataBreach[] |  |  |
| accountGroups | → AccountGroup[] |  |  |
| accountCategories | → AccountCategory[] |  |  |
| fiscalYears | → FiscalYear[] |  |  |
| accountingPeriods | → AccountingPeriod[] |  |  |
| fiscalYearStartMonth | Int |  | First month of the financial year (1 = January). Periods are calendar months within it. |
| employeeErasures | → EmployeeErasure[] |  |  |
| appraisalCriteria | → AppraisalCriterion[] |  |  |
| appraisalCycles | → AppraisalCycle[] |  |  |
| appraisals | → Appraisal[] |  |  |
| improvementPlans | → PerformanceImprovementPlan[] |  |  |
| pipObjectives | → PipObjective[] |  |  |
| pipReviews | → PipReview[] |  |  |
| pipAssessments | → PipReviewAssessment[] |  |  |
| regions | → Region[] |  |  |
| branches | → Branch[] |  |  |
| profitCentres | → ProfitCentre[] |  |  |
| projects | → Project[] |  |  |
| journalDocuments | → JournalDocument[] |  |  |
| recurringJournals | → RecurringJournal[] |  |  |
| taxCodes | → TaxCode[] |  |  |
| serviceTypes | → ServiceType[] |  |  |
| receiptAllocations | → ReceiptAllocation[] |  |  |
| clientRefunds | → ClientRefund[] |  |  |
| clientNotes | → ClientNote[] |  |  |
| taxCertificates | → TaxCertificate[] |  |  |
| billingRules | → BillingRule[] |  |  |
| taxTransactions | → TaxTransaction[] |  |  |
| journalReversals | → JournalReversal[] |  |  |
| journalApprovalRequired | Boolean |  | Whether a manual journal needs a second person's approval before it posts. |
| invoiceApprovalRequired | Boolean |  | Whether invoices are generated as drafts that a second person approves before they post. Off: invoices post when generated. |
| attendanceApprovalRequired | Boolean |  | Whether attendance days must be approved by Operations (never by whoever recorded them) before a payroll can be approved. Off: every day counts as it always did. |
| rosterExceptionsEnabled | Boolean |  | Swaps, cover and 24-hour doubles on rosters need someone else to approve them (D3 follow-on). Off until the founder switches it on. |
| punchTimesEnabled | Boolean |  | Punch times (arrived / left, D4 slice 1) can be recorded only while this is on. Off until the founder switches it on. Display only: it never changes hours or pay. |
| attendanceLockEnabled | Boolean |  | A client's attendance for a finished month can be locked (D7 slice 2) only while this is on. Off until an administrator switches it on. Locks already made stay in force when it is switched off. |
| bulkOnboardingEnabled | Boolean |  | The bulk onboarding workbook (clients, sites, salary structures and guards in one Excel file) can be uploaded and checked only while this is on. Off until an administrator switches it on. |
| onboardingStaffPostingEnabled | Boolean |  | Posting the guards from a checked workbook (the second step of bulk onboarding). OFF until an administrator turns it on. |
| attendanceApprovalFrom | DateTime |  | The first day the requirement applies to: days before it are "not required". Set when the switch is turned on. |
| attendanceRevisions | → AttendanceRevision[] |  |  |
| closeChecklistRequired | Boolean |  | Whether every sign-off on a period's close checklist must be done before the period can be closed. |
| matchPricePct | Decimal |  | Three-way match: how far above the order's price (percent) a bill line may be before it needs a second person's approval. |
| matchQtyPct | Decimal |  | Three-way match: how far above the quantity received (percent) a bill line may be. Zero means exact. |
| billApprovalThreshold | Decimal |  | A bill with no purchase order behind it needs a second person's approval at or above this amount (zero: every such bill). |
| reconciliationRequired | Boolean |  | Whether a payroll must be reconciled to the previous one and signed off before it can be submitted for approval. |
| payrollReviewRequired | Boolean |  | Whether a payroll must be reviewed by someone other than its preparer before it can be submitted for approval. Only the platform administrator changes it. |
| tenantOwnerDesignations | → TenantOwnerDesignation[] |  |  |
| approvalExceptions | → ApprovalException[] |  |  |
| reconciliationWaivers | → ReconciliationWaiver[] |  |  |
| reconciliationFindings | → ReconciliationFinding[] |  |  |
| varianceHeadcountPct | Decimal |  | Payroll variance checks against the previous payroll: a change beyond these needs a written explanation before submission. |
| varianceEmployeePct | Decimal |  |  |
| varianceTotalPct | Decimal |  |  |
| varianceMinAmount | Decimal |  | An employee's net pay must move by at least this much (naira) to be flagged, so small amounts don't drown the real changes. |

### PayrollCalendarSetting

How a client's payroll month runs, agreed once: the dates below are worked out from it for each month.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| inputCutoffDay | Int |  |  |
| draftWorkingDays | Int |  |  |
| approvalWorkingDays | Int |  |  |
| payDayOfMonth | Int |  |  |
| remittanceDueDay | Int |  |  |
| expectedInputs | String[] |  | Which inputs the client is expected to send each month. |
| updatedBy | String |  |  |
| updatedAt | DateTime |  |  |

### ReferralPartner

Someone who sends the bureau business (an accountant, an HR consultant), and what they are paid when it comes.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| kind | PartnerKind |  |  |
| contactName | String |  |  |
| email | String |  |  |
| phone | String |  |  |
| commissionPct | Decimal |  | Commission is this percentage of the lead's monthly fee, for this many months, once the lead is won. |
| commissionMonths | Int |  |  |
| notes | String |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| leads | → Lead[] |  |  |
| payouts | → ReferralPayout[] |  |  |

### Lead

A prospect. Its stage changes are recorded; a won lead is final.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| company | String | yes |  |
| segment | LeadSegment |  |  |
| headcount | Int |  |  |
| source | LeadSource |  |  |
| partnerId | String |  |  |
| partner | → ReferralPartner |  |  |
| contactName | String | yes |  |
| contactRole | String |  |  |
| contactEmail | String |  |  |
| contactPhone | String |  |  |
| expectedMrr | Decimal |  | What the bureau expects to bill each month if it wins this. |
| stage | LeadStage |  |  |
| stageChangedAt | DateTime |  |  |
| nextStep | String |  |  |
| nextStepOn | DateTime |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| lostReason | String |  |  |
| wonAt | DateTime |  |  |
| lostAt | DateTime |  |  |
| clientOrganizationId | String |  | The client organization this became, once it was onboarded. |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| stageChanges | → LeadStageChange[] |  |  |
| proposals | → Proposal[] |  |  |
| blueprints | → ClientBlueprint[] |  |  |
| healthChecks | → HealthCheck[] |  |  |
| activities | → OutreachActivity[] |  |  |
| payouts | → ReferralPayout[] |  |  |

### LeadStageChange

Every move of a lead between stages, with who and why. Never changed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| leadId | String | yes |  |
| lead | → Lead |  |  |
| fromStage | LeadStage |  |  |
| toStage | LeadStage | yes |  |
| note | String |  |  |
| byName | String | yes |  |
| byUserId | String | yes |  |
| at | DateTime |  |  |

### OutreachActivity

One attempt to reach someone: who, how, what came of it. Qualified contacts per working day is the measure.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| leadId | String |  |  |
| lead | → Lead |  |  |
| company | String | yes |  |
| contactName | String |  |  |
| channel | OutreachChannel | yes |  |
| outcome | OutreachOutcome | yes |  |
| note | String |  |  |
| date | DateTime | yes |  |
| byName | String | yes |  |
| byUserId | String | yes |  |
| createdAt | DateTime |  |  |

### ReferralPayout

Commission actually paid to a referral partner.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| partnerId | String | yes |  |
| partner | → ReferralPartner |  |  |
| leadId | String | yes |  |
| lead | → Lead |  |  |
| amount | Decimal | yes |  |
| paidOn | DateTime | yes |  |
| reference | String |  |  |
| byName | String | yes |  |
| createdAt | DateTime |  |  |

### PricingSetting

The bureau's costs and targets: what delivering a client's payroll costs it, and the margin it aims for. Placeholders until a manager confirms them.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| hourlyCost | Decimal | yes | What one hour of a payroll officer's time costs the bureau. |
| softwareFixed | Decimal | yes | Software and support cost of serving one client, a fixed amount per month, plus an amount per employee. |
| softwarePerEmployee | Decimal | yes |  |
| overheadPct | Decimal | yes | Overhead loaded on top of labour and software, as a percentage. |
| targetMarginPct | Decimal | yes |  |
| vatRatePct | Decimal |  |  |
| validityDays | Int |  | How many days a proposal stays open. |
| confirmedBy | String |  |  |
| confirmedByUserId | String |  |  |
| confirmedAt | DateTime |  |  |
| changedByUserIds | String[] |  | Everyone who has changed a figure since the card was last confirmed, and after a confirmation, whose figures it confirmed. |
| firstConfirmedByUserId | String |  | Where every pricing owner changed figures, the first of the two confirmations. Any change clears it. |
| confirmedSingleHolder | Boolean |  | Confirmed by the only pricing owner there was, who had also changed the figures. |
| updatedBy | String | yes |  |
| updatedAt | DateTime |  |  |

### PricingPackage

What a package costs the client and what delivering it takes. Scope and responsibilities are the wording that goes on a proposal.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| key | String | yes |  |
| perEmployeeRate | Decimal | yes |  |
| monthlyMinimum | Decimal | yes |  |
| onboardingFee | Decimal | yes |  |
| baseHours | Decimal | yes | Hours of a payroll officer's time each month before counting employees, and minutes more for each employee. |
| minutesPerEmployee | Decimal | yes |  |
| scope | String | yes |  |
| responsibilities | String | yes |  |
| active | Boolean |  |  |
| updatedAt | DateTime |  |  |

### PricingAddOn

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| description | String |  |  |
| monthlyFee | Decimal |  |  |
| perEmployeeFee | Decimal |  |  |
| onboardingFee | Decimal |  |  |
| hours | Decimal |  |  |
| minutesPerEmployee | Decimal |  |  |
| active | Boolean |  |  |
| updatedAt | DateTime |  |  |

### Proposal

An offer to a lead. What it says (the quote, with the rate card, scope and responsibilities as they were) is frozen when it is sent.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| leadId | String | yes |  |
| lead | → Lead |  |  |
| number | String | yes |  |
| packageKey | String | yes |  |
| headcount | Int | yes |  |
| termMonths | Int | yes |  |
| extraHours | Decimal |  | Extra delivery hours a month for what makes this client harder than the package assumes (several sites, shift allowances, ...). |
| discountPct | Decimal |  |  |
| discountReason | String |  |  |
| addOnCodes | String[] |  |  |
| quote | Json | yes | The whole quote as computed, with the wording that goes on the page. |
| monthlyFee | Decimal | yes |  |
| onboardingFee | Decimal | yes |  |
| marginPct | Decimal | yes |  |
| belowTarget | Boolean |  |  |
| status | ProposalStatus |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| approvedAt | DateTime |  |  |
| approvalNote | String |  |  |
| pricedByUserIds | String[] |  | Accounts that made the proposal or changed its price or terms: none of them approves it below target. |
| firstApprovedByUserId | String |  | Where every pricing owner set the price, the first of the two approvals. Saving the proposal clears it. |
| approvedSingleHolder | Boolean |  | Approved by someone who set the price, because nobody else could; the written reason is in approvalNote. |
| validUntil | DateTime |  |  |
| sentAt | DateTime |  |  |
| sentBy | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| blueprints | → ClientBlueprint[] |  |  |

### HealthCheck

A limited review of a prospect's payroll process against a standard checklist. A second person reviews it before it is issued; once issued it can't change.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| leadId | String | yes |  |
| lead | → Lead |  |  |
| number | String | yes |  |
| title | String | yes |  |
| scopeNote | String |  | What was and wasn't looked at, and how much of it, in the assessor's words. |
| periodReviewed | String |  |  |
| employeesInScope | Int |  |  |
| feeQuoted | Decimal |  | The fee agreed for the review, noted by hand (it is not priced in the proposal tool). |
| templateVersion | String | yes | The version of the checklist the items were copied from. |
| status | HealthCheckStatus |  |  |
| assessedBy | String | yes |  |
| assessedByUserId | String | yes |  |
| conductedOn | DateTime |  |  |
| submittedAt | DateTime |  |  |
| reviewedBy | String |  |  |
| reviewedByUserId | String |  |  |
| reviewedAt | DateTime |  |  |
| reviewNote | String |  |  |
| headline | String |  | A short overall observation for the summary, in the reviewer's words. |
| issuedAt | DateTime |  |  |
| withdrawnReason | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| items | → HealthCheckItem[] |  |  |
| findings | → HealthCheckFinding[] |  |  |

### HealthCheckItem

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| checkId | String | yes |  |
| check | → HealthCheck |  |  |
| code | String | yes |  |
| area | String | yes |  |
| position | Int | yes |  |
| question | String | yes |  |
| guidance | String | yes |  |
| response | ControlResponse |  |  |
| evidence | String |  | What was seen: the process evidence behind the response. |
| note | String |  |  |
| assessedAt | DateTime |  |  |

### HealthCheckFinding

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| checkId | String | yes |  |
| check | → HealthCheck |  |  |
| number | Int | yes |  |
| itemCode | String |  | The control this is about, if it is about one. |
| area | String | yes |  |
| title | String | yes |  |
| description | String | yes |  |
| severity | FindingSeverity | yes |  |
| recommendation | String | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### JobRun

One run of a scheduled job (the reminders, the HR digest, ...), written by the job's own endpoint so the app can tell whether a scheduler is calling it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| name | String | yes |  |
| startedAt | DateTime |  |  |
| finishedAt | DateTime |  |  |
| ok | Boolean |  |  |
| error | String |  |  |

### LaunchCheck

A launch-checklist item a bureau manager has confirmed by hand (something the app can't see for itself), with who, when and what they did.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| bureauOrganizationId | String | yes |  |
| bureau | → Organization |  |  |
| key | String | yes |  |
| note | String | yes |  |
| confirmedBy | String | yes |  |
| confirmedByUserId | String | yes |  |
| confirmedAt | DateTime |  |  |

### ClientInputBatch

A month's inputs (overtime, allowances, bonuses, deductions) sent by the client's HR contact as a file. Nothing in it reaches the payroll until the bureau accepts it. Its rows are never changed; the decision is recorded once.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| number | String | yes |  |
| fileName | String | yes |  |
| checksum | String | yes | SHA-256 of the file, so the same file is not sent twice for a month. |
| status | ClientInputStatus |  |  |
| rowCount | Int | yes |  |
| warningCount | Int |  |  |
| earningsTotal | Decimal | yes |  |
| deductionsTotal | Decimal | yes |  |
| late | Boolean |  | Sent after the month's input cut-off. |
| note | String |  |  |
| markedKinds | String[] |  | The tracker inputs this upload marked as received (put back if it is refused or withdrawn). |
| submittedBy | String | yes |  |
| submittedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| rows | → ClientInputRow[] |  |  |

### ClientInputRow

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| batchId | String | yes |  |
| batch | → ClientInputBatch |  |  |
| line | Int | yes |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| type | String | yes | OVERTIME, ALLOWANCE, BONUS, OTHER_EARNING, or a deduction type (DEDUCTION, PENALTY, RECOVERY, SALARY_ADVANCE). |
| description | String | yes |  |
| amount | Decimal | yes |  |
| taxable | Boolean |  |  |
| reference | String |  |  |
| note | String |  |  |
| warnings | String[] |  |  |
| appliedKind | String |  | Once accepted: what the row became (OtherEarning or Deduction) and its id. |
| appliedId | String |  |  |

### ClientQuery

A question or request from a client to the bureau, with a thread of messages. How quickly it was first answered is measured from it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| subject | String | yes |  |
| category | String | yes |  |
| status | QueryStatus |  |  |
| raisedBy | String | yes |  |
| raisedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| firstResponseAt | DateTime |  | When the bureau first replied. |
| closedAt | DateTime |  |  |
| closedBy | String |  |  |
| updatedAt | DateTime |  |  |
| messages | → ClientQueryMessage[] |  |  |

### ClientQueryMessage

One message in a query's thread. Never edited or removed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| queryId | String | yes |  |
| query | → ClientQuery |  |  |
| side | String | yes | CLIENT or BUREAU. |
| authorName | String | yes |  |
| authorUserId | String | yes |  |
| body | String | yes |  |
| createdAt | DateTime |  |  |

### HrEnquiry

A question an employee puts to HR, with a thread of messages (slice 5A). Read only by the employee who asked it and the HR administrator (every read by HR is logged); nobody else, and never another employee. It is NOT the client Service Desk (ClientQuery) and NOT an Employee relations case: a grievance, harassment, whistleblowing or welfare concern goes through a case, and HR can move an enquiry into one.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| category | HrEnquiryCategory | yes |  |
| subject | String | yes | Free text about a person: cleared when a former employee is erased. |
| status | HrEnquiryStatus |  |  |
| createdAt | DateTime |  |  |
| firstResponseAt | DateTime |  | When HR first replied (or moved it into a case). The first-response target is measured to this. |
| closedAt | DateTime |  |  |
| closedBy | String |  | Who closed it: the employee's name, HR's name, or the person who moved it into a case. |
| movedToCaseId | String |  | Set when HR moved it into an Employee relations case (the id only: the conversation is never copied into the case). |
| updatedAt | DateTime |  |  |
| messages | → HrEnquiryMessage[] |  |  |

### HrEnquiryMessage

One message in an enquiry's thread. Never edited or removed (the words are cleared only when a former employee is erased).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| enquiryId | String | yes |  |
| enquiry | → HrEnquiry |  |  |
| side | String | yes | EMPLOYEE or HR. |
| authorName | String | yes |  |
| authorUserId | String | yes |  |
| body | String | yes |  |
| createdAt | DateTime |  |  |

### PayrollClientApproval

The client's own sign-off (or refusal) of a payroll, with who and why. It names the calculation it covers: a payroll calculated again afterwards needs a fresh approval. Never changed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| calculationCount | Int | yes |  |
| decision | ClientDecision | yes |  |
| comment | String |  |  |
| byName | String | yes |  |
| byUserId | String | yes |  |
| createdAt | DateTime |  |  |

### PayslipSetting

Whether payslips may be emailed to employees from this organization. Off until someone switches it on; downloads are always available.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| emailEnabled | Boolean |  |  |
| updatedBy | String |  |  |
| updatedAt | DateTime |  |  |

### PayslipDelivery

Every payslip emailed: to whom, when, by whom, and a fingerprint of the PDF sent. Never changed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| recordId | String | yes |  |
| employeeId | String | yes |  |
| toEmail | String | yes |  |
| checksum | String | yes |  |
| sentBy | String | yes |  |
| sentByUserId | String | yes |  |
| sentAt | DateTime |  |  |

### BankCode

A bank and the code a bulk payment upload asks for. Starts from a standard list, corrected or extended per organization; confirm against the upload guide of the bank the client pays from.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| code | String | yes |  |
| aliases | String[] |  | Other names employees' records use for the bank. |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |

### PaymentFileExport

A bank payment file produced for a payroll run: who produced it, when, how many people and how much, who was left out, and a fingerprint of the file itself so the one uploaded to the bank can be matched to the one the app made. Never changed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| fileName | String | yes |  |
| rowCount | Int | yes |  |
| totalAmount | Decimal | yes |  |
| excluded | Json | yes | People left out because their bank details could not be used, with why. |
| checksum | String | yes |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| payingBankId | String |  | The bank this file was made for, the version of ITS code list the codes came from, and the layout's headers: so a file can always be traced to the list it used. |
| payingBank | → PayingBank |  |  |
| codeSetVersion | Int |  |  |
| layoutHeaders | String |  |  |

### PayingBank

A bank a client pays salaries FROM. It has its own list of bank codes (a bank's codes are valid only on its own list) and its own upload file layout, both as data, so adding a bank needs no code. docs/plans/paying-bank-files.md.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| layout | Json |  | The upload file's layout (columns and where each comes from). Null until the bank's upload template is known: such a bank cannot make a file. |
| debitAccountNumber | String |  | The company's own account at this bank that the payroll is paid from (some layouts put it on every row). |
| active | Boolean |  |  |
| isDefault | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| codeSets | → BankCodeSet[] |  |  |
| exports | → PaymentFileExport[] |  |  |
| employees | → Employee[] |  |  |
| transactions | → PaymentTransaction[] |  |  |

### BankCodeSet

One imported version of a paying bank's code list. Never edited: a newer list from the bank is a new version, and a file records the version it used.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| payingBankId | String | yes |  |
| payingBank | → PayingBank |  |  |
| version | Int | yes |  |
| sourceName | String | yes | The file name, or the name of the list supplied with the app. |
| sourceSha256 | String | yes | SHA-256 of the list's text, so the list used can be proved. |
| entryCount | Int | yes |  |
| blockedCount | Int | yes |  |
| importedBy | String | yes |  |
| importedAt | DateTime |  |  |
| entries | → PayingBankCode[] |  |  |

### PayingBankCode

One bank on a paying bank's list. A blocked entry (a test bank, a code shared by two banks, a bank under two codes, a code that lost a leading zero) is never put in a file.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| codeSetId | String | yes |  |
| codeSet | → BankCodeSet |  |  |
| name | String | yes |  |
| code | String | yes |  |
| aliases | String[] |  |  |
| blocked | Boolean |  |  |
| blockedReason | String |  |  |

### PayrollReminderSetting

Whether, and to whom, payroll deadline reminders are emailed for a client. Off until someone switches it on.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| enabled | Boolean |  |  |
| remindClient | Boolean |  | Email the client's contact (from the engagement) about inputs and approval they owe. |
| remindTeam | Boolean |  | Email the bureau team working on the client a digest of overdue and imminent deadlines. |
| leadDays | Int |  | Remind this many days before a deadline, and after it passes. |
| extraEmails | String[] |  |  |
| updatedBy | String |  |  |
| updatedAt | DateTime |  |  |

### PayrollReminderLog

Every reminder email sent: to whom, about which month, when. Also what keeps the same reminder from going out twice in a day.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| periodId | String | yes |  |
| kind | String | yes |  |
| toEmail | String | yes |  |
| subject | String | yes |  |
| day | DateTime | yes | The calendar day (UTC) it was sent on. |
| sentAt | DateTime |  |  |

### PayrollCalendarEntry

One pay month's concrete dates. Worked out from the setting, then adjustable (a public holiday, an agreed exception) with a reason.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| periodId | String | yes | (unique) |
| period | → PayrollPeriod |  |  |
| inputCutoff | DateTime | yes |  |
| draftDue | DateTime | yes |  |
| approvalDue | DateTime | yes |  |
| payDate | DateTime | yes |  |
| remittanceDue | DateTime | yes |  |
| adjusted | Boolean |  |  |
| adjustReason | String |  |  |
| adjustedBy | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### PayrollInputItem

One input the client owes for a pay month, and whether it has come.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| kind | String | yes |  |
| status | InputItemStatus |  |  |
| receivedAt | DateTime |  |  |
| markedBy | String |  |  |
| markedByUserId | String |  |  |
| note | String |  | How and from whom it arrived, or why it does not apply. |
| createdAt | DateTime |  |  |

### PayrollInputIssue

A missing or inconsistent item found in a client's inputs, kept as a log with how it was settled.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| kind | String |  |  |
| description | String | yes |  |
| status | InputIssueStatus |  |  |
| raisedBy | String | yes |  |
| raisedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| resolvedBy | String |  |  |
| resolvedAt | DateTime |  |  |
| resolution | String |  |  |

### RuleRelease

A statutory rule version held by the bureau (its master set), put forward for release to its clients. The checksum pins exactly what was proposed, verified and published: if the master rule is changed afterwards, the release no longer matches and cannot go out.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| bureauOrganizationId | String | yes |  |
| bureau | → Organization |  |  |
| kind | RuleKind | yes |  |
| ruleId | String | yes | The master rule row in the bureau's own organization. |
| label | String | yes |  |
| version | String | yes |  |
| effectiveFrom | DateTime | yes |  |
| summary | String | yes | What changed and why. |
| source | String | yes | The legal basis or source: the law, gazette, circular or notice this comes from. |
| jurisdiction | String |  | Where the rule applies and to whom, as the proposer recorded it. Null on releases made before these were asked for. Neither changes who a rule is applied to. |
| category | String |  |  |
| checksum | String | yes |  |
| status | RuleReleaseStatus |  |  |
| proposedBy | String | yes |  |
| proposedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| publishedAt | DateTime |  |  |
| publishedBy | String |  |  |
| withdrawnReason | String |  |  |
| withdrawnBy | String |  |  |
| verifications | → RuleVerification[] |  |  |
| publications | → RulePublication[] |  |  |

### RuleVerification

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| releaseId | String | yes |  |
| release | → RuleRelease |  |  |
| slot | VerifierSlot | yes |  |
| verifierName | String | yes |  |
| verifierUserId | String | yes |  |
| note | String | yes | What the rate was checked against. |
| checksum | String | yes | The checksum of the rule at the moment it was verified. |
| createdAt | DateTime |  |  |

### RulePublication

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| releaseId | String | yes |  |
| release | → RuleRelease |  |  |
| clientOrganizationId | String | yes |  |
| client | → Organization |  |  |
| outcome | RulePublicationOutcome | yes |  |
| message | String |  |  |
| publishedBy | String | yes |  |
| createdAt | DateTime |  |  |

### ClientEngagement

The commercial terms and contacts for one client of the bureau. Lives with the bureau; the client organization holds the payroll data.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| bureauOrganizationId | String | yes |  |
| bureau | → Organization |  |  |
| clientOrganizationId | String | yes | (unique) |
| client | → Organization |  |  |
| package | EngagementPackage | yes |  |
| status | EngagementStatus |  |  |
| startDate | DateTime | yes |  |
| termMonths | Int | yes | 6 or 12 months. |
| perEmployeeRate | Decimal |  |  |
| monthlyMinimum | Decimal |  |  |
| onboardingFee | Decimal |  |  |
| addOns | String |  |  |
| contactName | String |  |  |
| contactEmail | String |  |  |
| contactPhone | String |  |  |
| slaTerms | String |  | Agreed turnaround and service levels, in the client's words. |
| dpaReference | String |  | Reference to the signed data-processing terms, and when they were signed. |
| dpaSignedAt | DateTime |  |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### StaffClientAccess

Which bureau staff may work in which client organization. Whoever manages the bureau can work in all of them without a grant.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| bureauOrganizationId | String | yes |  |
| bureau | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| clientOrganizationId | String | yes |  |
| client | → Organization |  |  |
| grantedBy | String | yes |  |
| grantedByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### User

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| email | String | yes | (unique) |
| name | String | yes |  |
| passwordHash | String | yes |  |
| role | Role | yes |  |
| active | Boolean |  |  |
| employeeId | String |  | (unique) |
| employee | → Employee |  |  |
| supervisedBeats | → Beat[] |  |  |
| lastLoginAt | DateTime |  |  |
| failedLoginAttempts | Int |  |  |
| lockedUntil | DateTime |  |  |
| sessionVersion | Int |  |  |
| external | Boolean |  | An outsourced HR officer or administrator (not an employee of the company): requires two-factor sign-in and an end date. |
| accessEndsOn | DateTime |  | The last day this person can sign in (required for an external user). Null = no end. |
| functionGrants | → UserFunctionGrant[] |  |  |
| tenantOwnerDesignations | → TenantOwnerDesignation[] |  |  |
| policyGrants | → UserPolicyGrant[] |  |  |
| minimumWageApproverGrants | → MinimumWageApproverGrant[] |  |  |
| probationDeciderRows | → ProbationDecider[] |  |  |
| totpSecret | String |  |  |
| totpEnabled | Boolean |  |  |
| totpVerifiedAt | DateTime |  |  |
| backupCodes | String[] |  | Bcrypt-hashed one-time backup codes; a code is removed from the array once used. |
| passwordResetTokens | → PasswordResetToken[] |  |  |
| clientAccess | → StaffClientAccess[] |  |  |
| supportGrants | → SupportAccessGrant[] |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### PasswordResetToken

Single-use, short-lived password reset tokens — only the bcrypt hash is stored, never the raw token.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| tokenHash | String | yes | (unique) |
| expiresAt | DateTime | yes |  |
| usedAt | DateTime |  |  |
| createdAt | DateTime |  |  |

### NumberingRule

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| entity | String | yes |  |
| prefix | String | yes |  |
| separator | String |  |  |
| digits | Int |  |  |
| nextNumber | Int |  |  |
| updatedAt | DateTime |  |  |

### Department

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| employees | → Employee[] |  |  |
| probationDeciders | → ProbationDecider[] |  |  |
| trainingBudgets | → TrainingBudget[] |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| requisitions | → JobRequisition[] |  |  |
| journalLines | → JournalLine[] |  |  |

### CostCenter

An independent cost-grouping dimension — assignable to departments, contracts, and beats — for grouping costs your own way (e.g. by region or business unit) independent of the client/contract structure. Feeds budgeting and cost-center reporting.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| description | String |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| departments | → Department[] |  |  |
| contracts | → Contract[] |  |  |
| beats | → Beat[] |  |  |
| budgets | → CostCenterBudget[] |  |  |
| purchaseOrders | → PurchaseOrder[] |  |  |
| purchaseInvoices | → PurchaseInvoice[] |  |  |
| fixedAssets | → FixedAsset[] |  |  |
| jobRequisitions | → JobRequisition[] |  |  |
| journalLines | → JournalLine[] |  |  |

### CostCenterBudget

A per-cost-center, per-period budget for budget-vs-actual variance reporting.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| costCenterId | String | yes |  |
| costCenter | → CostCenter |  |  |
| year | Int | yes |  |
| month | Int | yes |  |
| budgetedAmount | Decimal | yes |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### EmployeeCategory

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| description | String |  |  |
| employees | → Employee[] |  |  |
| siteQuotas | → SiteQuota[] |  |  |
| hourlyRates | → HourlyRate[] |  |  |
| contractRates | → ContractRate[] |  |  |
| salaryStructures | → SalaryStructure[] |  |  |
| deployments | → Deployment[] |  |  |
| workRegister | → WorkRegister[] |  |  |
| requisitions | → JobRequisition[] |  |  |
| checklistItems | → ChecklistTemplateItem[] |  |  |
| jobDescriptions | → JobDescription[] |  |  |
| documentRequirements | → EmployeeDocumentRequirement[] |  |  |
| kitPacks | → KitPack[] |  |  |
| trainingRequirements | → TrainingRequirement[] |  |  |
| companyPolicies | → CompanyPolicy[] |  |  |
| careerPathsFrom | → CareerPath[] |  |  |
| careerPathsTo | → CareerPath[] |  |  |
| promotionsFrom | → PromotionProposal[] |  |  |
| promotionsTo | → PromotionProposal[] |  |  |
| successionRoles | → SuccessionRole[] |  |  |
| roleSkills | → RoleSkill[] |  |  |

### EmployeeImportBatch

One bulk import of employees from a file: who, when, which file, and what happened to each row. Never changed afterwards.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| fileName | String | yes |  |
| rowCount | Int | yes |  |
| importedCount | Int | yes |  |
| skippedCount | Int | yes |  |
| warningCount | Int | yes |  |
| outcomes | Json | yes | Per row: line, outcome (IMPORTED / SKIPPED), employee number, and the errors or warnings found. |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| employees | → Employee[] |  |  |

### Employee

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| importBatchId | String |  |  |
| importBatch | → EmployeeImportBatch |  |  |
| clientInputRows | → ClientInputRow[] |  |  |
| employeeNumber | String | yes |  |
| payingBankId | String |  | The paying bank this person's salary is paid from. Empty = the organization's default paying bank. It is copied onto the payment when the payment batches are made. |
| payingBank | → PayingBank |  |  |
| firstName | String | yes |  |
| middleName | String |  |  |
| lastName | String | yes |  |
| gender | Gender |  |  |
| dateOfBirth | DateTime |  |  |
| phone | String |  |  |
| email | String |  |  |
| address | String |  |  |
| nhfContributes | Boolean |  | Has chosen to contribute to the National Housing Fund (voluntary: 2.5% of basic pay, remitted by the end of the month). Off unless chosen. |
| nhfOptedInOn | DateTime |  | The day they chose it; cleared when they stop. |
| stateOfResidence | String |  | The state PAYE is due to (one of the 36 states or FCT, under its proper name). Copied onto each payroll record when it is calculated. |
| employmentDate | DateTime | yes |  |
| exitDate | DateTime |  |  |
| anonymizedAt | DateTime |  | Set when the personal details were removed after the retention period (the record, employee number and pay figures stay). |
| status | EmployeeStatus |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| departmentId | String |  |  |
| department | → Department |  |  |
| bankName | String |  |  |
| accountNumber | String |  |  |
| accountName | String |  |  |
| taxId | String |  |  |
| pensionPin | String |  |  |
| ninEnc | String |  | D8: the national ID number, sealed (enc:v1:...); the keyed hashes of the sealed numbers (exact matching only); the last four characters kept for display. See docs/plans/d8-foundation.md. |
| ninHash | String |  |  |
| ninLast4 | String |  |  |
| accountNumberHash | String |  |  |
| accountNumberLast4 | String |  |  |
| taxIdHash | String |  |  |
| pensionPinHash | String |  |  |
| pfa | String |  |  |
| annualRent | Decimal |  |  |
| currentClientId | String |  |  |
| currentClient | → Client |  |  |
| currentBeatId | String |  |  |
| currentBeat | → Beat |  |  |
| reportingManagerId | String |  |  |
| reportingManager | → Employee |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| user | → User |  |  |
| deployments | → Deployment[] |  |  |
| rosterEntries | → RosterEntry[] |  |  |
| rosterExceptions | → RosterException[] |  |  |
| rosterExceptionsOther | → RosterException[] |  |  |
| attendancePunches | → AttendancePunch[] |  |  |
| movements | → StaffMovement[] |  |  |
| workRegister | → WorkRegister[] |  |  |
| timeEntries | → TimeEntry[] |  |  |
| salaryOverrides | → EmployeeSalaryOverride[] |  |  |
| payRates | → EmployeePayRate[] |  |  |
| payRateProposals | → PayRateProposal[] |  |  |
| hourlyRates | → HourlyRate[] |  |  |
| compensationTypes | → EmployeeCompensationType[] |  |  |
| payrollRecords | → PayrollRecord[] |  |  |
| overtime | → Overtime[] |  |  |
| arrears | → Arrears[] |  |  |
| deductions | → Deduction[] |  |  |
| otherEarnings | → OtherEarning[] |  |  |
| validationIssues | → PayrollValidationIssue[] |  |  |
| paymentTxns | → PaymentTransaction[] |  |  |
| leaveRequests | → LeaveRequest[] |  |  |
| sickSpells | → SickSpell[] |  |  |
| holidayAdjustments | → HolidayAdjustment[] |  |  |
| directReports | → Employee[] |  |  |
| feedbackReceived | → PerformanceFeedback[] |  |  |
| probationDecisions | → ProbationDecision[] |  |  |
| probationReviews | → ProbationReview[] |  |  |
| retentionHolds | → RetentionHold[] |  |  |
| trainingEnrolments | → TrainingEnrolment[] |  |  |
| trainingNeeds | → TrainingNeed[] |  |  |
| trainingRequests | → TrainingRequest[] |  |  |
| skillAssessments | → SkillAssessment[] |  |  |
| surveyAccessCodes | → SurveyAccessCode[] |  |  |
| recognitionAwards | → RecognitionAward[] |  |  |
| promotionProposals | → PromotionProposal[] |  |  |
| successionCandidates | → SuccessionCandidate[] |  |  |
| documents | → EmployeeDocument[] |  |  |
| trainings | → EmployeeTraining[] |  |  |
| disciplinaryRecords | → DisciplinaryRecord[] |  |  |
| onboardingTasks | → OnboardingTask[] |  |  |
| exitRecords | → ExitRecord[] |  |  |
| recurringDeductionRules | → RecurringDeductionRule[] |  |  |
| assignedFixedAssets | → FixedAsset[] |  |  |
| employmentContracts | → EmploymentContract[] |  |  |
| relationsCases | → RelationsCase[] |  |  |
| exitSettlements | → ExitSettlement[] |  |  |
| candidateRecord | → Candidate |  |  |
| managedRequisitions | → JobRequisition[] |  |  |
| panelSeats | → InterviewPanelMember[] |  |  |
| internalApplications | → Candidate[] |  |  |
| stockMovements | → StockMovement[] |  |  |
| staffLoans | → StaffLoan[] |  |  |
| generatedLetters | → GeneratedLetter[] |  |  |
| contacts | → EmployeeContact[] |  |  |
| guarantors | → EmployeeGuarantor[] |  |  |
| changeRequests | → EmployeeChangeRequest[] |  |  |
| policyAcknowledgements | → PolicyAcknowledgement[] |  |  |
| hrEnquiries | → HrEnquiry[] |  |  |
| probationReconsiderations | → ProbationReconsideration[] |  |  |
| dataAccessRequests | → DataAccessRequest[] |  |  |
| appraisals | → Appraisal[] |  |  |
| improvementPlans | → PerformanceImprovementPlan[] |  |  |
| erasures | → EmployeeErasure[] |  |  |
| journalLines | → JournalLine[] |  |  |

### EmployeeDocument

Employee documents (ID, licenses, contracts, certificates). Metadata-only — fileReference is a filename/reference/description, matching the ClientInvoiceDeduction.supportingDocument convention (this app has no object storage configured).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| documentType | DocumentType | yes |  |
| documentNumber | String |  |  |
| issueDate | DateTime |  |  |
| expiryDate | DateTime |  |  |
| fileReference | String | yes |  |
| notes | String |  |  |
| uploadedBy | String | yes |  |
| createdAt | DateTime |  |  |
| typeId | String |  | Electronic documents (2026-11-07). A row with no type and no versions is a reference-only record from before document management. |
| type | → EmployeeDocumentType |  |  |
| status | DocumentStatus |  | Null for a reference-only record: no approval is invented for it. |
| description | String |  |  |
| archivedBy | String |  |  |
| archivedAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| submittedBy | String |  | The approval workflow: submitted by one person, taken and decided by another (never the uploader or the submitter). |
| submittedByUserId | String |  |  |
| submittedAt | DateTime |  |  |
| reviewedBy | String |  |  |
| reviewedByUserId | String |  |  |
| reviewStartedAt | DateTime |  |  |
| reviewedAt | DateTime |  |  |
| reviewNote | String |  | The reason for a rejection, or the approver's note. |
| versions | → EmployeeDocumentVersion[] |  |  |
| sickSpells | → SickSpell[] |  |  |
| onboardingTasks | → OnboardingTask[] |  |  |
| exitTasks | → ExitTask[] |  |  |

### EmployeeDocumentType

A kind of document within a category. Data, not code: an administrator adds, renames or switches off types. Standard types are seeded for each company.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| category | DocumentCategory | yes |  |
| code | String | yes |  |
| name | String | yes |  |
| requiresApproval | Boolean |  |  |
| hasExpiry | Boolean |  |  |
| sensitive | Boolean |  | Needs the document-sensitive permission to open (identification and medical by default). |
| active | Boolean |  |  |
| standard | Boolean |  |  |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| documents | → EmployeeDocument[] |  |  |
| templateItems | → ChecklistTemplateItem[] |  |  |
| onboardingTasks | → OnboardingTask[] |  |  |
| exitTasks | → ExitTask[] |  |  |
| requirements | → EmployeeDocumentRequirement[] |  |  |

### EmployeeDocumentVersion

One uploaded file of a document. A replacement is a new version: the earlier ones are kept and can be inspected. The bytes are in EmployeeDocumentBlob, so listing versions never loads them.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| documentId | String | yes |  |
| document | → EmployeeDocument |  |  |
| version | Int | yes |  |
| fileName | String | yes |  |
| mimeType | String | yes |  |
| sizeBytes | Int | yes |  |
| sha256 | String | yes | SHA-256 of the file as uploaded, checked again when it is read back. |
| uploadedBy | String | yes |  |
| uploadedByUserId | String |  |  |
| uploadedAt | DateTime |  |  |
| replacedBy | String |  | Set when a newer version replaces this one. |
| replacedAt | DateTime |  |  |
| blob | → EmployeeDocumentBlob |  |  |

### EmployeeDocumentBlob

The file itself, encrypted (AES-256-GCM) before it is saved. Without the key (DOCUMENT_ENCRYPTION_KEY) it cannot be read.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| versionId | String | yes | (key) |
| version | → EmployeeDocumentVersion |  |  |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| data | Bytes | yes |  |
| iv | Bytes | yes |  |
| authTag | Bytes | yes |  |
| keyId | String |  |  |

### EmployeeDocumentRequirement

A document type the company requires, of everyone or of one employee category. Drives the missing-document tracking: an employee has it only when an approved, unexpired document of the type is on file. The company sets these; nothing is seeded.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| typeId | String | yes |  |
| type | → EmployeeDocumentType |  |  |
| categoryId | String |  | Null = every employee. |
| category | → EmployeeCategory |  |  |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### EmployeeTraining

Training & certifications — critical for a security workforce (firearms license, first aid, tactical training). expiryDate drives compliance/expiry reports and alerts.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| courseName | String | yes |  |
| provider | String |  |  |
| certificateNumber | String |  |  |
| issueDate | DateTime | yes |  |
| expiryDate | DateTime |  |  |
| status | TrainingStatus |  |  |
| fileReference | String |  |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |
| enrolmentId | String |  | The training enrolment whose attendance created this record, if it was created that way (null for a certificate HR recorded by hand). (unique) |
| enrolment | → TrainingEnrolment |  |  |

### DisciplinaryRecord

Disciplinary actions and commendations — maker/checker: raised PENDING, then approved/rejected (mirrors StaffMovement's request→approve pattern).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| type | DisciplinaryType | yes |  |
| incidentDate | DateTime | yes |  |
| description | String | yes |  |
| actionTaken | String |  |  |
| issuedBy | String | yes |  |
| issuedByUserId | String |  | Who raised it, so the person who raises a sanction does not also approve it (governance step 2b). Null before this rule: it does not apply. |
| status | ApprovalStatus |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  | The approver was also the raiser, being the only holder of the right needed (flagged, with the reason kept). |
| approvedSingleReason | String |  |  |
| remarks | String |  |  |
| caseId | String |  | The employee-relations case (investigation / hearing) this sanction came out of, if any. |
| relationsCase | → RelationsCase |  |  |
| createdAt | DateTime |  |  |

### OnboardingTask

Per-employee onboarding checklist — standard tasks are seeded automatically on hire (see ONBOARDING_TASKS); HR can also add ad-hoc tasks and check them off.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| taskName | String | yes |  |
| status | ChecklistStatus |  |  |
| dueDate | DateTime |  |  |
| completedBy | String |  |  |
| completedAt | DateTime |  |  |
| notes | String |  |  |
| sortOrder | Int |  |  |
| responsibleRole | String |  | Who is expected to do it (free text — "HR", "IT", "Supervisor"), copied from the template. |
| mandatory | Boolean |  |  |
| createdAt | DateTime |  |  |
| documentTypeId | String |  | Copied from the template when the task is made; the document that completes it is attached when it is uploaded. |
| documentType | → EmployeeDocumentType |  |  |
| documentId | String |  |  |
| document | → EmployeeDocument |  |  |

### ExitRecord

Offboarding / exit management — maker/checker like StaffMovement. Approval sets Employee.status + exitDate and auto-seeds the clearance checklist (see EXIT_CLEARANCE_TASKS).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| exitType | ExitType | yes |  |
| noticeDate | DateTime | yes |  |
| lastWorkingDate | DateTime | yes |  |
| reason | String | yes |  |
| status | ApprovalStatus |  |  |
| initiatedBy | String | yes |  |
| approvedBy | String |  |  |
| remarks | String |  |  |
| reasonCategory | ExitReasonCategory |  |  |
| noticePeriodDays | Int |  | Notice the employee owed under their contract (or the org default) — frozen at initiation so a later policy edit can't rewrite a settlement that's already being prepared. |
| summaryDismissal | Boolean |  | Gross-misconduct dismissal: no notice pay is owed by the employer. |
| eligibleForRehire | Boolean |  |  |
| exitInterviewDate | DateTime |  |  |
| exitInterviewNotes | String |  |  |
| exitInterviewBy | String |  |  |
| initiatedByUserId | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |
| tasks | → ExitTask[] |  |  |
| settlement | → ExitSettlement |  |  |

### ExitTask

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| exitRecordId | String | yes |  |
| exitRecord | → ExitRecord |  |  |
| taskName | String | yes |  |
| status | ChecklistStatus |  |  |
| completedBy | String |  |  |
| completedAt | DateTime |  |  |
| notes | String |  |  |
| sortOrder | Int |  |  |
| dueDate | DateTime |  |  |
| responsibleRole | String |  |  |
| mandatory | Boolean |  |  |
| blocksSettlement | Boolean |  | When true the settlement can't be approved until this item is DONE / NOT_APPLICABLE. |
| systemKey | String |  | "FINAL_SETTLEMENT" is auto-completed by the system when the settlement is approved. |
| documentTypeId | String |  |  |
| documentType | → EmployeeDocumentType |  |  |
| documentId | String |  |  |
| document | → EmployeeDocument |  |  |
| createdAt | DateTime |  |  |

### HrPolicy

One per organization — every number a buyer might want to change without a code change: probation/notice defaults, alert windows, offer validity, and the end-of-service rules (leave encashment, gratuity, severance, notice pay). Defaults are conservative; gratuity and severance ship OFF because they're jurisdiction-specific.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| defaultProbationMonths | Int |  |  |
| maxProbationMonths | Int |  |  |
| defaultNoticeDays | Int |  |  |
| retirementAge | Int |  |  |
| contractAlertDays | Int |  |  |
| probationAlertDays | Int |  |  |
| probationEscalationDays | Int |  | An undecided probation moves to the approvals list once it has been past its end date for this many days (0 = never). |
| probationWorkflow | Boolean |  | The recommend, HR review, independent decision and employee response flow for probation (docs/plans/probation-workflow-plan.md). OFF: the HR approver decides as before. |
| probationResponseDays | Int |  | Days after HR tells the employee that they may respond (that day counts); 0 = no time limit. |
| longServiceYears | Int[] |  | The anniversaries (in whole years) HR is prompted about for long-service recognition. A prompt only: never an award. |
| promotionApplyAlertDays | Int |  | An approved promotion not yet applied for this many days is flagged in the HR digest (0 = never). |
| offerValidityDays | Int |  |  |
| relationsCaseSlaDays | Int |  |  |
| enquiryResponseDays | Int |  | An HR enquiry should have a first reply within this many working days (Monday to Friday, not a public holiday the company has entered). Overdue ones are listed in the HR digest. |
| sopReviewMonths | Int |  | A procedure (SOP) needs a review date no later than this many months after it takes effect (and, when marked reviewed, after today). Handbooks and policies are not held to it. |
| reconsiderationEnabled | Boolean |  |  |
| reconsiderationWindowDays | Int |  | A reconsideration can be asked for within this many days of the failed decision. |
| probationCeilingMonths | Int |  | The total probation (original plus every extension) may not exceed this many months. A lawyer should confirm what the law allows. |
| reconsiderationMax | Int |  | At most this many reconsiderations per contract: a second failure is final. |
| reconsiderationMinJustification | Int |  |  |
| reconsiderationMinExpectations | Int |  |  |
| pipDefaultDays | Int |  |  |
| pipMaxDays | Int |  |  |
| pipMaxExtensions | Int |  |  |
| pipMaxExtensionDays | Int |  |  |
| pipReviewIntervalDays | Int |  |  |
| dailyRateDivisor | Int |  | Monthly pay ÷ this = one day's pay (30 = calendar-month convention; 26 = working days). |
| leaveEncashmentEnabled | Boolean |  |  |
| leaveEncashmentBasis | EosPayBasis |  |  |
| leaveEncashmentRespectsEligibility | Boolean |  | Only encash leave once the employee has served the leave policy's eligibility period. |
| leaveEncashmentMaxDays | Int |  |  |
| leaveEncashmentTaxable | Boolean |  |  |
| leaveEncashmentExitTypes | ExitType[] |  |  |
| gratuityEnabled | Boolean |  |  |
| gratuityBasis | EosPayBasis |  |  |
| gratuityMinYears | Int |  |  |
| gratuityDaysPerYear | Decimal |  |  |
| gratuityPartialYears | Boolean |  | Count a part-year proportionally instead of only completed years. |
| gratuityTaxable | Boolean |  |  |
| gratuityExitTypes | ExitType[] |  |  |
| severanceEnabled | Boolean |  |  |
| severanceDaysPerYear | Decimal |  |  |
| severanceTaxable | Boolean |  |  |
| noticePayEnabled | Boolean |  |  |
| noticeRecoveryEnabled | Boolean |  |  |
| noticePayTaxable | Boolean |  |  |
| auditAlertEmails | String[] |  | Extra addresses (for example an outside auditor), on top of everyone who can view the audit log, or instead of them when the next field is false. |
| auditAlertIncludeEveryone | Boolean |  |  |
| loanMaxGrossMultiple | Decimal |  |  |
| loanMaxDeductionPct | Int |  |  |
| advanceMaxGrossPct | Int |  |  |
| nextOfKinRequired | Int |  |  |
| emergencyContactsRequired | Int |  |  |
| guarantorsRequired | Int |  |  |
| guarantorCategoryIds | String[] |  | Categories that must have guarantors; empty = every category. |
| guarantorMaxPerPerson | Int |  | The most employees one person may guarantee at the same time. |
| guarantorSeparateVerifier | Boolean |  | Someone other than whoever recorded a guarantor must verify them. |
| trainingAlertDays | Int |  | Flag a certificate this many days before it expires. |
| trainingEvaluationDays | Int |  | The manager is asked whether a course was applied on the job this many days after the session (0 = never asked). |
| trainingEffectivenessDays | Int |  | The manager is asked whether the training improved performance on the work it targets this many days after the session, for programmes HR has marked (0 = never asked). Stage 3 of the training evaluation. |
| trainingCostApprovalThreshold | Decimal |  | A training cost line at or above this amount (naira) waits for a second person to approve it. Empty = no second person. |
| skillReassessDays | Int |  | A skill assessment older than this many days is listed as stale for HR (0 = never). |
| surveyRetentionMonths | Int |  | Raw survey answers are deleted this many months after a survey closes (0 = never deleted automatically); the anonymised results are kept. |
| sensitiveChangeApproval | Boolean |  | A change needs a second person's approval (otherwise anyone who can edit an employee can change it). |
| bankChangeWatchDays | Int |  | Payroll validation warns when an employee's bank account was changed within this many days (0 = off). |
| appraisalSelfAssessment | Boolean |  | Employees rate themselves before their manager does. |
| appraisalCommentAtOrBelow | Int |  | A written comment is required for a rating at or below this (0 = never)… |
| appraisalCommentAtOrAbove | Int |  | …or at or above this (0 = never). |
| kpiBands | Json |  | KPI achievement bands: [{ fromBp, score }], 10,000 basis points = 100%. Null = the defaults in src/lib/performance.ts. |
| appraisalMinServiceDays | Int |  | Employees with less service than this (at the period end) aren't included in a cycle. |
| probationRequiresAppraisal | Boolean |  | A probation can only be confirmed after a signed-off probation appraisal. |
| probationMinScore | Decimal |  | …scoring at least this (1–5; 0 = any score). |
| dsarResponseDays | Int |  | Days allowed to answer a request for a copy of someone's data, from the day it was received. |
| reminderEmailsEnabled | Boolean |  |  |
| reminderExtraEmails | String[] |  | Addresses that get the digest in addition to every active HR admin. |
| lastDigestAt | DateTime |  |  |
| candidateRetentionMonths | Int |  |  |
| breachNotifyHours | Int |  | Hours allowed to tell the regulator once the company is aware of a breach likely to put people at risk. |
| dpoName | String |  | Who the company has named as its data protection contact, shown on the breach pages and in the notice facts. |
| dpoEmail | String |  |  |
| dpoPhone | String |  |  |
| regulatorName | String |  | The regulator breaches are reported to, and how (portal, address, email), as the company's own procedure. |
| regulatorContact | String |  |  |
| breachRunbook | String |  | The company's own breach procedure in its own words: who assesses, who tells whom, who signs off. |
| employeeRetentionYears | Int |  | Years after leaving that records must be kept for tax and pension duties; after that they can be erased. 0 = off. |
| twoFactorRoles | Role[] |  |  |
| twoFactorEnforceFrom | DateTime |  | From this day the roles above can no longer use the app without two-factor; before it they are only reminded. |
| updatedAt | DateTime |  |  |

### ChecklistTemplateItem

A checklist step that is instantiated onto every new hire (ONBOARDING) or every approved exit (EXIT_CLEARANCE). Edited in Settings so each buyer's own process is what gets seeded.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| kind | ChecklistKind | yes |  |
| taskName | String | yes |  |
| dueOffsetDays | Int |  | Onboarding: days after the start date. Exit: days relative to the last working date (negative = before). |
| responsibleRole | String |  |  |
| mandatory | Boolean |  |  |
| blocksSettlement | Boolean |  | Exit only — see ExitTask.blocksSettlement. |
| systemKey | String |  |  |
| categoryId | String |  | Limit the step to one employee category (null = everyone). |
| category | → EmployeeCategory |  |  |
| documentTypeId | String |  | When set, the step follows an electronic document of this type (it is completed by the approved document, not by hand). |
| documentType | → EmployeeDocumentType |  |  |
| active | Boolean |  |  |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### EmploymentContract

The employee's own terms of employment (distinct from `Contract`, which is a CLIENT service contract). Renewals form a chain via previousContractId; exactly one contract per employee is ACTIVE at a time (enforced in the service).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| contractNumber | String | yes |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| type | EmploymentType | yes |  |
| status | EmploymentContractStatus |  |  |
| jobTitle | String | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime |  |  |
| probationMonths | Int |  |  |
| probationEndDate | DateTime |  |  |
| probationOutcome | ProbationOutcome |  |  |
| probationExtensions | Int |  |  |
| noticePeriodDays | Int |  |  |
| signedDate | DateTime |  |  |
| documentReference | String |  |  |
| previousContractId | String |  |  |
| previousContract | → EmploymentContract |  |  |
| renewals | → EmploymentContract[] |  |  |
| decisions | → ProbationDecision[] |  |  |
| probationReviews | → ProbationReview[] |  |  |
| reconsiderations | → ProbationReconsideration[] |  |  |
| terminatedAt | DateTime |  |  |
| terminationReason | String |  |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### JobRequisition

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| requisitionNumber | String | yes |  |
| title | String | yes |  |
| departmentId | String |  |  |
| department | → Department |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| beatId | String |  | Free reference to the beat/location being staffed — validated in the service. |
| hiringManagerId | String |  |  |
| hiringManager | → Employee |  |  |
| headcount | Int |  |  |
| employmentType | EmploymentType |  |  |
| budgetedMonthlyGross | Decimal |  |  |
| justification | String | yes |  |
| targetStartDate | DateTime |  |  |
| status | RequisitionStatus |  |  |
| requestedBy | String | yes |  |
| requestedById | String | yes |  |
| approvedBy | String |  |  |
| approvedAt | DateTime |  |  |
| decisionNote | String |  |  |
| publishedAt | DateTime |  | When it was published inside the company (empty = not published). An employee sees it only while it is published, approved and before the deadline. |
| applicationDeadline | DateTime |  | The last day employees may apply (a day only). Mandatory to publish. |
| vacancySummary | String |  | What employees are told about the vacancy, written by HR at publication. The justification, budget and hiring manager are never shown to employees. |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| candidates | → Candidate[] |  |  |
| criteria | → RequisitionCriterion[] |  |  |
| screeningCriteria | → ScreeningCriterion[] |  |  |
| costLines | → RecruitmentCostLine[] |  |  |

### Candidate

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| candidateNumber | String | yes |  |
| requisitionId | String | yes |  |
| requisition | → JobRequisition |  |  |
| firstName | String | yes |  |
| lastName | String | yes |  |
| phone | String |  |  |
| email | String |  |  |
| source | CandidateSource |  |  |
| stage | CandidateStage |  |  |
| expectedMonthlyGross | Decimal |  |  |
| resumeReference | String |  |  |
| notes | String |  |  |
| rejectionReason | String |  |  |
| stageChangedAt | DateTime |  |  |
| employeeId | String |  | Set once the candidate is converted into an employee. (unique) |
| employee | → Employee |  |  |
| applicantEmployeeId | String |  | Set when the applicant is an existing employee who applied to a published vacancy (an internal applicant). Not the same as employeeId, which is set when someone is HIRED. |
| applicantEmployee | → Employee |  |  |
| anonymizedAt | DateTime |  | Set when the candidate's personal details were removed under the retention rule. |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| interviews | → Interview[] |  |  |
| checks | → CandidateCheck[] |  |  |
| offers | → JobOffer[] |  |  |
| selection | → CandidateSelection |  |  |
| internalMoves | → PromotionProposal[] |  | The promotion proposals started from this (internal) candidate. |
| screenings | → CandidateScreening[] |  |  |
| shortlist | → CandidateShortlist |  |  |

### Interview

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| candidateId | String | yes |  |
| candidate | → Candidate |  |  |
| round | Int |  |  |
| scheduledAt | DateTime | yes |  |
| mode | String |  |  |
| interviewer | String | yes |  |
| score | Int |  | 1–5 scorecard rating, set when feedback is recorded. |
| recommendation | InterviewRecommendation |  |  |
| feedback | String |  |  |
| completedAt | DateTime |  |  |
| panelClosedAt | DateTime |  | When the panel's scoring was closed (the last member submitted, or the chair or HR closed it). Until then no member sees another's scorecard. Empty for an interview with no panel. |
| panelClosedBy | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| panelMembers | → InterviewPanelMember[] |  |  |

### InterviewPanelMember

One employee on an interview's panel (two to five, one chair), with their own scorecard summary. Advice only: nothing here ranks, filters or rejects a candidate.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| interviewId | String | yes |  |
| interview | → Interview |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| isChair | Boolean |  |  |
| submittedAt | DateTime |  | Set when the member submits their scorecard. |
| recommendation | InterviewRecommendation |  |  |
| comment | String |  | A free-text comment about a person who may not be an employee: cleared when an unsuccessful applicant is anonymised. |
| createdAt | DateTime |  |  |
| scores | → ScorecardScore[] |  |  |

### RequisitionCriterion

A criterion a requisition's candidates are scored on (three to six per requisition, no weighting).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| requisitionId | String | yes |  |
| requisition | → JobRequisition |  |  |
| position | Int | yes |  |
| name | String | yes |  |
| createdAt | DateTime |  |  |
| scores | → ScorecardScore[] |  |  |

### ScorecardScore

One panel member's score (1 to 5) on one criterion.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| panelMemberId | String | yes |  |
| panelMember | → InterviewPanelMember |  |  |
| criterionId | String | yes |  |
| criterion | → RequisitionCriterion |  |  |
| score | Int | yes |  |
| comment | String |  | Free text: cleared when an unsuccessful applicant is anonymised. |

### CandidateSelection

The panel chair's recommendation to select a candidate, and the second person's decision on it. An offer for a candidate a panel interviewed needs an APPROVED selection.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| candidateId | String | yes | (unique) |
| candidate | → Candidate |  |  |
| status | SelectionStatus |  |  |
| recommendedById | String | yes |  |
| recommendedBy | String | yes |  |
| recommendedAt | DateTime |  |  |
| note | String | yes | Free text: cleared when an unsuccessful applicant is anonymised. |
| decidedById | String |  |  |
| decidedBy | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### ScreeningCriterion

A thing a requisition's candidates are screened against (one to ten). Advice only: an answer never ranks, orders, filters or rejects a candidate.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| requisitionId | String | yes |  |
| requisition | → JobRequisition |  |  |
| position | Int | yes |  |
| name | String | yes |  |
| kind | ScreeningKind | yes |  |
| createdAt | DateTime |  |  |
| screenings | → CandidateScreening[] |  |  |

### CandidateScreening

HR's recorded answer for one candidate and one criterion: met, not met or unclear, with the evidence for a met or not met.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| candidateId | String | yes |  |
| candidate | → Candidate |  |  |
| criterionId | String | yes |  |
| criterion | → ScreeningCriterion |  |  |
| outcome | ScreeningOutcome | yes |  |
| evidence | String |  | Free text about a person: cleared when an unsuccessful applicant is anonymised. |
| recordedById | String | yes |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### CandidateShortlist

A named person's decision to shortlist a candidate or not, with the reason. It changes nothing else: the candidate's stage is moved by a person.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| candidateId | String | yes | (unique) |
| candidate | → Candidate |  |  |
| decision | ShortlistDecision | yes |  |
| reason | String | yes | Free text about a person: cleared when an unsuccessful applicant is anonymised. |
| decidedById | String | yes |  |
| decidedBy | String | yes |  |
| decidedAt | DateTime |  |  |

### CandidateCheck

Pre-employment vetting step (references, ID, police clearance, guarantor, medical…). A candidate can't be hired while any check is still PENDING or FAILED.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| candidateId | String | yes |  |
| candidate | → Candidate |  |  |
| checkType | CandidateCheckType | yes |  |
| status | CheckStatus |  |  |
| notes | String |  |  |
| checkedBy | String |  |  |
| checkedAt | DateTime |  |  |
| createdAt | DateTime |  |  |

### JobOffer

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| offerNumber | String | yes |  |
| candidateId | String | yes |  |
| candidate | → Candidate |  |  |
| jobTitle | String | yes |  |
| monthlyGross | Decimal | yes |  |
| employmentType | EmploymentType |  |  |
| probationMonths | Int |  |  |
| noticePeriodDays | Int |  |  |
| startDate | DateTime | yes |  |
| validUntil | DateTime | yes |  |
| setPayRate | Boolean |  | Create an effective-dated personal pay rate on hire (office staff). Guards are normally paid from the client contract's agreed rates, so this is switched off for them. |
| status | OfferStatus |  |  |
| createdBy | String | yes |  |
| createdById | String | yes |  |
| approvedBy | String |  |  |
| approvedAt | DateTime |  |  |
| sentAt | DateTime |  |  |
| respondedAt | DateTime |  |  |
| acceptedOn | DateTime |  | The day the candidate accepted, as HR says it (HR analytics A4). Filled with the day the answer is recorded unless HR gives another; never after today and never before the offer was sent. respondedAt is still the moment it was recorded. |
| declineReason | String |  |  |
| decisionNote | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### RecruitmentCostLine

One cash cost of recruiting, against a requisition (HR analytics A4): an agency fee, an advert, a test, a vetting check, a referral bonus, travel. Entered by HR; VOIDED with a reason, never deleted. Staff time and salaries are not recorded here.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| requisitionId | String | yes |  |
| requisition | → JobRequisition |  |  |
| category | RecruitmentCostCategory | yes |  |
| amount | Decimal | yes |  |
| incurredOn | DateTime | yes |  |
| note | String |  | Words about the cost (an invoice reference, a supplier). Kept here, never in the audit log. |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### HrBenefitCostLine

One company-wide cost of a benefit or welfare programme (HR analytics A6): health cover, group life, welfare support, wellness, staff events. Entered by HR with the day it belongs to; VOIDED with a reason, never deleted. It names no person and records no health information. It posts nothing and moves no money.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| category | HrBenefitCategory | yes |  |
| amount | Decimal | yes |  |
| incurredOn | DateTime | yes |  |
| note | String |  | Words about the cost (a supplier, an invoice reference). Kept here, never in the audit log. |
| initiativeId | String |  | The HR initiative this cost belongs to, if any, so the initiative can show what it cost. |
| initiative | → HrInitiative |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### HrInitiative

An HR initiative (HR analytics A6): what HR is trying to move, which system figure measures it, that figure's value the month before it started (frozen when the initiative was created and never edited), and a target. The current figure is always read from the system, never typed. Showing the figures side by side proves nothing about cause.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| purpose | String |  | What it is for, in words. Kept here, never in the audit log. |
| metricId | String | yes | The analytics figure it is measured by (an id from the metric registries). |
| startDate | DateTime | yes |  |
| baselineMonth | String | yes | The month before the start month (YYYY-MM): the baseline is that month's figure. |
| baselineValue | Decimal |  | The system figure for the baseline month when the initiative was created; null when none was available then. In the metric unit. |
| targetValue | Decimal | yes |  |
| status | HrInitiativeStatus |  |  |
| closedOn | DateTime |  |  |
| closedBy | String |  |  |
| closeNote | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| costLines | → HrBenefitCostLine[] |  |  |

### MetricTarget

A target for a metric, effective from a day (HR analytics A4). Every target is kept as history: a figure is compared with the latest target that had started on the last day of its month. The value is a number of days, a percentage or naira, as the metric's unit says.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| metricId | String | yes |  |
| value | Decimal | yes |  |
| effectiveFrom | DateTime | yes |  |
| note | String |  | Words about why (kept here, never in the audit log). |
| setBy | String | yes |  |
| setByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### AnalyticsAlert

A month's HR figure that missed its target (HR analytics A7). One per company, figure and month, raised once and never raised again. It holds company-wide figures only: no person is named. The owner is a staff user chosen to follow it up.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| metricId | String | yes | The scorecard figure (an id from the scorecard definitions). |
| month | String | yes | YYYY-MM. |
| unit | String | yes |  |
| value | Decimal | yes | The figure and the target at the time the alert was raised, in the figure's unit. |
| target | Decimal | yes |  |
| status | AnalyticsAlertStatus |  |  |
| ownerUserId | String |  |  |
| ownerName | String |  |  |
| dueOn | DateTime |  |  |
| note | String |  | Words about the follow-up. Kept here, never in the audit log. Required to resolve or dismiss. |
| raisedAt | DateTime |  |  |
| emailedAt | DateTime |  | When it went into the monthly email; null until then, so it is mailed once. |
| updatedAt | DateTime |  |  |
| updatedBy | String |  |  |

### ScorecardSnapshot

A month of the one-page scorecard frozen by a person with the HR investment right (HR analytics A7). Kept as the rows exactly as they were; there is no edit and no unfreeze, so a frozen month always shows and exports the same numbers.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| month | String | yes | YYYY-MM. |
| data | Json | yes | The scorecard rows and the snapshot version (see src/lib/scorecard.ts). |
| frozenAt | DateTime |  |  |
| frozenBy | String | yes |  |
| frozenByUserId | String | yes |  |

### RelationsCase

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| caseNumber | String | yes |  |
| employeeId | String | yes | The employee the case is about (the complainant for a grievance, the subject for misconduct). |
| employee | → Employee |  |  |
| type | RelationsCaseType | yes |  |
| severity | CaseSeverity |  |  |
| status | CaseStatus |  |  |
| confidential | Boolean |  | Confidential cases show only their existence (not content) to read-only HR viewers. |
| welfareKind | WelfareKind |  | For a welfare case only: the kind of support asked for. |
| summary | String | yes |  |
| description | String | yes |  |
| raisedBy | String | yes |  |
| raisedByUserId | String | yes |  |
| selfRaised | Boolean |  |  |
| assignedTo | String |  |  |
| openedAt | DateTime |  |  |
| dueDate | DateTime |  |  |
| outcome | CaseOutcome |  |  |
| resolution | String |  |  |
| resolvedAt | DateTime |  |  |
| closedAt | DateTime |  |  |
| closedBy | String |  |  |
| resolvedByUserId | String |  | Who resolved it (the person who resolves does not also close it: governance step 2b). Null on a case resolved before this rule: it does not apply to it. |
| closedSingleHolder | Boolean |  | The closer was also the resolver, being the only holder of the right needed (flagged, with the reason kept). |
| closedSingleReason | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| notes | → RelationsCaseNote[] |  |  |
| disciplinaryRecords | → DisciplinaryRecord[] |  |  |

### RelationsCaseNote

Append-only case file entries — never edited or deleted, so the investigation record is intact.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| caseId | String | yes |  |
| relationsCase | → RelationsCase |  |  |
| kind | CaseNoteKind |  |  |
| note | String | yes |  |
| authorName | String | yes |  |
| authorUserId | String | yes |  |
| createdAt | DateTime |  |  |

### ExitSettlement

What an exiting employee is owed (or owes) beyond their final month's pay. Computed from the HrPolicy, reviewed and approved (preparer ≠ approver), then RELEASED into a payroll period as approved OtherEarning / Deduction rows — so PAYE, pension, payslips, payment batches and GL posting all happen in the normal payroll run (or a supplementary run for a locked period).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| settlementNumber | String | yes |  |
| exitRecordId | String | yes | (unique) |
| exitRecord | → ExitRecord |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| status | SettlementStatus |  |  |
| monthlyGross | Decimal | yes | Reference monthly pay the formulas used (snapshot) and how it was found. |
| monthlyBasic | Decimal | yes |  |
| dailyRate | Decimal | yes |  |
| payBasisSource | String | yes |  |
| serviceDays | Int | yes |  |
| serviceYears | Decimal | yes |  |
| leaveAccruedDays | Decimal |  |  |
| leaveTakenDays | Decimal |  |  |
| leavePayableDays | Decimal |  |  |
| noticeRequiredDays | Int |  |  |
| noticeServedDays | Int |  |  |
| noticeShortfallDays | Int |  |  |
| grossEarnings | Decimal |  |  |
| totalDeductions | Decimal |  |  |
| netSettlement | Decimal |  |  |
| payrollPeriodId | String |  |  |
| payrollPeriod | → PayrollPeriod |  |  |
| preparedBy | String | yes |  |
| preparedById | String | yes |  |
| computedAt | DateTime |  |  |
| submittedAt | DateTime |  |  |
| approvedBy | String |  |  |
| approvedAt | DateTime |  |  |
| releasedBy | String |  |  |
| releasedAt | DateTime |  |  |
| remarks | String |  |  |
| calcTrace | Json |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| lines | → ExitSettlementLine[] |  |  |

### ExitSettlementLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| settlementId | String | yes |  |
| settlement | → ExitSettlement |  |  |
| kind | SettlementLineKind | yes |  |
| code | String | yes | LEAVE_ENCASHMENT, GRATUITY, SEVERANCE, NOTICE_PAY, NOTICE_RECOVERY, or a manual code. |
| description | String | yes |  |
| quantity | Decimal |  |  |
| rate | Decimal |  |  |
| amount | Decimal | yes |  |
| taxable | Boolean |  |  |
| manual | Boolean |  | Manual lines (loan recovery, unreturned property, ex-gratia…) survive a recompute. |
| otherEarningId | String |  | Traceability once released: the payroll input rows this line became. |
| deductionId | String |  |  |
| loanId | String |  | Set when the line recovers the balance of a staff loan. |
| holidayAdjustmentId | String |  | Set when the line recovers the balance of an overpayment of holiday pay (a holiday adjustment, piece C3). |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |

### Client

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| contactPerson | String |  |  |
| address | String |  |  |
| phone | String |  |  |
| email | String |  |  |
| status | ClientStatus |  |  |
| startDate | DateTime |  |  |
| endDate | DateTime |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| attendancePeriodLocks | → AttendancePeriodLock[] |  |  |
| contracts | → Contract[] |  |  |
| beats | → Beat[] |  |  |
| employees | → Employee[] |  |  |
| deployments | → Deployment[] |  |  |
| workRegister | → WorkRegister[] |  |  |
| timeEntries | → TimeEntry[] |  |  |
| overtime | → Overtime[] |  |  |
| allocations | → PayrollAllocation[] |  |  |
| movementsFrom | → StaffMovement[] |  |  |
| movementsTo | → StaffMovement[] |  |  |
| invoices | → ClientInvoice[] |  |  |
| receipts | → ClientReceipt[] |  |  |
| invoiceDeductions | → ClientInvoiceDeduction[] |  |  |
| journalLines | → JournalLine[] |  |  |
| receiptRefunds | → ClientRefund[] |  |  |
| notes | → ClientNote[] |  |  |
| taxCertificates | → TaxCertificate[] |  |  |
| salaryStructures | → SalaryStructure[] |  |  |
| rosterRule | → ClientRosterRule |  |  |

### Contract

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| contractNumber | String | yes |  |
| name | String | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime |  |  |
| contractValue | Decimal |  |  |
| billingMethod | BillingMethod |  |  |
| invoiceBasis | ContractInvoiceBasis |  | What an invoice on this contract needs before it can be issued (D7). PAYROLL_LOCKED is today's rule and the only value that can be chosen until slice 3. |
| status | ContractStatus |  |  |
| operativeSharePct | Decimal |  |  |
| businessLine | BusinessLine |  |  |
| defaultStructureId | String |  |  |
| defaultStructure | → SalaryStructure |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| notes | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| rates | → ContractRate[] |  |  |
| beats | → Beat[] |  |  |
| deployments | → Deployment[] |  |  |
| workRegister | → WorkRegister[] |  |  |
| timeEntries | → TimeEntry[] |  |  |
| overtime | → Overtime[] |  |  |
| allocations | → PayrollAllocation[] |  |  |
| invoiceLines | → ClientInvoiceLine[] |  |  |
| movementsFrom | → StaffMovement[] |  |  |
| movementsTo | → StaffMovement[] |  |  |
| journalLines | → JournalLine[] |  |  |
| serviceTypeId | String |  | Which service this contract is billed as; its billing rule applies unless the contract has an approved override. |
| serviceType | → ServiceType |  |  |
| billingRules | → BillingRule[] |  |  |
| payBases | → ContractPayBasis[] |  |  |
| hourlyRates | → HourlyRate[] |  |  |

### ContractRate

CLIENT → CONTRACT → EMPLOYEE CATEGORY → SALARY STRUCTURE → AGREED RATE (effective-dated)

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| salaryStructureId | String | yes |  |
| salaryStructure | → SalaryStructure |  |  |
| agreedRate | Decimal | yes |  |
| operativeSharePct | Decimal |  |  |
| hourlyLeavePct | Decimal |  | The leave pay for staff paid by the hour on THIS contract for this job role (the founder, 2026-11-21): a percentage added to every hour worked at the contract's sites. Blank (null) = the company's percentage from the payroll rules; 0 = no leave pay on this contract. Effective-dated with the rate row; a new row does not carry the old value. |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdAt | DateTime |  |  |

### Beat

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| code | String | yes |  |
| name | String | yes |  |
| bidReference | String |  |  |
| region | String |  |  |
| state | String |  |  |
| lga | String |  |  |
| address | String |  |  |
| siteContact | String |  |  |
| approvedStrength | Int |  |  |
| status | BeatStatus |  |  |
| startDate | DateTime |  |  |
| endDate | DateTime |  |  |
| supervisorId | String |  |  |
| supervisor | → User |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| currentEmployees | → Employee[] |  |  |
| deployments | → Deployment[] |  |  |
| rosters | → Roster[] |  |  |
| siteQuotas | → SiteQuota[] |  |  |
| shiftRequirements | → BeatShiftRequirement[] |  |  |
| pairingRules | → BeatPairingRule[] |  |  |
| attendancePunches | → AttendancePunch[] |  |  |
| workRegister | → WorkRegister[] |  |  |
| timeEntries | → TimeEntry[] |  |  |
| overtime | → Overtime[] |  |  |
| allocations | → PayrollAllocation[] |  |  |
| movementsFrom | → StaffMovement[] |  |  |
| movementsTo | → StaffMovement[] |  |  |
| invoiceLines | → ClientInvoiceLine[] |  |  |
| recurringDeductionRules | → RecurringDeductionRule[] |  |  |
| journalLines | → JournalLine[] |  |  |

### SalaryStructure

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| description | String |  |  |
| calculationMethod | StructureMethod |  |  |
| isPartial | Boolean |  |  |
| isDefault | Boolean |  |  |
| status | StructureStatus |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| clientId | String |  | The client this structure belongs to (empty: company-wide, usable on any client's contracts, as every structure was before). |
| client | → Client |  |  |
| parentId | String |  | The client structure this one sits under, as a role structure (empty: a top-level structure). Two levels only. |
| parent | → SalaryStructure |  |  |
| roles | → SalaryStructure[] |  |  |
| categoryId | String |  | The employee category (job role) a role structure is for. |
| category | → EmployeeCategory |  |  |
| components | → SalaryComponent[] |  |  |
| contractRates | → ContractRate[] |  |  |
| contracts | → Contract[] |  |  |

### SalaryComponent

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| structureId | String | yes |  |
| structure | → SalaryStructure |  |  |
| code | String | yes |  |
| name | String | yes |  |
| calcType | ComponentCalcType |  |  |
| percentage | Decimal |  |  |
| fixedAmount | Decimal |  |  |
| formula | String |  |  |
| taxable | Boolean |  |  |
| pensionable | Boolean |  |  |
| employerCost | Boolean |  |  |
| active | Boolean |  |  |
| sortOrder | Int |  |  |

### EmployeeSalaryOverride

Employee-specific component override (never overwrites the base structure)

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| componentCode | String | yes |  |
| calcType | ComponentCalcType |  |  |
| percentage | Decimal |  |  |
| fixedAmount | Decimal |  |  |
| reason | String | yes |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| approvedBy | String | yes |  |
| status | ApprovalStatus |  |  |
| createdAt | DateTime |  |  |

### EmployeePayRate

Employee-specific monthly gross (e.g. office staff / supervisors not billed per head), effective-dated

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| monthlyGross | Decimal | yes |  |
| structureCode | String |  |  |
| reason | String | yes |  |
| approvedBy | String | yes |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdAt | DateTime |  |  |

### PayRateProposal

A proposed personal monthly gross for an employee (HR or payroll proposes; the payroll manager approves, a second person). It is NOT a pay rate: the pay run reads only EmployeePayRate, and approval is what creates one. Many arrive from the bulk import and from adding an employee, and are decided in one queue.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| monthlyGross | Decimal | yes |  |
| structureCode | String |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  | The last day the adjustment applies. Required for ONBOARDING_OVERRIDE (an adjustment from the onboarding workbook) and for IMPORT (the employee CSV import); blank means no end for the other sources. It becomes the end date of the pay rate that approval makes. |
| reason | String | yes |  |
| source | String |  | Where it came from: MANUAL (the employee's record), NEW_EMPLOYEE (set when the employee was added), IMPORT (the employee CSV import: it must carry an expiry date) or ONBOARDING_OVERRIDE (a guard's personal gross from the onboarding workbook: it must carry an expiry date). |
| status | PayRateProposalStatus |  |  |
| proposedBy | String | yes |  |
| proposedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| appliedRateId | String |  | The EmployeePayRate that approval made. |

### Deployment

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| shift | Shift |  |  |
| startDate | DateTime | yes |  |
| endDate | DateTime |  |  |
| status | DeploymentStatus |  |  |
| movementId | String |  |  |
| endReason | DeploymentEndReason |  | Why the deployment ended on its end date (null for rows that ended in the usual way, and for every row from before 2027-01-22). |
| replacedByDeploymentId | String |  | Set when a same-day replacement ended this record: the id of the deployment that replaced it. Readers that work by date ignore a row that has this set, so nobody is counted twice on that day. |
| createdAt | DateTime |  |  |

### StaffMovement

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| movementType | MovementType | yes |  |
| fromClientId | String |  |  |
| fromClient | → Client |  |  |
| fromContractId | String |  |  |
| fromContract | → Contract |  |  |
| fromBeatId | String |  |  |
| fromBeat | → Beat |  |  |
| toClientId | String | yes |  |
| toClient | → Client |  |  |
| toContractId | String | yes |  |
| toContract | → Contract |  |  |
| toBeatId | String | yes |  |
| toBeat | → Beat |  |  |
| movementDate | DateTime | yes |  |
| effectiveDate | DateTime | yes |  |
| endDate | DateTime |  |  |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| approvedBy | String |  |  |
| status | ApprovalStatus |  |  |
| remarks | String |  |  |
| requestedByUserId | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |

### WorkRegister

Operational source of truth for WHERE an employee worked on each day.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| date | DateTime | yes |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| shift | Shift |  |  |
| attendanceStatus | AttendanceStatus | yes |  |
| hoursWorked | Decimal |  |  |
| overtimeHours | Decimal |  |  |
| supervisor | String |  |  |
| remarks | String |  |  |
| source | EntrySource |  |  |
| locationMismatch | Boolean |  |  |
| mismatchResolved | Boolean |  |  |
| resolutionNote | String |  |  |
| recordedBy | String | yes |  |
| recordedByUserId | String |  | The user who recorded (or last corrected) the day: the person who can never approve it. Empty on days that existed before approval was introduced. |
| approvalStatus | AttendanceApproval |  | NOT_REQUIRED counts like APPROVED. WAITING is the only state that stops a payroll from being approved. |
| approvedAt | DateTime |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### AttendanceRevision

Append-only (a database trigger refuses any update or delete): one row for every correction, approval and withdrawal of approval of an attendance day, with the day exactly as it was and as it became. Deliberately not linked to WorkRegister, so the history survives the day being removed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| workRegisterId | String | yes |  |
| employeeId | String | yes |  |
| date | DateTime | yes |  |
| kind | AttendanceRevisionKind | yes |  |
| reason | String |  |  |
| before | Json | yes |  |
| after | Json | yes |  |
| changedBy | String | yes |  |
| changedByUserId | String | yes |  |
| changedAt | DateTime |  |  |

### PayrollPeriod

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| year | Int | yes |  |
| month | Int | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| status | PeriodStatus |  |  |
| approvedBy | String |  |  |
| approvedAt | DateTime |  |  |
| lockedBy | String |  |  |
| lockedAt | DateTime |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| runs | → PayrollRun[] |  |  |
| overtime | → Overtime[] |  |  |
| deductions | → Deduction[] |  |  |
| otherEarnings | → OtherEarning[] |  |  |
| arrearsOriginal | → Arrears[] |  |  |
| arrearsProcessed | → Arrears[] |  |  |
| invoices | → ClientInvoice[] |  |  |
| exitSettlements | → ExitSettlement[] |  |  |
| calendarEntry | → PayrollCalendarEntry |  |  |
| inputItems | → PayrollInputItem[] |  |  |
| inputIssues | → PayrollInputIssue[] |  |  |
| clientInputs | → ClientInputBatch[] |  |  |

### PayrollRun

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| runNumber | Int | yes |  |
| type | RunType |  |  |
| status | RunStatus |  |  |
| description | String |  |  |
| taxRuleVersion | String |  |  |
| pensionRuleVersion | String |  |  |
| employeeCount | Int |  |  |
| totalGross | Decimal |  |  |
| totalNet | Decimal |  |  |
| totalPaye | Decimal |  |  |
| totalEmployeePension | Decimal |  |  |
| totalEmployerPension | Decimal |  |  |
| totalDeductions | Decimal |  |  |
| totalOvertime | Decimal |  |  |
| totalArrears | Decimal |  |  |
| totalClientBilling | Decimal |  |  |
| totalManagementShare | Decimal |  |  |
| totalEmployerCost | Decimal |  |  |
| totalItf | Decimal |  |  |
| totalNsitf | Decimal |  |  |
| totalNhfMedical | Decimal |  |  |
| totalInsurance | Decimal |  |  |
| totalUniformKits | Decimal |  |  |
| totalRecruitmentTraining | Decimal |  |  |
| totalLeaveReliever | Decimal |  |  |
| totalOutsourcingLeaveAllowance | Decimal |  |  |
| totalEmployerAddOns | Decimal |  |  |
| calculatedBy | String |  |  |
| calculatedAt | DateTime |  |  |
| calculationCount | Int |  |  |
| preparedByUserIds | String[] |  | Everyone who has calculated this payroll. None of them, nor whoever submitted it, may approve it. |
| submittedBy | String |  |  |
| submittedByUserId | String |  |  |
| submittedAt | DateTime |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| approvedAt | DateTime |  |  |
| payslipsIssuedAt | DateTime |  | The Issue step (docs/plans/payroll-issue-step.md): approval authorises the payroll, ISSUE releases its payslips and register to employees and the client. Unset = not issued. Set once by the issue service, never cleared. |
| payslipsIssuedBy | String |  |  |
| payslipsIssuedByUserId | String |  |  |
| reconciledBy | String |  | Sign-off that this payroll has been reconciled to the previous one. Cleared when the payroll is recalculated. |
| reconciledByUserId | String |  |  |
| reconciledAt | DateTime |  |  |
| reconciliationNote | String |  |  |
| reviewedBy | String |  | Who reviewed the payroll and when (empty until reviewed). Cleared whenever the figures change or the payroll is sent back. |
| reviewedByUserId | String |  |  |
| reviewedAt | DateTime |  |  |
| selfReviewed | Boolean |  | The preparer reviewed their own run (small companies only; the rule that sets it comes in a later step). |
| selfApprovedException | Boolean |  | Approved by the person who prepared it under the sole-operator exception (one payroll user only). An independent review must follow: see ApprovalException. |
| approvalExceptions | → ApprovalException[] |  |  |
| reconciliationWaivers | → ReconciliationWaiver[] |  |  |
| reconciliationFindings | → ReconciliationFinding[] |  |  |
| tieOutBy | String |  | The three-way tie-out (net pay on the payslips, net salaries payable in the ledger, net pay in the bank payments, equal to the kobo): who recorded it, when, and the three figures. Set only by the tie-out service, which also moves the payroll to Reconciled. NOT the older reconciledBy/reconciledAt, which is the comparison with the previous payroll. |
| tieOutByUserId | String |  |  |
| tieOutAt | DateTime |  |  |
| tieOutPayslipTotal | Decimal |  |  |
| tieOutLedgerTotal | Decimal |  |  |
| tieOutBankTotal | Decimal |  |  |
| archivedAt | DateTime |  | Archived when the accounting period this payroll ended in was closed by an authorised person (step 4b): when, by whom, and which accounting period (its id, kept without a foreign key so closing never depends on it). Set only by the archiving service, cleared only when that period is reopened. All four are set together with status ARCHIVED. |
| archivedBy | String |  |  |
| archivedByUserId | String |  |  |
| archivedPeriodId | String |  |  |
| prePaymentReconciledBy | String |  | Certified as reconciled BEFORE payment (payroll controls P6): the payslips, the ledger and the payments about to be released agree, line by line, and someone who did not prepare, submit or approve the payroll said so. Set only by the pre-payment certification, all three together. The payroll's status does not change with it; Reconciled is only the after-payment stage. |
| prePaymentReconciledByUserId | String |  |  |
| prePaymentReconciledAt | DateTime |  |  |
| approvedFingerprint | String |  | What was approved to be paid (payroll controls P5): a digest of the payable lines, how many people, and the total net pay. Set at approval, checked at lock, when payment batches are made and when they are released. Empty for a payroll approved before P5. |
| approvedCount | Int |  |  |
| approvedNet | Decimal |  |  |
| approvedFingerprintAt | DateTime |  |  |
| supersededByRunId | String |  | The payroll that replaced this one when it was superseded. Set once, with status SUPERSEDED, and never changed. (No code supersedes a payroll yet.) |
| supersededBy | → PayrollRun |  |  |
| supersedes | → PayrollRun[] |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| records | → PayrollRecord[] |  |  |
| allocations | → PayrollAllocation[] |  |  |
| issues | → PayrollValidationIssue[] |  |  |
| paymentBatches | → PaymentBatch[] |  |  |
| statusEvents | → RunStatusEvent[] |  |  |
| reviewRecords | → PayrollReviewRecord[] |  |  |
| paymentExceptions | → PaymentException[] |  |  |
| remittances | → StatutoryRemittance[] |  |  |
| journalEntry | → JournalEntry |  |  |
| invoices | → ClientInvoice[] |  |  |

### PayrollRecord

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| employeeNumber | String | yes |  |
| employeeName | String | yes |  |
| categoryName | String | yes |  |
| departmentName | String |  |  |
| bankName | String |  |  |
| accountNumber | String |  |  |
| accountName | String |  |  |
| pensionPin | String |  |  |
| pfa | String |  |  |
| taxId | String |  |  |
| payeState | String |  | Copy of the employee's state of residence when the payroll was calculated, so a locked payroll never changes if the employee moves (like pfa). |
| basisDays | Int | yes |  |
| daysWorked | Decimal | yes |  |
| daysAbsent | Int |  |  |
| suspensionDays | Int |  |  |
| overtimeHours | Decimal |  |  |
| monthlyGross | Decimal | yes |  |
| earnedGross | Decimal | yes |  |
| overtimeAmount | Decimal |  |  |
| arrearsAmount | Decimal |  |  |
| otherEarnings | Decimal |  |  |
| totalEarnings | Decimal | yes |  |
| pensionBase | Decimal | yes |  |
| employeePension | Decimal | yes |  |
| employerPension | Decimal | yes |  |
| taxableIncome | Decimal | yes |  |
| paye | Decimal | yes |  |
| otherDeductions | Decimal |  |  |
| totalDeductions | Decimal | yes |  |
| netPay | Decimal | yes |  |
| clientBilling | Decimal |  |  |
| managementShare | Decimal |  |  |
| employerCost | Decimal | yes |  |
| itfAmount | Decimal |  |  |
| nsitfAmount | Decimal |  |  |
| nhfMedicalAmount | Decimal |  |  |
| insuranceAmount | Decimal |  |  |
| uniformKitsAmount | Decimal |  |  |
| recruitmentTrainingAmount | Decimal |  |  |
| leaveRelieverAmount | Decimal |  |  |
| outsourcingLeaveAllowanceAmount | Decimal |  |  |
| totalEmployerAddOns | Decimal |  |  |
| businessLine | String |  | GUARDING / OUTSOURCING when every paid segment shares one business line, BACK_OFFICE when the employee has no contract segments at all (pay-rate only), MIXED otherwise. |
| taxRuleVersion | String | yes |  |
| hasOverride | Boolean |  |  |
| lines | Json | yes |  |
| locations | Json | yes |  |
| calcTrace | Json |  |  |
| createdAt | DateTime |  |  |
| allocations | → PayrollAllocation[] |  |  |
| hourlyLines | → HourlyPayLine[] |  |  |
| hourlyAllowances | → HourlyAllowanceLine[] |  |  |
| hourlyPieces | → HourlyPayPiece[] |  |  |
| paymentTxns | → PaymentTransaction[] |  |  |

### PayrollAllocation

Split of every payroll record by client / contract / beat — powers client & beat reports.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| recordId | String | yes |  |
| record | → PayrollRecord |  |  |
| employeeId | String | yes |  |
| clientId | String |  |  |
| client | → Client |  |  |
| contractId | String |  |  |
| contract | → Contract |  |  |
| beatId | String |  |  |
| beat | → Beat |  |  |
| days | Decimal | yes |  |
| grossAmount | Decimal | yes |  |
| overtimeAmount | Decimal |  |  |
| employerPension | Decimal | yes |  |
| clientBilling | Decimal | yes |  |
| managementShare | Decimal | yes |  |
| itf | Decimal |  |  |
| nsitf | Decimal |  |  |
| nhfMedical | Decimal |  |  |
| insurance | Decimal |  |  |
| uniformKits | Decimal |  |  |
| recruitmentTraining | Decimal |  |  |
| leaveReliever | Decimal |  |  |
| outsourcingLeaveAllowance | Decimal |  |  |
| businessCosts | Decimal |  | Sum of the individual costs above — ITF + NSITF + insurance + uniform&kits + recruitment/training + leave reliever + outsourcing leave allowance (+ NHF/medical if configured). |
| netAmount | Decimal |  |  |

### PayrollValidationIssue

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| category | String | yes |  |
| severity | Severity | yes |  |
| code | String | yes |  |
| message | String | yes |  |
| resolved | Boolean |  |  |
| overridden | Boolean |  |  |
| overrideReason | String |  |  |
| overriddenBy | String |  |  |
| requiresExplanation | Boolean |  | Variance findings must be explained in writing before the payroll can be submitted. |
| explanation | String |  |  |
| explainedBy | String |  |  |
| explainedByUserId | String |  |  |
| explainedAt | DateTime |  |  |
| policyRef | String |  | The policy a COMPLIANCE finding is about (P1 to P6; legal governance, piece G4). Null for every other finding. |
| recommendedAction | String |  | What the payroll team should do about it: the software's plain line (which record to make, which setting to look at), never a legal view. |
| assignedTo | String |  | The owner of a compliance finding, set by a payroll or finance person (piece G4). |
| assignedToUserId | String |  |  |
| assignedAt | DateTime |  |  |
| followUp | FindingFollowUp |  | TRACKING ONLY: it never clears a finding and never unblocks a payroll. Only the gate opening, or the setting being put back, clears it, at the next calculation. |
| followUpNote | String |  |  |
| followUpBy | String |  |  |
| followUpByUserId | String |  |  |
| followUpAt | DateTime |  |  |
| createdAt | DateTime |  |  |

### Overtime

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| date | DateTime | yes |  |
| hours | Decimal | yes |  |
| rate | Decimal |  |  |
| amount | Decimal | yes |  |
| approvalReference | String |  |  |
| approvedBy | String |  |  |
| source | EntrySource |  |  |
| status | ApprovalStatus |  |  |
| createdBy | String | yes |  |
| createdByUserId | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |

### Arrears

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| originalPeriodId | String | yes |  |
| originalPeriod | → PayrollPeriod |  |  |
| arrearsType | ArrearsType | yes |  |
| originalAmount | Decimal | yes |  |
| correctedAmount | Decimal | yes |  |
| difference | Decimal | yes |  |
| grossImpact | Decimal | yes |  |
| pensionableImpact | Decimal |  |  |
| taxImpact | Decimal |  |  |
| pensionImpact | Decimal |  |  |
| netImpact | Decimal |  |  |
| reason | String | yes |  |
| supportingDocument | String |  |  |
| requestedBy | String | yes |  |
| approvedBy | String |  |  |
| status | ApprovalStatus |  |  |
| processedPeriodId | String |  |  |
| processedPeriod | → PayrollPeriod |  |  |
| processedRunId | String |  |  |
| requestedByUserId | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |

### Deduction

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| deductionType | DeductionType | yes |  |
| amount | Decimal | yes |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| reason | String | yes |  |
| authorityReference | String | yes |  |
| supportingDocument | String |  |  |
| requestedBy | String | yes |  |
| approvedBy | String |  |  |
| status | ApprovalStatus |  |  |
| requestedByUserId | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |

### RecurringDeductionRule

Recurring payroll deductions applied automatically on every REGULAR run — distinct from the one-off, per-instance-approved Deduction model above. Scope determines who it applies to: GLOBAL (every paid employee that period), LOCATION (everyone who worked any day at the given beat that period), INDIVIDUAL (one named employee). Never applied on supplementary runs, to avoid double-charging within the same period.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| code | String | yes | Short code — becomes the payslip line / GL head code (e.g. "DEV_LEVY"). |
| scope | DeductionScope | yes |  |
| beatId | String |  |  |
| beat | → Beat |  |  |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| calcType | RecurringDeductionCalcType | yes |  |
| percentage | Decimal |  | % of the employee's total earnings for the period, when calcType = PERCENTAGE_OF_GROSS. |
| fixedAmount | Decimal |  |  |
| active | Boolean |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| reason | String | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### OtherEarning

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| periodId | String | yes |  |
| period | → PayrollPeriod |  |  |
| name | String | yes |  |
| amount | Decimal | yes |  |
| taxable | Boolean |  |  |
| reason | String | yes |  |
| approvedBy | String |  |  |
| status | ApprovalStatus |  |  |
| createdBy | String |  |  |
| createdByUserId | String |  |  |
| approvedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |

### TaxRule

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| version | String | yes |  |
| legalBasis | String |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| payeDueDay | Int |  | PAYE filing dates and the late penalty are RULE DATA, set from the tax adviser's verified values and never assumed. Blank = not set. Day of the month after the pay month on which PAYE is due (1 to 28). |
| annualReturnMonth | Int |  | The annual return is due on this month and day of the year after the tax year. |
| annualReturnDay | Int |  |  |
| latePenaltyPct | Decimal |  | Percentage of unremitted PAYE charged when late (interest is not modelled). |
| bands | → TaxBand[] |  |  |
| reliefs | → TaxRelief[] |  |  |
| exemptions | → TaxExemption[] |  |  |

### TaxBand

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| taxRuleId | String | yes |  |
| taxRule | → TaxRule |  |  |
| sortOrder | Int | yes |  |
| lowerBound | Decimal | yes |  |
| upperBound | Decimal |  |  |
| rate | Decimal | yes |  |

### TaxRelief

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| taxRuleId | String | yes |  |
| taxRule | → TaxRule |  |  |
| code | String | yes |  |
| name | String | yes |  |
| type | ReliefType | yes |  |
| rate | Decimal |  |  |
| amount | Decimal |  |  |
| cap | Decimal |  |  |
| active | Boolean |  |  |

### TaxExemption

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| taxRuleId | String | yes |  |
| taxRule | → TaxRule |  |  |
| code | String | yes |  |
| description | String | yes |  |
| annualGrossCeiling | Decimal | yes |  |
| active | Boolean |  |  |

### PensionRule

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| version | String | yes |  |
| employeeRate | Decimal | yes |  |
| employerRate | Decimal | yes |  |
| pensionableCodes | String[] |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdAt | DateTime |  |  |

### MinimumWageRule

The statutory minimum wage, one effective-dated version per row (bulk onboarding 3b, slice 1b-B; docs/plans/minimum-wage-verified-gate.md). Held in the bureau's own organization as the master and copied to each client by publishing a verified release, like the pension rule. The amount is a monthly figure in naira to the kobo; there is no figure in code. What it says is pinned by a fingerprint (src/lib/minimum-wage.ts) that HR and Finance sign.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| version | String | yes |  |
| jurisdiction | String |  |  |
| monthlyAmount | Decimal | yes |  |
| countedComponents | String[] |  | The pay component codes that count towards the floor; empty means the whole gross counts. Chosen by the adviser. |
| componentsConfirmed | Boolean |  | The adviser's choice of components has been confirmed. The rule cannot be signed until it is true. |
| categories | String[] |  | The employee categories the rule covers; empty means everyone. |
| exemptionsNote | String |  | Who is exempt and why. Part of what is verified. |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdBy | String | yes |  |
| createdByUserId | String |  |  |
| createdAt | DateTime |  |  |
| stateAmounts | → MinimumWageStateAmount[] |  |  |

### MinimumWageSettingChange

A request to change a company's "the statutory minimum wage applies" setting, and the record of every change (bulk onboarding 3b, slice 1b-D1). Switching it OFF is asked for here and applied only when a DIFFERENT person who holds the right to approve decides; switching it back ON is direct and is recorded here as APPLIED. Every attempt is kept, declined ones too. Reasons live on this record, never in the audit log.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| requestedApplies | Boolean | yes | The value the setting is asked to take: false = switch the requirement OFF, true = switch it back ON. |
| status | MinimumWageChangeStatus |  |  |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| requestedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionReason | String |  |  |

### MinimumWageApproverGrant

A named person who may approve switching the statutory minimum wage requirement OFF for a company, although their role does not carry the right (slice 1 of the named approver, docs/plans/minimum-wage-named-approver.md). Named by the OWNER of the company's register (the bureau for a bureau client, the platform administrator for a stand-alone company), never by the company itself. Always ends within a year; revoked, never deleted.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | The company the person may approve for (the person is a user of this company). |
| organization | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| reason | String | yes |  |
| grantedByUserId | String | yes |  |
| grantedBy | String | yes |  |
| grantedByOrganizationId | String | yes | The company of the person who named them: the bureau, or the platform's own company. |
| grantedAt | DateTime |  |  |
| endsOn | DateTime | yes | The last day it counts. Required, and at most a year after it was granted. |
| revokedAt | DateTime |  |  |
| revokedByUserId | String |  |  |
| revokedBy | String |  |  |
| revokeReason | String |  |  |

### MinimumWageStateAmount

A different monthly amount for one state, decided by the state of the SITE a person works at. Part of what is verified.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| ruleId | String | yes |  |
| rule | → MinimumWageRule |  |  |
| state | String | yes |  |
| monthlyAmount | Decimal | yes |  |

### PayrollRule

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| version | String | yes |  |
| prorationBasis | ProrationBasis |  |  |
| defaultOperativeSharePct | Decimal |  |  |
| standardHoursPerDay | Decimal |  |  |
| overtimeMultiplier | Decimal |  |  |
| maxOvertimeHoursPerMonth | Decimal |  |  |
| maxDeductionPctOfGross | Decimal |  |  |
| backOfficeChargePct | Decimal |  | Overhead allocation used in Contract Profitability — % of contract revenue charged as back-office cost. |
| requirePayeState | Boolean |  | A worker with PAYE and no state of residence is a warning (false, the default) or a CRITICAL finding that blocks approval until fixed or overridden with a reason (true). |
| nhfEmployeeRatePct | Decimal |  | The rate of the VOLUNTARY NHF (National Housing Fund) contribution, as a % of BASIC pay: 2.5 by the founder's rule (the tax adviser confirms it). It is taken only from employees who have chosen to contribute (Employee.nhfContributes), as its own deduction line, and is allowed against PAYE at the amount taken. 0 = none. |
| minTakeHomePctOfGross | Decimal |  | The take-home floor, % of gross: loan and salary-advance recoveries may not take net pay below this share of gross; the part not taken is carried forward by the loan book. 0 (the default) = no floor, as pay has always been worked. A client-specific policy, not a statutory one. |
| hourlyMinMonthlyPay | Decimal |  | The minimum monthly pay, in naira, for a person paid only by the hour (the founder's H13): a WARNING (never a block, never a change to pay) when what they earned from hours in the month is below it. A figure the company or its adviser enters; none is built in. 0 (the default) = no check. |
| hourlyLeavePct | Decimal |  | The leave pay for a person paid by the hour (the founder's H14, 2026-11-20): a percentage added to every hour worked, as their annual leave pay, from the day they complete the company's service period for annual leave (the leave policy, 12 months by default). The founder's figure of 2026-11-21 is 2.5, the default for a NEW rule version (a contract rate may set its own); every existing version keeps the value it has. 0 = no leave pay. |
| hourlyLeaveBasis | HourlyLeaveBasis |  | What the leave percentage is taken of (the founder's decision, 2026-11-21: the Basic salary). BASIC = the Basic part of the eligible pay, as the site's salary structure splits it: the default for a NEW rule version. ALL_PAY = the whole eligible pay (the first build): every rule version made before the decision keeps it, so no past or open payroll changes. |
| hourlyAverageMonths | Int |  | How many months of approved hours before a spell of sickness are averaged to pay a sick day or a public holiday not worked, for a person paid by the hour (the founder's H14; 3 as recommended). A company setting. |
| hourlyAverageBasis | HourlyAverageBasis |  | How a paid sick day or a paid public holiday not worked is valued for a person paid by the hour (the founder's decision, 2026-11-21): GROSS_EARNINGS = the average daily GROSS earnings of the months before (the default for a NEW rule version); HOURS_AT_WEEKDAY_RATE = the average daily hours times the weekday rate (the first build): every rule version made before the decision keeps it, so no past or open payroll changes. |
| hourlyAverageWeekday | Boolean |  | Which kinds of day count towards the gross-earnings average (all three by default): a kind that is left out is left out of the earnings and of the days. Leave pay, sick pay and holiday pay are never in it. |
| hourlyAverageWeekend | Boolean |  |  |
| hourlyAverageHoliday | Boolean |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdAt | DateTime |  |  |

### EmployerCostRule

Employer add-on costs beyond employer pension, specific to guarding / outsourcing contracts. ITF and NSITF-ECA are % of gross salary; the rest are % of (management fee less pension employer, ITF, NSITF and NHF/medical if configured). Uniform & Kits applies to GUARDING only; Outsourcing Leave Allowance (% of Basic) applies to OUTSOURCING only. Back-office (no-contract) pay is unaffected.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| version | String | yes |  |
| itfPct | Decimal |  |  |
| nsitfPct | Decimal |  |  |
| nhfMedicalPct | Decimal |  |  |
| insurancePct | Decimal |  |  |
| uniformKitsPct | Decimal |  |  |
| recruitmentTrainingPct | Decimal |  |  |
| leaveRelieverPct | Decimal |  |  |
| outsourcingLeaveAllowancePct | Decimal |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| createdAt | DateTime |  |  |

### PaymentBatch

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| batchNumber | String | yes |  |
| bankName | String | yes |  |
| totalAmount | Decimal | yes |  |
| count | Int | yes |  |
| status | PaymentStatus |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| paidBy | String |  | Who released the payment: user id, the name as it was, and when. Empty for batches paid before payroll controls A1. |
| paidByUserId | String |  |  |
| paidAt | DateTime |  |  |
| transactions | → PaymentTransaction[] |  |  |

### PaymentTransaction

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| batchId | String | yes |  |
| batch | → PaymentBatch |  |  |
| recordId | String | yes |  |
| record | → PayrollRecord |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| amount | Decimal | yes |  |
| bankName | String |  |  |
| accountNumber | String |  |  |
| accountName | String |  |  |
| payingBankId | String |  | The paying bank this payment is made from, fixed when the batches are made. Empty = the default paying bank. |
| payingBank | → PayingBank |  |  |
| status | PaymentStatus |  |  |
| bankReference | String |  |  |
| reconciled | Boolean |  |  |
| reconciledAt | DateTime |  |  |
| retryOfId | String |  | A payment tried again after this one failed (P5). Set on the NEW payment; the failed one stays as it was. |
| retryOf | → PaymentTransaction |  |  |
| retries | → PaymentTransaction[] |  |  |
| outcomeEvents | → PaymentOutcomeEvent[] |  |  |
| outsideBankRequests | → PaymentOutsideBankRequest[] |  |  |

### StatutoryRemittance

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| type | RemittanceType | yes |  |
| payee | String | yes |  |
| employeeAmount | Decimal | yes |  |
| employerAmount | Decimal | yes |  |
| totalAmount | Decimal | yes |  |
| headcount | Int | yes |  |
| status | PaymentStatus |  |  |
| reference | String |  |  |
| createdAt | DateTime |  |  |

### ClientInvoice

One invoice per client per payroll run, generated from that run's client billing (payrollByClientAndBeat) — the accounts-receivable side of payroll, never edited once issued.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| runId | String |  | The payroll run and period a PAYROLL_RUN invoice was generated from: always present for that source (a database rule enforces it), absent for an invoice made another way (E3). The unique rule below treats missing run ids as different, so invoices without a run never collide on it. |
| run | → PayrollRun |  |  |
| periodId | String |  |  |
| period | → PayrollPeriod |  |  |
| source | InvoiceSource |  | Where the invoice came from. Existing and payroll invoices are PAYROLL_RUN. ATTENDANCE and MANUAL are for invoices made without a payroll run; nothing creates one yet (E3a is the schema only). |
| billingMonth | DateTime |  | The first day of the month billed, for an invoice made from attendance (required for that source) or a manual one that names a month. |
| invoiceNumber | String | yes |  |
| invoiceDate | DateTime | yes |  |
| dueDate | DateTime | yes |  |
| subtotal | Decimal | yes |  |
| directChargePct | Decimal |  | Each line's charge-out amount is split direct/indirect (defaults 90%/10%) — see ClientInvoiceLine. VAT is charged on the indirect-charge total only, not on the full subtotal. |
| indirectChargePct | Decimal |  |  |
| totalDirectCharge | Decimal |  |  |
| totalIndirectCharge | Decimal |  |  |
| vatPct | Decimal |  |  |
| vatAmount | Decimal |  |  |
| whtPct | Decimal |  | Informational only — the client is expected to withhold this on payment and remit it to the tax authority on the vendor's behalf. Does not change totalAmount; the actual amount the client withholds is recorded as a ClientInvoiceDeduction (type WITHHOLDING_TAX) against the WHT credit note when they pay, so it stays justified and evidenced like any other deduction. |
| whtAmount | Decimal |  |  |
| totalAmount | Decimal | yes |  |
| amountPaid | Decimal |  |  |
| totalDeductions | Decimal |  | Sum of ClientInvoiceDeduction — WHT actually withheld, or any other justified/evidenced deduction (e.g. leave allowance credit) a client applies instead of paying in full. |
| status | InvoiceStatus |  |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| lines | → ClientInvoiceLine[] |  |  |
| receipts | → ClientReceipt[] |  |  |
| deductions | → ClientInvoiceDeduction[] |  |  |
| receiptAllocations | → ReceiptAllocation[] |  |  |
| totalCredits | Decimal |  | Credit notes approved against this invoice reduce what is owed on it; debit notes increase it. The invoice itself is never changed. |
| totalDebits | Decimal |  |  |
| adjustmentNotes | → ClientNote[] |  |  |
| generatedByUserId | String |  | Who generated the draft (never the person who approves it), who submitted it, who approved and posted it, and when it was sent. |
| submittedBy | String |  |  |
| submittedByUserId | String |  |  |
| submittedAt | DateTime |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| approvedAt | DateTime |  |  |
| rejectionNote | String |  | Why an approver sent a draft back. |
| sentAt | DateTime |  |  |
| sentBy | String |  |  |
| sentVia | String |  |  |
| taxBasis | Json |  | The billing rule, tax codes and rates each contract on this invoice was calculated with, and where each came from. |
| taxTransactions | → TaxTransaction[] |  |  |

### ClientInvoiceLine

One line per category (Guard, Supervisor, …) billed on the invoice — quantity × rate = amount. Prefixed with the contract name when a client has more than one contract on the same invoice.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| invoiceId | String | yes |  |
| invoice | → ClientInvoice |  |  |
| contractId | String |  |  |
| contract | → Contract |  |  |
| billingRuleId | String |  | The billing rule this line's split and taxes were calculated under (null: the built-in default). |
| billingRule | → BillingRule |  |  |
| categoryName | String |  |  |
| description | String | yes |  |
| headcount | Int | yes |  |
| rate | Decimal |  |  |
| days | Decimal |  | Legacy: paid-day count for a beat-based line generated before category-based invoicing. Unused (and not populated) for lines generated after; kept nullable for older invoices. |
| beatId | String |  |  |
| beat | → Beat |  |  |
| amount | Decimal | yes |  |
| directCharge | Decimal |  | amount split direct/indirect at the invoice's directChargePct/indirectChargePct — direct + indirect always sums to amount. VAT is charged on the sum of indirectCharge across all lines. |
| indirectCharge | Decimal |  |  |
| sortOrder | Int |  |  |

### ClientInvoiceDeduction

A justified, evidenced deduction a client applies instead of paying an invoice in full — withholding tax, a leave-allowance credit, or any other agreed deduction. Never deleted.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| invoiceId | String | yes |  |
| invoice | → ClientInvoice |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| type | InvoiceDeductionType | yes |  |
| amount | Decimal | yes |  |
| reason | String | yes |  |
| supportingDocument | String | yes |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |

### ClientReceipt

A payment received from a client against an invoice. Never deleted — cancel/reverse with a documented reason instead if one is recorded in error.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| invoiceId | String |  | The one invoice a single-invoice receipt settles. Null for a client receipt that is allocated across invoices (or held as an advance): its settlements are the allocations. |
| invoice | → ClientInvoice |  |  |
| receiptNumber | String |  | RCT-nnnnnn for a client receipt; null for the older single-invoice receipts. |
| whtWithheld | Decimal |  | Tax the client withheld on paying (a credit with the tax authority): not cash, but settles invoices. Must all be allocated. |
| whtReference | String |  |  |
| notes | String |  |  |
| allocations | → ReceiptAllocation[] |  |  |
| refunds | → ClientRefund[] |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| amount | Decimal | yes |  |
| receivedDate | DateTime | yes |  |
| method | String |  |  |
| reference | String |  |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |
| matchedByLines | → BankStatementLine[] |  |  |

### Vendor

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| category | VendorCategory |  |  |
| contactPerson | String |  |  |
| phone | String |  |  |
| email | String |  |  |
| address | String |  |  |
| taxId | String |  |  |
| bankName | String |  |  |
| accountNumber | String |  |  |
| accountName | String |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| invoices | → PurchaseInvoice[] |  |  |
| payments | → VendorPayment[] |  |  |
| deductions | → PurchaseInvoiceDeduction[] |  |  |
| orders | → PurchaseOrder[] |  |  |
| receipts | → GoodsReceipt[] |  |  |

### PurchaseOrder

A purchase order raised before a vendor bill exists — request, approve, then convert to a PurchaseInvoice once the bill actually arrives. Lines are fixed once submitted for approval; corrections mean cancelling and raising a new order.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| orderNumber | String | yes |  |
| vendorId | String | yes |  |
| vendor | → Vendor |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| description | String | yes |  |
| subtotal | Decimal | yes |  |
| vatPct | Decimal |  |  |
| vatAmount | Decimal |  |  |
| totalAmount | Decimal | yes |  |
| status | PurchaseOrderStatus |  |  |
| requestedBy | String | yes |  |
| requestedByUserId | String |  |  |
| requestedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionReason | String |  |  |
| notes | String |  |  |
| updatedAt | DateTime |  |  |
| lines | → PurchaseOrderLine[] |  |  |
| convertedInvoice | → PurchaseInvoice |  |  |
| receipts | → GoodsReceipt[] |  |  |

### PurchaseOrderLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| orderId | String | yes |  |
| order | → PurchaseOrder |  |  |
| description | String | yes |  |
| quantity | Decimal |  |  |
| rate | Decimal | yes |  |
| amount | Decimal | yes |  |
| sortOrder | Int |  |  |
| receiptLines | → GoodsReceiptLine[] |  |  |
| billLines | → PurchaseInvoiceLine[] |  |  |

### GoodsReceipt

Goods or services received against an approved purchase order. A receipt is a record of fact: it is never edited, only cancelled (with a reason) if it was recorded in error. The bill is matched against what was ordered and what was actually received.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| receiptNumber | String | yes |  |
| orderId | String | yes |  |
| order | → PurchaseOrder |  |  |
| vendorId | String | yes |  |
| vendor | → Vendor |  |  |
| receivedDate | DateTime | yes |  |
| deliveryNote | String |  |  |
| notes | String |  |  |
| status | GoodsReceiptStatus |  |  |
| receivedBy | String | yes |  |
| receivedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| cancelledAt | DateTime |  |  |
| cancelledBy | String |  |  |
| cancelReason | String |  |  |
| lines | → GoodsReceiptLine[] |  |  |

### GoodsReceiptLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| receiptId | String | yes |  |
| receipt | → GoodsReceipt |  |  |
| orderLineId | String | yes |  |
| orderLine | → PurchaseOrderLine |  |  |
| quantity | Decimal | yes |  |

### PurchaseInvoice

A vendor bill. Never edited once recorded — corrections go through a deduction or a new invoice.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| vendorId | String | yes |  |
| vendor | → Vendor |  |  |
| invoiceNumber | String | yes |  |
| vendorRef | String |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| purchaseOrderId | String |  | (unique) |
| purchaseOrder | → PurchaseOrder |  |  |
| invoiceDate | DateTime | yes |  |
| dueDate | DateTime | yes |  |
| description | String | yes |  |
| subtotal | Decimal | yes |  |
| vatPct | Decimal |  |  |
| vatAmount | Decimal |  |  |
| totalAmount | Decimal | yes |  |
| amountPaid | Decimal |  |  |
| totalDeductions | Decimal |  | Sum of PurchaseInvoiceDeduction — WHT we withheld from the vendor, or any other justified, evidenced deduction (short-payment, damaged-goods credit, etc.). |
| status | PurchaseInvoiceStatus |  |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| matchStatus | BillMatchStatus |  | Three-way match result. EXCEPTION blocks payment until a second person approves (then APPROVED) or the exceptions clear. |
| matchExceptions | Json |  |  |
| matchApprovedBy | String |  |  |
| matchApprovedByUserId | String |  |  |
| matchApprovedAt | DateTime |  |  |
| matchApprovalReason | String |  |  |
| lines | → PurchaseInvoiceLine[] |  |  |
| payments | → VendorPayment[] |  |  |
| deductions | → PurchaseInvoiceDeduction[] |  |  |

### PurchaseInvoiceLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| invoiceId | String | yes |  |
| invoice | → PurchaseInvoice |  |  |
| description | String | yes |  |
| quantity | Decimal |  |  |
| rate | Decimal | yes |  |
| amount | Decimal | yes |  |
| sortOrder | Int |  |  |
| orderLineId | String |  | The purchase order line this bill line is for, when the bill is against an order. |
| orderLine | → PurchaseOrderLine |  |  |

### PurchaseInvoiceDeduction

A justified, evidenced deduction WE apply instead of paying a vendor bill in full — withholding tax we're required to remit on the vendor's behalf, or any other agreed short-payment. Never deleted.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| invoiceId | String | yes |  |
| invoice | → PurchaseInvoice |  |  |
| vendorId | String | yes |  |
| vendor | → Vendor |  |  |
| type | PurchaseInvoiceDeductionType | yes |  |
| amount | Decimal | yes |  |
| reason | String | yes |  |
| supportingDocument | String | yes |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |

### VendorPayment

A payment made to a vendor against a bill. Never deleted — cancel/reverse with a documented reason instead if one is recorded in error.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| invoiceId | String | yes |  |
| invoice | → PurchaseInvoice |  |  |
| vendorId | String | yes |  |
| vendor | → Vendor |  |  |
| amount | Decimal | yes |  |
| paidDate | DateTime | yes |  |
| method | String |  |  |
| reference | String |  |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |
| matchedByLines | → BankStatementLine[] |  |  |

### FixedAsset

Company-owned capital assets — vehicles, radios, CCTV, firearms, office/IT equipment. Straight-line depreciation is computed on the fly (see fixed-assets.ts), never stored, so there's nothing to re-run when a rate or date changes. Auto-numbered `FA-######`, never deleted — dispose it instead.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| assetNumber | String | yes |  |
| name | String | yes |  |
| category | FixedAssetCategory | yes |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| serialNumber | String |  |  |
| locationDescription | String |  |  |
| assignedToEmployeeId | String |  |  |
| assignedToEmployee | → Employee |  |  |
| acquisitionDate | DateTime | yes |  |
| cost | Decimal | yes |  |
| usefulLifeMonths | Int | yes |  |
| salvageValue | Decimal |  |  |
| status | FixedAssetStatus |  |  |
| disposalDate | DateTime |  |  |
| disposalProceeds | Decimal |  |  |
| disposalReason | String |  |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| journalLines | → JournalLine[] |  |  |

### BankAccount

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| bankName | String | yes |  |
| accountNumber | String | yes |  |
| glAccountId | String |  |  |
| glAccount | → GlAccount |  |  |
| openingBalance | Decimal |  |  |
| openingDate | DateTime | yes |  |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| statementLines | → BankStatementLine[] |  |  |

### BankStatementLine

One imported bank statement line. Positive amount = money in, negative = money out. Matched against an existing ClientReceipt/VendorPayment, or marked MANUAL (bank charges, interest, inter-account transfers) with a required note — never silently ignored.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| bankAccountId | String | yes |  |
| bankAccount | → BankAccount |  |  |
| date | DateTime | yes |  |
| description | String | yes |  |
| amount | Decimal | yes |  |
| reference | String |  |  |
| matchType | BankLineMatchType |  |  |
| matchedClientReceiptId | String |  |  |
| matchedClientReceipt | → ClientReceipt |  |  |
| matchedVendorPaymentId | String |  |  |
| matchedVendorPayment | → VendorPayment |  |  |
| matchNote | String |  |  |
| matchedBy | String |  |  |
| matchedAt | DateTime |  |  |
| createdAt | DateTime |  |  |

### AuditLog

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String |  |  |
| userName | String | yes |  |
| action | String | yes |  |
| entity | String | yes |  |
| entityId | String |  |  |
| oldValue | Json |  |  |
| newValue | Json |  |  |
| reason | String |  |  |
| metadata | Json |  |  |
| createdAt | DateTime |  |  |
| seal | → AuditSeal |  | The tamper-evidence seal (see AuditSeal); absent for a few minutes after the row is written. |

### ErrorLog

A counted record of a server action that failed for a signed-in person (docs/plans/error-log.md): one row per person, per wording fingerprint, per UTC day. It holds NO free text: never the message (it can carry names, numbers and amounts), only the kind, the problem code and its fixed title, where it came from, and a one-way fingerprint. Written only by act(); read with audit.view; nothing deletes it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes | The person who hit it. No foreign key, like the audit log, so a user record never blocks or is blocked by this table. |
| day | DateTime | yes | The UTC day the failures happened on. |
| kind | String | yes | BUSINESS, INPUT, DUPLICATE, PERMISSION or UNEXPECTED. |
| code | String | yes | The structured problem's code, or UNCLASSIFIED. |
| title | String | yes |  |
| source | String |  | The action file it came from, for example payroll.ts. |
| permission | String |  | The permission the action needed. |
| fingerprint | String | yes | A short one-way hash of the wording with digits and quoted text removed (src/lib/error-log.ts). |
| detail | String |  | For an unexpected fault only: the error class name and, for a database error, its code. |
| count | Int |  |  |
| firstSeenAt | DateTime |  |  |
| lastSeenAt | DateTime |  |  |

### AuditSeal

One seal per audit row (rule 5: tamper-evident): SHA-256 of the row's canonical content, chained to the previous seal of the same organization by an HMAC under AUDIT_SEAL_KEY. Append-only at the database. docs/plans/tamper-evident-audit-log.md.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| seq | Int | yes | 1, 2, 3 ... per organization; unique, so two sealers at once cannot both succeed. |
| auditLogId | String | yes | (unique) |
| auditLog | → AuditLog |  |  |
| contentHash | String | yes |  |
| prevHash | String | yes |  |
| chainHash | String | yes |  |
| sealedAt | DateTime |  |  |
| sealedLate | Boolean |  | Sealed long after the row was written (the log's history from before sealing began). |

### LeavePolicy

One policy per organization. Defaults: 10 working days a year, due after 12 months' service.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| annualDays | Int |  |  |
| eligibilityMonths | Int |  |  |
| workingDaysPerWeek | Int |  |  |
| unpaidLeaveEnabled | Boolean |  | Whether an employee may ask for UNPAID leave (off until the company switches it on). Unpaid leave days are not paid days and do not use up annual leave. |
| sickDaysPerYear | Int |  | Paid sick days a year for staff paid by the hour (the founder's H14), in the same leave year as annual leave. 12 is the default for a NEW policy (a company with none yet; the founder's instruction of 2026-12-08, it was 5); every existing policy keeps the value it has. 0 = paid sick leave is not set up and no sick spell can be recorded. |
| updatedAt | DateTime |  |  |

### LeaveRequest

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| cycleStart | DateTime | yes |  |
| cycleEnd | DateTime | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| workingDays | Int | yes |  |
| unpaid | Boolean |  | Unpaid leave: its working days are not paid days (the pay run leaves them out) and it does not use up the annual-leave entitlement. |
| reason | String |  |  |
| status | LeaveStatus |  |  |
| requestedBy | String | yes |  |
| decidedBy | String |  |  |
| decidedById | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| requestedByUserId | String |  |  |
| approvedSingleHolder | Boolean |  |  |
| approvedSingleReason | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### SickSpell

A spell of sickness of a person paid by the hour (the founder's H14, docs/plans/hourly-payroll-h14-build-plan.md): paid sick leave, a set number of days a year (the leave policy), with a medical certificate, approved by HR and never by the person who recorded it. It holds ONLY dates, working days and the certificate's id: never a diagnosis or any other health detail (the certificate itself is a medical document, which the document store already restricts to people with sensitive access), and the audit log holds ids and numbers only. The pay for the days is a later piece.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| cycleStart | DateTime | yes | The leave year the days are charged to: the one that contains the first day (the same leave years as annual leave). |
| cycleEnd | DateTime | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| workingDays | Int | yes | The working days of the company's leave week from the first day to the last. |
| certificateDocumentId | String | yes | The medical certificate, a document of the employee's in the medical category. |
| certificate | → EmployeeDocument |  |  |
| status | LeaveStatus |  |  |
| recordedBy | String | yes |  |
| recordedByUserId | String | yes |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  | The reason for a rejection (words kept here, never in the audit log). |
| cancelledBy | String |  | A cancellation (while waiting, or after approval by HR): who, when, and for an approved spell the reason (words kept here, never in the audit log). |
| cancelledByUserId | String |  |  |
| cancelledAt | DateTime |  |  |
| cancellationNote | String |  |  |
| overpaymentRunId | String |  | The payroll run that raised the finding "paid sick days on a cancelled spell" (once): later runs do not repeat it. |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### HolidayAdjustment

A public-holiday shift approved AFTER a payroll of a final period already paid that day as NOT WORKED (the founder's confirmed decision of 2026-11-21; docs/plans/hourly-holiday-adjustment-plan.md, piece A). One for each person and holiday, never twice. It links the shift, who approved it, the original payroll run and stored line, what was paid and how it was classified, with the corrected entitlement (the hours worked that day at the holiday rate) and the net difference. A payroll reviewer who did not approve the shift approves or rejects it. It changes NO pay: the original payroll is never touched; applying the net in the next open payroll is a later piece. The audit log holds ids and numbers only.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| holidayDate | DateTime | yes |  |
| timeEntryId | String | yes | The approved shift that started the adjustment (a second shift the same day is added to the figures, not to the links). |
| shiftApprovedBy | String | yes |  |
| shiftApprovedByUserId | String | yes |  |
| shiftApprovedAt | DateTime | yes |  |
| originalRunId | String | yes | The original payroll run and the stored sick/holiday line that paid the day as not worked, kept as ids (those rows are history and are never changed). |
| originalLineId | String | yes |  |
| originalClassification | String | yes |  |
| originalPaid | Decimal | yes |  |
| workedMinutes | Int | yes |  |
| correctedEntitlement | Decimal |  | The hours worked that day at the approved holiday rate; null while there is no approved rate to work it out with. |
| netDifference | Decimal |  | The corrected entitlement less what was paid: positive (owed), zero or negative (overpaid); null while the entitlement is. |
| breakdown | Json |  |  |
| status | HolidayAdjustmentStatus |  |  |
| reviewedBy | String |  |  |
| reviewedByUserId | String |  |  |
| reviewedAt | DateTime |  |  |
| reviewNote | String |  | The reason for a rejection (words kept here, never in the audit log). |
| appliedRunId | String |  | When it was applied: the regular payroll run that paid its net difference, and when. |
| appliedAt | DateTime |  |  |
| noticeGivenOn | DateTime |  | The date the person was told about the recovery of an overpayment (shown on the payslip when filled; recovery is not blocked by it). |
| waivedBy | String |  | A waiver of the balance still owed (piece C3): who approved it, when, the amount waived, and the reason (words kept here, never in the audit log). |
| waivedByUserId | String |  |  |
| waivedAt | DateTime |  |  |
| waivedAmount | Decimal |  |  |
| waiveNote | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| recoveries | → HolidayAdjustmentRecovery[] |  |  |

### HolidayAdjustmentRecovery

One cut taken from a regular payroll towards a NEGATIVE holiday adjustment (an overpayment), at most one for each adjustment and payroll run, so calculating a payroll again replaces its cut and never adds to it. The balance still owed is the amount owed less the cuts of the other payrolls; `balanceAfter` is the balance after this cut, kept so every kobo can be traced to a payroll and a payslip. Nothing writes these yet (piece C2).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| adjustmentId | String | yes |  |
| adjustment | → HolidayAdjustment |  |  |
| employeeId | String | yes |  |
| runId | String | yes |  |
| recordId | String |  |  |
| amount | Decimal | yes |  |
| balanceAfter | Decimal | yes |  |
| createdAt | DateTime |  |  |

### GlAccount

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| type | GlAccountType | yes |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| categoryId | String |  | Where the account sits in the hierarchy: class → group → category → account. Null until classified. |
| category | → AccountCategory |  |  |
| parentId | String |  | A sub-account hangs under a parent account; the parent then becomes a non-posting header. |
| parent | → GlAccount |  |  |
| children | → GlAccount[] |  |  |
| postable | Boolean |  | Header accounts group others and can't be posted to. |
| description | String |  |  |
| effectiveFrom | DateTime |  | The account can only be posted to on or after / on or before these dates. |
| effectiveTo | DateTime |  |  |
| statementLine | String |  | Which financial-statement line this account reports under, overriding its category's line. |
| taxMapping | String |  | Which tax return or tax ledger this account feeds (VAT_OUTPUT, WHT_RECEIVABLE, PAYE …). |
| debitMappings | → PayrollGlMapping[] |  |  |
| creditMappings | → PayrollGlMapping[] |  |  |
| lines | → JournalLine[] |  |  |
| bankAccounts | → BankAccount[] |  |  |
| requiredDimensions | String[] |  | Dimensions every posting to this account must carry (CLIENT, CONTRACT, COST_CENTER …). Empty = none required. |
| documentLines | → JournalDocumentLine[] |  |  |
| recurringLines | → RecurringJournalLine[] |  |  |

### PayrollGlMapping

Which GL accounts a payroll head (salary component, deduction, employer cost) posts to.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| headCode | String | yes |  |
| headName | String | yes |  |
| headType | GlHeadType | yes |  |
| debitAccountId | String |  |  |
| debitAccount | → GlAccount |  |  |
| creditAccountId | String |  |  |
| creditAccount | → GlAccount |  |  |

### JournalEntry

One balanced journal per payroll run, posted automatically when the run is locked. One balanced journal entry. `runId` is set only for payroll-sourced entries (PAYROLL_LOCK / PAYROLL_CLOSE / MANUAL_POST) — everything else (AR/AP/depreciation postings) leaves it null. Postgres treats each NULL as distinct, so the unique constraint still guarantees at most one journal per payroll run without blocking any number of non-payroll entries.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| entryNumber | String | yes |  |
| runId | String |  | (unique) |
| run | → PayrollRun |  |  |
| periodId | String |  | The accounting period the posting date falls in. Set when posted; older journals are stamped once by a backfill. |
| period | → AccountingPeriod |  |  |
| sourceType | String |  | The document that produced this journal (CLIENT_INVOICE, CLIENT_RECEIPT, PAYROLL_RUN …) and its id, so a ledger line can be traced back and a document with no journal can be named. |
| sourceId | String |  |  |
| periodName | String |  |  |
| postingDate | DateTime | yes |  |
| description | String | yes |  |
| source | String | yes |  |
| totalDebit | Decimal | yes |  |
| totalCredit | Decimal | yes |  |
| postedBy | String | yes |  |
| postedAt | DateTime |  |  |
| remarks | String |  |  |
| lines | → JournalLine[] |  |  |
| reversalOfId | String |  | Set when this journal reverses another: the original, which stays untouched. At most one reversal per journal. (unique) |
| reversalOf | → JournalEntry |  |  |
| reversedBy | → JournalEntry |  |  |
| document | → JournalDocument |  |  |
| reversalRequests | → JournalReversal[] |  |  |
| closedYear | → FiscalYear |  |  |

### JournalLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| journalId | String | yes |  |
| journal | → JournalEntry |  |  |
| accountId | String | yes |  |
| account | → GlAccount |  |  |
| accountCode | String | yes |  |
| accountName | String | yes |  |
| headCode | String | yes |  |
| description | String | yes |  |
| debit | Decimal |  |  |
| credit | Decimal |  |  |
| sortOrder | Int |  |  |
| clientId | String |  | Accounting dimensions: who and what the posting is for. Set when the line is posted and never changed. |
| client | → Client |  |  |
| contractId | String |  |  |
| contract | → Contract |  |  |
| beatId | String |  |  |
| beat | → Beat |  |  |
| costCenterId | String |  |  |
| costCenter | → CostCenter |  |  |
| departmentId | String |  |  |
| department | → Department |  |  |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| fixedAssetId | String |  |  |
| fixedAsset | → FixedAsset |  |  |
| regionId | String |  |  |
| region | → Region |  |  |
| branchId | String |  |  |
| branch | → Branch |  |  |
| profitCentreId | String |  |  |
| profitCentre | → ProfitCentre |  |  |
| projectId | String |  |  |
| project | → Project |  |  |

### InventoryItem

A stocked item — one row per size, so "Shirt — L" and "Shirt — XL" count separately. quantityOnHand and averageCost are kept in step with the movement ledger, which is the record of truth: every change to either is a StockMovement.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| sku | String | yes |  |
| name | String | yes |  |
| category | InventoryCategory |  |  |
| size | String |  |  |
| unit | String |  |  |
| reorderLevel | Int |  |  |
| quantityOnHand | Int |  |  |
| averageCost | Decimal |  | Weighted-average cost per unit, recalculated on every receipt. |
| active | Boolean |  |  |
| notes | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| movements | → StockMovement[] |  |  |
| packLines | → KitPackLine[] |  |  |

### StockMovement

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| itemId | String | yes |  |
| item | → InventoryItem |  |  |
| type | StockMovementType | yes |  |
| quantity | Int | yes | Units in the transaction — always positive. |
| stockDelta | Int | yes | Effect on quantityOnHand (signed). Damaged / lost returns leave stock unchanged. |
| unitCost | Decimal | yes |  |
| condition | ReturnCondition |  |  |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| reference | String |  | Delivery note, invoice, stocktake or requisition reference. |
| reason | String |  |  |
| balanceAfter | Int | yes |  |
| movementDate | DateTime | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### KitPack

A standard issue — e.g. "Guard starter kit" — so onboarding is one click instead of ten.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| description | String |  |  |
| categoryId | String |  | Suggested for one employee category (informational — any pack can be issued to anyone). |
| category | → EmployeeCategory |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| lines | → KitPackLine[] |  |  |

### KitPackLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| packId | String | yes |  |
| pack | → KitPack |  |  |
| itemId | String | yes |  |
| item | → InventoryItem |  |  |
| quantity | Int | yes |  |

### StaffLoan

Money lent to an employee, interest-free, repaid from payroll. The balance is never stored: it is worked out from the instalments (a payroll deduction counts as paid once its payroll is locked).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| loanNumber | String | yes |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| type | LoanType |  |  |
| principal | Decimal | yes |  |
| installmentCount | Int |  |  |
| installmentAmount | Decimal | yes |  |
| firstDeductionYear | Int | yes | The first payroll month a repayment is taken in. |
| firstDeductionMonth | Int | yes |  |
| reason | String | yes |  |
| status | LoanStatus |  |  |
| requestedBy | String | yes |  |
| requestedById | String | yes |  |
| approvedBy | String |  |  |
| approvedAt | DateTime |  |  |
| decisionNote | String |  |  |
| disbursedOn | DateTime |  |  |
| writtenOffAmount | Decimal |  |  |
| writtenOffReason | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| installments | → LoanInstallment[] |  |  |

### LoanInstallment

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| loanId | String | yes |  |
| loan | → StaffLoan |  |  |
| kind | LoanInstallmentKind | yes |  |
| amount | Decimal | yes |  |
| deductionId | String |  | The payroll Deduction this instalment became (PAYROLL / SETTLEMENT kinds). (unique) |
| periodId | String |  |  |
| paidOn | DateTime |  |  |
| reference | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### LetterTemplate

The wording of one kind of letter, per organization. The body is plain text with {{field}} merge placeholders; saving rejects any placeholder the letter type doesn't offer.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| type | LetterType | yes |  |
| subject | String | yes |  |
| body | String | yes |  |
| signatoryName | String |  |  |
| signatoryTitle | String |  |  |
| updatedBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### GeneratedLetter

A letter as it was issued — the merged text is stored, so changing the template later never rewrites a letter already given to someone.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| referenceNumber | String | yes |  |
| type | LetterType | yes |  |
| recipientName | String | yes | Who it is about (the employee, or the candidate for an offer). |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| candidateId | String |  |  |
| sourceId | String |  | The record it was generated from (offer, exit, disciplinary record…), for traceability. |
| subject | String | yes |  |
| body | String | yes |  |
| signatoryName | String |  |  |
| signatoryTitle | String |  |  |
| generatedBy | String | yes |  |
| createdAt | DateTime |  |  |

### EmployeeContact

A person connected to an employee: next of kin, emergency contact, dependant or referee. Employees can maintain their own (self-service); HR can maintain anyone's.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| kind | ContactKind | yes |  |
| fullName | String | yes |  |
| relationship | String | yes |  |
| phone | String |  |  |
| altPhone | String |  |  |
| email | String |  |  |
| address | String |  |  |
| dateOfBirth | DateTime |  |  |
| occupation | String |  |  |
| isPrimary | Boolean |  | The main next of kin / emergency contact (one per employee per kind). |
| isBeneficiary | Boolean |  | Receives death-in-service / group-life / final-pay benefits. |
| benefitSharePct | Int |  | Percentage of the benefit; an employee's shares total 100 when complete. |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### EmployeeGuarantor

A guarantor vouching for an employee (common for security and cash-handling staff). Recorded as PENDING, then verified (identity checked, signed form on file) or rejected; released when no longer needed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| fullName | String | yes |  |
| relationship | String | yes |  |
| phone | String | yes |  |
| altPhone | String |  |  |
| email | String |  |  |
| address | String | yes |  |
| occupation | String |  |  |
| employer | String |  |  |
| employerAddress | String |  |  |
| idType | String |  |  |
| idNumber | String |  |  |
| yearsKnown | Int |  |  |
| guaranteeAmount | Decimal |  | The most the guarantor accepts liability for, if the agreement caps it. |
| formReference | String |  | Reference to the signed guarantee form (filename / file number) — matching EmployeeDocument. |
| status | GuarantorStatus |  |  |
| recordedBy | String | yes |  |
| recordedByUserId | String | yes |  |
| verifiedBy | String |  |  |
| verifiedByUserId | String |  |  |
| verifiedAt | DateTime |  |  |
| verificationNote | String |  |  |
| releasedAt | DateTime |  |  |
| releaseReason | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### TrainingRequirement

A course or certification employees must hold — for everyone, or for one category. Matched by name (case-insensitively) against the certificates recorded on each employee (EmployeeTraining).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| courseName | String | yes |  |
| description | String |  |  |
| categoryId | String |  | Null = every employee; otherwise only this category. |
| category | → EmployeeCategory |  |  |
| graceDays | Int |  | A new joiner has this many days from their employment date before a missing certificate counts. |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |

### AppraisalCriterion

One thing employees are rated on, with its weight. Edited in Settings; a cycle snapshots the active criteria when it is launched, so later edits never change an appraisal already under way.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| description | String |  |  |
| weight | Int |  |  |
| active | Boolean |  |  |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |
| ratings | → AppraisalRating[] |  |  |

### AppraisalCycle

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| kind | AppraisalKind |  |  |
| periodStart | DateTime | yes |  |
| periodEnd | DateTime | yes |  |
| dueDate | DateTime | yes | Reviews should be submitted by this date. |
| status | AppraisalCycleStatus |  |  |
| createdBy | String | yes |  |
| kpiSharePct | Int |  | Whole percentage of the overall score that comes from KPI results (0 = KPIs do not count, as before). |
| closedAt | DateTime |  |  |
| createdAt | DateTime |  |  |
| appraisals | → Appraisal[] |  |  |

### Appraisal

One employee's review in a cycle: self-assessment, then the reviewer's ratings, then sign-off by someone other than the reviewer, then the employee acknowledges (or disputes) the result.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| cycleId | String | yes |  |
| cycle | → AppraisalCycle |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| reviewerUserId | String |  |  |
| reviewerName | String |  |  |
| status | AppraisalStatus |  |  |
| selfSubmittedAt | DateTime |  |  |
| employeeSelfComment | String |  |  |
| overallScore | Decimal |  | Weighted average of the reviewer's ratings (1–5), fixed when the review is submitted. |
| overallBand | String |  |  |
| criteriaScore | Decimal |  | The weighted average of the reviewer's ratings and the KPI score (hundredths, 340 = 3.40), kept beside the blended overall score. |
| kpiScore | Int |  |  |
| jobDescriptionId | String |  | The job description in force when the cycle was launched, if the employee's category had one. |
| jobDescription | → JobDescription |  |  |
| strengths | String |  |  |
| improvements | String |  |  |
| goals | String |  |  |
| reviewerComment | String |  |  |
| recommendation | AppraisalRecommendation |  |  |
| submittedAt | DateTime |  |  |
| returnNote | String |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| approvedAt | DateTime |  |  |
| approvalNote | String |  |  |
| acknowledgedAt | DateTime |  |  |
| employeeAgreed | Boolean |  |  |
| employeeResponse | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| ratings | → AppraisalRating[] |  |  |
| kpis | → AppraisalKpi[] |  |  |
| improvementPlans | → PerformanceImprovementPlan[] |  |  |

### AppraisalRating

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| appraisalId | String | yes |  |
| appraisal | → Appraisal |  |  |
| criterionId | String | yes |  |
| criterion | → AppraisalCriterion |  |  |
| criterionName | String | yes | Snapshots, so renaming or re-weighting a criterion doesn't rewrite a review in progress. |
| weight | Int | yes |  |
| sortOrder | Int |  |  |
| selfRating | Int |  |  |
| selfComment | String |  |  |
| rating | Int |  |  |
| comment | String |  |  |

### JobDescription

What a role is for, one per employee category and version. HR drafts it; a second person makes it active (it drives how people are rated). An active version is never edited: a change is a new draft, and the old version is retired.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| version | Int | yes |  |
| title | String | yes |  |
| purpose | String |  |  |
| responsibilities | String |  |  |
| status | JobDescriptionStatus |  |  |
| draftedBy | String | yes |  |
| draftedByUserId | String |  |  |
| activatedBy | String |  |  |
| activatedByUserId | String |  |  |
| activatedAt | DateTime |  |  |
| retiredAt | DateTime |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| kpis | → Kpi[] |  |  |
| appraisals | → Appraisal[] |  |  |

### Kpi

One measurable target under a job description. Edited only while the job description is a draft.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| jobDescriptionId | String | yes |  |
| jobDescription | → JobDescription |  |  |
| name | String | yes |  |
| description | String |  |  |
| unit | KpiUnit | yes |  |
| direction | KpiDirection | yes |  |
| target | Decimal | yes | Exact decimal, above zero. |
| weight | Int |  | Relative weight among the job description's KPIs (they need not add up to 100). |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |
| appraisalKpis | → AppraisalKpi[] |  |  |

### AppraisalKpi

One KPI on one appraisal: a snapshot taken when the cycle is launched (so later edits never change a review under way), then the reviewer's actual result, and the achievement and score worked out from it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| appraisalId | String | yes |  |
| appraisal | → Appraisal |  |  |
| kpiId | String | yes |  |
| kpi | → Kpi |  |  |
| kpiName | String | yes |  |
| unit | KpiUnit | yes |  |
| direction | KpiDirection | yes |  |
| target | Decimal | yes |  |
| weight | Int | yes |  |
| sortOrder | Int |  |  |
| actual | Decimal |  |  |
| comment | String |  |  |
| achievementBp | Int |  | Basis points (10,000 = 100%) and the 1 to 5 score, fixed when the review is submitted. |
| score | Int |  |  |

### EmployeeChangeRequest

A requested change to an employee's bank, tax or pension details. It takes effect only when someone other than the requester approves it; the details at request time are kept beside what was asked for.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| kind | ChangeKind | yes |  |
| proposed | Json | yes | The new values, e.g. { bankName, accountNumber, accountName }. |
| previous | Json | yes | What the employee had when the request was made. |
| reason | String | yes |  |
| status | ChangeStatus |  |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| appliedAt | DateTime |  | When an approved change was written to the employee record. |
| onboardingBatchId | String |  | The onboarding batch this request came from, when it came from one: neither the uploader nor the poster of that batch may decide it. Empty for every other request. |
| onboardingBatch | → OnboardingBatch |  |  |

### CompanyPolicy

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| title | String | yes |  |
| summary | String |  |  |
| categoryId | String |  | Null = every employee; otherwise only this category. |
| category | → EmployeeCategory |  |  |
| graceDays | Int |  | Days an employee has to acknowledge, from the version taking effect or from joining (whichever is later). |
| kind | PolicyKind |  | A policy (the default, so every existing row is unchanged), the handbook, or a procedure. Fixed when it is made. |
| acknowledgementRequired | Boolean |  | Whether employees must acknowledge it. On for every existing policy; off by default for a handbook or a procedure; HR can switch it either way. |
| reviewDueOn | DateTime |  | The day it is due for review (optional). Once it has passed, the item is in the HR digest until it is marked reviewed. |
| status | PolicyStatus |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| versions | → PolicyVersion[] |  |  |

### PolicyVersion

One published wording of a policy. A new version means everyone has to acknowledge again.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| policyId | String | yes |  |
| policy | → CompanyPolicy |  |  |
| version | Int | yes |  |
| effectiveDate | DateTime | yes | From this date the version is the current one; a future date schedules it. |
| body | String |  | The text employees read. A document reference may be given instead, or as well. |
| documentReference | String |  | Reference to the signed-off document (file name / number) — this app has no object storage. |
| changeSummary | String |  |  |
| publishedBy | String | yes |  |
| publishedAt | DateTime |  |  |
| acknowledgements | → PolicyAcknowledgement[] |  |  |

### PolicyAcknowledgement

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| versionId | String | yes |  |
| version | → PolicyVersion |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| acknowledgedAt | DateTime |  |  |
| method | AckMethod |  |  |
| recordedBy | String |  | For a paper sign-off recorded by HR: who recorded it. |
| note | String |  |  |

### DataAccessRequest

A request from an employee (or former employee) for a copy of the personal data held on them, with the deadline to answer it. The export itself is generated on demand and never stored; the register keeps who asked, when, how identity was checked, who answered, and a checksum and section counts of what was handed over.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| requestNumber | String | yes |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| requesterName | String | yes | Who made the request — the employee, or someone acting for them. |
| channel | String |  | How it arrived: email, letter, in person… |
| receivedOn | DateTime | yes |  |
| dueOn | DateTime | yes |  |
| status | DataRequestStatus |  |  |
| identityVerified | Boolean |  |  |
| identityNote | String |  |  |
| verifiedBy | String |  |  |
| exportedAt | DateTime |  |  |
| exportChecksum | String |  | SHA-256 of the file generated, and how many records each section held. |
| exportSections | Json |  |  |
| handledBy | String |  |  |
| completedOn | DateTime |  |  |
| completionNote | String |  |  |
| refusalReason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### DataBreach

A personal-data breach: what happened, when it was discovered, the assessment of risk, whether and when the regulator and the people affected were told, and how it was contained and closed. The regulator must be told within a set number of hours of the company becoming aware (HR policy: breachNotifyHours) when the breach is likely to put people at risk.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| incidentNumber | String | yes |  |
| title | String | yes |  |
| description | String | yes |  |
| discoveredAt | DateTime | yes | When the company became aware — the notification deadline counts from here. |
| occurredOn | DateTime |  |  |
| dataCategories | String[] |  | Kinds of data involved (identity, bank details, ...). |
| individualsAffected | Int |  |  |
| status | BreachStatus |  |  |
| assessment | BreachAssessment |  |  |
| assessmentNote | String |  |  |
| assessedBy | String |  |  |
| assessedAt | DateTime |  |  |
| containedAt | DateTime |  |  |
| containmentNote | String |  |  |
| rootCause | String |  |  |
| remediation | String |  |  |
| ndpcNotifiedAt | DateTime |  |  |
| ndpcReference | String |  |  |
| lateReason | String |  | Why the regulator was told after the deadline. |
| individualsNotifiedAt | DateTime |  |  |
| individualsNote | String |  |  |
| closedAt | DateTime |  |  |
| closedBy | String |  |  |
| reportedBy | String | yes |  |
| createdAt | DateTime |  |  |
| updates | → DataBreachUpdate[] |  |  |

### DataBreachUpdate

Append-only timeline of a breach: every decision and every note, with who and when.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| breachId | String | yes |  |
| breach | → DataBreach |  |  |
| note | String | yes |  |
| author | String | yes |  |
| createdAt | DateTime |  |  |

### EmployeeErasure

A request to remove a former employee's personal details once the retention period has passed. One person asks, a different person approves; approving carries it out. What was removed is recorded as counts, never as the data.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| kind | ErasureKind | yes |  |
| reason | String | yes |  |
| status | ErasureStatus |  |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decisionNote | String |  |  |
| decidedAt | DateTime |  |  |
| summary | Json |  | How many records of each kind were changed or removed. |
| createdAt | DateTime |  |  |

### FiscalYear

A financial year: twelve monthly accounting periods starting in the organization's first fiscal month.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| createdAt | DateTime |  |  |
| periods | → AccountingPeriod[] |  |  |
| closedAt | DateTime |  | Set when the year-end closing entries have been posted: the profit or loss moved to retained earnings and every income and expense account brought to nil. While it is set, nothing more can be posted to income or expense accounts dated in the year. |
| closedBy | String |  |  |
| closedByUserId | String |  |  |
| closingJournalId | String |  | (unique) |
| closingJournal | → JournalEntry |  |  |
| retainedEarningsAccountId | String |  | The equity account the year's profit or loss was moved to. |

### AccountingPeriod

One month of a financial year. Every journal belongs to one; its status decides whether it can be posted to.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| fiscalYearId | String | yes |  |
| fiscalYear | → FiscalYear |  |  |
| number | Int | yes |  |
| name | String | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| status | AccountingPeriodStatus |  |  |
| createdAt | DateTime |  |  |
| journals | → JournalEntry[] |  |  |
| events | → AccountingPeriodEvent[] |  |  |
| snapshots | → PeriodSnapshot[] |  |  |
| checklist | → CloseChecklistItem[] |  |  |
| waivers | → CloseWaiver[] |  |  |

### PeriodSnapshot

The books of a period as they stood when it was closed: trial balance, receivables by client and invoice with ageing, payables by vendor, cash and tax balances. This is the official record: it does not change when later activity posts, and a period that is reopened and closed again gets a new version while the old one is kept, marked superseded.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| periodId | String | yes |  |
| period | → AccountingPeriod |  |  |
| version | Int | yes |  |
| asAt | DateTime | yes | The date the figures are as at: the last day of the period. |
| takenAt | DateTime |  |  |
| takenBy | String | yes |  |
| takenByUserId | String | yes |  |
| data | Json | yes |  |
| arTotal | Decimal | yes |  |
| arLedger | Decimal | yes |  |
| apTotal | Decimal | yes |  |
| apLedger | Decimal | yes |  |
| trialDebit | Decimal | yes |  |
| trialCredit | Decimal | yes |  |
| checksum | String | yes | SHA-256 of the data, so a snapshot can be proved unaltered. |
| supersededAt | DateTime |  |  |
| supersededBy | String |  |  |

### CloseChecklistItem

A sign-off on the close of a period (bank accounts reconciled, accruals reviewed …). Done by a person, with a note.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| periodId | String | yes |  |
| period | → AccountingPeriod |  |  |
| code | String | yes |  |
| label | String | yes |  |
| sortOrder | Int |  |  |
| done | Boolean |  |  |
| doneBy | String |  |  |
| doneByUserId | String |  |  |
| doneAt | DateTime |  |  |
| note | String |  |  |

### CloseWaiver

A pending item on the close checklist that an approver chose to close the period over, with the reason. Append-only.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| periodId | String | yes |  |
| period | → AccountingPeriod |  |  |
| checkCode | String | yes |  |
| reason | String | yes |  |
| waivedBy | String | yes |  |
| waivedByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### AccountingPeriodEvent

Append-only trail of everything done to a period: who closed, approved, locked or reopened it, and why.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| periodId | String | yes |  |
| period | → AccountingPeriod |  |  |
| action | String | yes |  |
| fromStatus | AccountingPeriodStatus | yes |  |
| toStatus | AccountingPeriodStatus | yes |  |
| actor | String | yes |  |
| actorUserId | String | yes |  |
| reason | String |  |  |
| createdAt | DateTime |  |  |

### AccountGroup

A group of accounts within one of the seven account classes (1 Assets … 7 Finance and other).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| classNumber | Int | yes | 1 Assets, 2 Liabilities, 3 Equity, 4 Revenue, 5 Cost of services, 6 Operating expenses, 7 Finance and other. |
| code | String | yes |  |
| name | String | yes |  |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |
| categories | → AccountCategory[] |  |  |

### AccountCategory

A category within a group. Carries the financial-statement line its accounts report under.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| groupId | String | yes |  |
| group | → AccountGroup |  |  |
| code | String | yes |  |
| name | String | yes |  |
| statementLine | String |  | The statement line accounts in this category report under (e.g. TRADE_RECEIVABLES), unless an account overrides it. |
| sortOrder | Int |  |  |
| createdAt | DateTime |  |  |
| accounts | → GlAccount[] |  |  |

### Region

A region of the business (a state, a zone, a territory). A region can sit inside a larger one, so a zone is a region of regions.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| parentId | String |  |  |
| parent | → Region |  |  |
| children | → Region[] |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| branches | → Branch[] |  |  |
| journalLines | → JournalLine[] |  |  |

### Branch

A branch or office, optionally within a region.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| regionId | String |  |  |
| region | → Region |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| journalLines | → JournalLine[] |  |  |

### ProfitCentre

A part of the business whose profit is judged separately (a division, a service line).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| journalLines | → JournalLine[] |  |  |

### Project

A project or job that income and cost can be charged to, optionally for one client or contract.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| clientId | String |  |  |
| contractId | String |  |  |
| startDate | DateTime |  |  |
| endDate | DateTime |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| journalLines | → JournalLine[] |  |  |

### JournalDocument

A manual journal as a document: drafted, submitted, approved by someone else, then posted through the posting engine. Only a posted document has a journal; until then nothing touches the ledger. Once submitted its lines can no longer be changed (the database enforces it) until it is rejected back to draft.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| documentNumber | String | yes |  |
| kind | JournalDocumentKind |  |  |
| description | String | yes |  |
| postingDate | DateTime | yes |  |
| reverseOn | DateTime |  | For an accrual: the date its automatic reversal is posted. |
| status | JournalDocumentStatus |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| submittedBy | String |  |  |
| submittedByUserId | String |  |  |
| submittedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| postedBy | String |  |  |
| postedAt | DateTime |  |  |
| journalId | String |  | (unique) |
| journal | → JournalEntry |  |  |
| lines | → JournalDocumentLine[] |  |  |
| recurringJournalId | String |  | The recurring template that generated this draft, if any. One document per template per posting date. |
| recurringJournal | → RecurringJournal |  |  |

### JournalDocumentLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| documentId | String | yes |  |
| document | → JournalDocument |  |  |
| accountId | String | yes |  |
| account | → GlAccount |  |  |
| description | String | yes |  |
| debit | Decimal |  |  |
| credit | Decimal |  |  |
| sortOrder | Int |  |  |
| dimensions | Json |  | Dimension ids by column name (clientId, contractId, costCenterId …), checked by the posting engine when it posts. |

### RecurringJournal

A template that generates a journal draft each period (rent, insurance, amortisation, standing accruals). The draft goes through the ordinary submit / approve / post path; the template itself never touches the ledger.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| kind | JournalDocumentKind |  |  |
| description | String | yes | May contain {month}, {quarter} and {year}, filled in with the posting date of each generated journal. |
| frequency | RecurrenceFrequency |  |  |
| monthEnd | Boolean |  | Post on the last day of the month instead of the first date's day of the month. |
| startDate | DateTime | yes |  |
| endDate | DateTime |  |  |
| nextRunDate | DateTime |  | The posting date of the next journal to generate; null once the template has run to its end date. |
| generatedCount | Int |  |  |
| reverseAfterDays | Int |  | For an accrual: days after its posting date that it reverses on. |
| autoSubmit | Boolean |  | Submit each generated draft for approval straight away (only when the organization requires approval). |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedBy | String | yes | Whoever last changed the template: the preparer of every journal it generates after that. |
| updatedByUserId | String | yes |  |
| updatedAt | DateTime |  |  |
| lastRunAt | DateTime |  |  |
| lastRunNote | String |  |  |
| lines | → RecurringJournalLine[] |  |  |
| documents | → JournalDocument[] |  |  |

### RecurringJournalLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| templateId | String | yes |  |
| template | → RecurringJournal |  |  |
| accountId | String | yes |  |
| account | → GlAccount |  |  |
| description | String | yes |  |
| debit | Decimal |  |  |
| credit | Decimal |  |  |
| sortOrder | Int |  |  |
| dimensions | Json |  |  |

### ReceiptAllocation

What a tax is charged on, of a charge-out amount that is split into a direct and an indirect charge. Part of a client receipt applied to one invoice: cash, and tax the client withheld. Never edited or deleted; if it was applied to the wrong invoice it is reversed, with a reason, and the amount goes back to the receipt to be applied again.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| receiptId | String | yes |  |
| receipt | → ClientReceipt |  |  |
| invoiceId | String | yes |  |
| invoice | → ClientInvoice |  |  |
| cashAmount | Decimal | yes |  |
| whtAmount | Decimal |  |  |
| appliedOn | DateTime | yes | The date it takes effect (the receipt date, or the day an advance was applied). |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| reversedAt | DateTime |  |  |
| reversedOn | DateTime |  |  |
| reversedBy | String |  |  |
| reversalReason | String |  |  |

### TaxCertificate

A withholding tax credit note or certificate received from a client: the evidence that tax was withheld on what they paid, which is what the tax authority credits. Never edited or deleted: a wrong one is voided, with a reason, and entered again.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| certificateNumber | String | yes | As printed on the certificate. |
| numberKey | String | yes | The number with spaces and punctuation removed and upper-cased, which is what receipts and deductions are matched on. |
| issueDate | DateTime | yes |  |
| receivedDate | DateTime | yes |  |
| amount | Decimal | yes |  |
| document | String |  | Where the original is kept (a file reference, a folder, a scan name). |
| notes | String |  |  |
| recordedBy | String | yes |  |
| createdAt | DateTime |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |

### ClientNote

A credit note (reduces what a client owes on an invoice) or a debit note (increases it), raised by one person and approved by another. Approving posts it to the ledger and moves the invoice's balance; the invoice itself is never edited. Once decided a note is never changed: a mistaken credit note is put right with a debit note, and the other way round.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| noteNumber | String | yes |  |
| type | ClientNoteType | yes |  |
| invoiceId | String | yes |  |
| invoice | → ClientInvoice |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| noteDate | DateTime | yes |  |
| reasonCode | ClientNoteReason | yes |  |
| reason | String | yes |  |
| netAmount | Decimal | yes |  |
| vatAmount | Decimal |  |  |
| totalAmount | Decimal | yes |  |
| status | NoteStatus |  |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### ClientRefund

Money returned to a client out of an advance. Asked for by one person and approved by another; approving it posts the payment.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| refundNumber | String | yes |  |
| receiptId | String | yes |  |
| receipt | → ClientReceipt |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| amount | Decimal | yes |  |
| refundDate | DateTime | yes |  |
| method | String |  |  |
| reference | String |  |  |
| reason | String | yes |  |
| status | RefundStatus |  |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### ServiceType

A kind of service the organization bills (Security & Guarding, Consulting …). Its billing rule is the default for every contract of the type.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| contracts | → Contract[] |  |  |
| rules | → BillingRule[] |  |  |

### BillingRule

How a service type, or one contract, is billed from a date: the direct/indirect split and what VAT and withholding are charged on. A rule is proposed by one person and approved by another and is never edited afterwards (a change is a new rule from a later date). A contract's own rule is an override of its service type's. Exactly one of serviceTypeId and contractId is set.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| serviceTypeId | String |  |  |
| serviceType | → ServiceType |  |  |
| contractId | String |  |  |
| contract | → Contract |  |  |
| directPct | Decimal | yes |  |
| indirectPct | Decimal | yes |  |
| vatBase | BillingBase |  |  |
| whtBase | BillingBase |  |  |
| vatTaxCodeId | String |  | A particular tax code for this service or contract; blank = the organization's default code for the type. |
| whtTaxCodeId | String |  |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| status | BillingRuleStatus |  |  |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| lines | → ClientInvoiceLine[] |  |  |

### TaxCode

A tax the organization charges or is charged (VAT, withholding tax). The rate lives in TaxRate, by date.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| type | TaxType | yes |  |
| accountCode | String |  | The ledger account the tax is booked to (output VAT payable, WHT receivable). |
| isDefault | Boolean |  | The code invoices use when nothing more specific applies. At most one per type. |
| active | Boolean |  |  |
| notes | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| rates | → TaxRate[] |  |  |
| transactions | → TaxTransaction[] |  |  |

### TaxRate

One rate of a tax code from a date. Rates are only ever added: a change is a new rate from a later date, proposed by one person and approved by another; the database refuses to edit or delete an approved one.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| taxCodeId | String | yes |  |
| taxCode | → TaxCode |  |  |
| ratePct | Decimal | yes |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  | Set when a later rate is approved: the day before it starts. |
| status | TaxRateStatus |  |  |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### TaxTransaction

One taxed amount on a posted document: what the VAT and withholding reports read. Written with the invoice, in the same transaction, and only ever marked reversed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| taxCodeId | String |  | Null for amounts that pre-date the tax engine. |
| taxCode | → TaxCode |  |  |
| kind | TaxTransactionKind | yes |  |
| sourceType | String | yes |  |
| invoiceId | String |  |  |
| invoice | → ClientInvoice |  |  |
| clientId | String |  |  |
| taxDate | DateTime | yes |  |
| taxableAmount | Decimal | yes |  |
| ratePct | Decimal | yes |  |
| taxAmount | Decimal | yes |  |
| reversed | Boolean |  |  |
| reversedAt | DateTime |  |  |
| createdAt | DateTime |  |  |

### JournalReversal

A request to reverse a posted manual journal. Someone else approves; approving posts a mirror journal and links it to the original, which stays in the ledger untouched.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| journalId | String | yes |  |
| journal | → JournalEntry |  |  |
| reason | String | yes |  |
| reverseDate | DateTime | yes | The date the reversal posts on (must be in a period that accepts postings). |
| status | JournalReversalStatus |  |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### CrmSetting

Whether the sales module is on for an organization (off until a company administrator switches it on) and how enquiries are handled.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| enabled | Boolean |  |  |
| mode | CrmMode |  |  |
| assignmentMethod | CrmAssignmentMethod |  | How new leads with no owner given (created by a manager) are assigned, and where round robin has got to. |
| minMarginBps | Int |  | The lowest gross margin (a share of the bill) a quote may have before a designated approver must approve it, in basis points (1500 = 15.00%). 0 = no minimum. A new organization starts at 15%. |
| assignmentCursor | Int |  |  |
| renewalWindowDays | Int |  | A contract ending within this many days gets a renewal deal opened for it. |
| healthWeights | Json |  | The weight of each of the six health-score measures (whole numbers adding up to 100). Empty means the starting weights. |
| leadRetentionMonths | Int |  | An unconverted lead with no activity for this many months is listed for review (keep or erase). Empty means no review. |
| updatedBy | String | yes |  |
| updatedAt | DateTime |  |  |

### CrmAccount

A company the organization sells to or serves, as the sales side sees it. It links to the real Client only when a won deal is handed over.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| normalizedName | String | yes | The name reduced to what identifies it (no case, punctuation or company ending), to find duplicates. |
| industry | String |  |  |
| accountType | CrmAccountType |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| parentAccountId | String |  |  |
| parent | → CrmAccount |  |  |
| children | → CrmAccount[] |  |  |
| source | CrmSource |  |  |
| sourceDetail | String |  |  |
| state | String |  |  |
| lga | String |  |  |
| address | String |  |  |
| rcNumber | String |  |  |
| emailDomain | String |  |  |
| clientId | String |  | The existing Client this became, set only at handover. |
| mergedIntoId | String |  | Set when this account was merged into another (it is then voided). |
| mergedInto | → CrmAccount |  |  |
| mergedFrom | → CrmAccount[] |  |  |
| status | CrmRecordStatus |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| contacts | → CrmContact[] |  |  |
| opportunities | → CrmOpportunity[] |  |  |
| activities | → CrmActivity[] |  |  |
| tasks | → CrmTask[] |  |  |
| cases | → CrmCase[] |  |  |
| slaPolicies | → CrmSlaPolicy[] |  |  |
| health | → CrmAccountHealth |  |  |

### CrmContact

A person at an account (or not yet attached to one). Phones are stored as E.164 (+234...).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| accountId | String |  |  |
| account | → CrmAccount |  |  |
| firstName | String | yes |  |
| lastName | String | yes |  |
| jobTitle | String |  |  |
| roleInDecision | CrmDecisionRole |  |  |
| phoneE164 | String |  |  |
| whatsappE164 | String |  |  |
| email | String |  |  |
| isPrimary | Boolean |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| status | CrmRecordStatus |  |  |
| mergedIntoId | String |  | Set when this contact was merged into another (it is then voided; its consent history is read through the survivor). |
| mergedInto | → CrmContact |  |  |
| mergedFrom | → CrmContact[] |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| erasedAt | DateTime |  | Set when the person was erased on a data request: the record stays (so deals and cases keep their links) but holds no personal detail. |
| updatedAt | DateTime |  |  |
| consents | → CrmConsent[] |  |  |
| opportunities | → CrmOpportunity[] |  |  |
| activities | → CrmActivity[] |  |  |
| tasks | → CrmTask[] |  |  |

### CrmLead

An enquiry not yet known to be real. Becomes an account and contact (and a deal) when converted (a later phase).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| companyName | String | yes |  |
| contactName | String |  |  |
| jobTitle | String |  |  |
| phoneE164 | String |  |  |
| email | String |  |  |
| industry | String |  |  |
| state | String |  |  |
| lga | String |  |  |
| address | String |  |  |
| source | CrmSource |  |  |
| sourceDetail | String |  |  |
| estimatedGuards | Int |  |  |
| serviceInterest | CrmServiceInterest |  |  |
| status | CrmLeadStatus |  |  |
| unqualifiedReason | String |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| convertedAccountId | String |  |  |
| convertedContactId | String |  |  |
| convertedOpportunityId | String |  |  |
| convertedAt | DateTime |  |  |
| convertedBy | String |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| erasedAt | DateTime |  |  |
| retentionKeepUntil | DateTime |  | A lead past the retention period stays until this date once someone has reviewed it and decided to keep it. |
| updatedAt | DateTime |  |  |
| consents | → CrmConsent[] |  |  |
| activities | → CrmActivity[] |  |  |
| tasks | → CrmTask[] |  |  |

### CrmConsent

One consent or withdrawal, never changed (the database refuses it). The latest row for a person and purpose decides; none means unknown.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| seq | Int |  | Orders the rows; the latest has the highest number. (unique) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| contactId | String |  |  |
| contact | → CrmContact |  |  |
| leadId | String |  |  |
| lead | → CrmLead |  |  |
| purpose | CrmConsentPurpose | yes |  |
| status | CrmConsentStatus | yes |  |
| channel | CrmChannel | yes |  |
| source | String | yes |  |
| evidenceRef | String |  |  |
| recordedBy | String | yes |  |
| recordedByUserId | String | yes |  |
| recordedAt | DateTime |  |  |

### CrmPipeline

A sales process (new business, later renewal and rate review) made of stages. Each organization has its own copy; the starting stages and probabilities are editable defaults.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| kind | CrmPipelineKind | yes |  |
| isDefault | Boolean |  |  |
| sortOrder | Int |  |  |
| active | Boolean |  |  |
| createdAt | DateTime |  |  |
| stages | → CrmStage[] |  |  |
| opportunities | → CrmOpportunity[] |  |  |
| automationRules | → CrmAutomationRule[] |  |  |

### CrmStage

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| pipelineId | String | yes |  |
| pipeline | → CrmPipeline |  |  |
| name | String | yes |  |
| sortOrder | Int | yes |  |
| stageType | CrmStageType |  |  |
| defaultProbability | Int | yes | 0 to 100: what a deal entering this stage is given as its probability. |
| requiredFields | Json |  | Field keys that must be filled before a deal may enter this stage (enforced from the board phase). |
| rottingDays | Int |  | Days without activity after which a card on this stage is flagged. |
| active | Boolean |  |  |
| opportunities | → CrmOpportunity[] |  |  |
| automationRules | → CrmAutomationRule[] |  |  |

### CrmOpportunity

A specific bid for a client business: "24/7 guarding, 3 sites, 18 guards". Its monthly value is a money amount (Decimal 16,2, whole kobo).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| accountId | String | yes |  |
| account | → CrmAccount |  |  |
| primaryContactId | String |  |  |
| primaryContact | → CrmContact |  |  |
| pipelineId | String | yes |  |
| pipeline | → CrmPipeline |  |  |
| stageId | String | yes |  |
| stage | → CrmStage |  |  |
| name | String | yes |  |
| serviceType | CrmServiceInterest |  |  |
| monthlyContractValue | Decimal |  |  |
| probability | Int | yes | 0 to 100; starts as the stage default and the owner may change it. |
| expectedCloseDate | DateTime |  |  |
| expectedStartDate | DateTime |  |  |
| contractTermMonths | Int |  |  |
| source | CrmSource |  |  |
| sourceDetail | String |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| fromLeadId | String |  | The lead this deal came from, if it came from one. |
| nextStep | String |  | What happens next on this deal; required every time it moves. |
| lostReason | CrmLostReason |  |  |
| lostReasonDetail | String |  |  |
| competitor | String |  |  |
| wonAt | DateTime |  |  |
| lostAt | DateTime |  |  |
| stageEnteredAt | DateTime |  | When the deal entered its current stage (days in stage on the board). |
| status | CrmRecordStatus |  |  |
| lastActivityAt | DateTime |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| history | → CrmStageHistory[] |  |  |
| quotes | → CrmQuote[] |  |  |
| handovers | → CrmHandover[] |  |  |
| activities | → CrmActivity[] |  |  |
| tasks | → CrmTask[] |  |  |
| automationRuns | → CrmAutomationRun[] |  |  |

### CrmStageHistory

Every move of a deal between stages, with who and when. Never changed (the database refuses it).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| opportunityId | String | yes |  |
| opportunity | → CrmOpportunity |  |  |
| fromStageId | String |  |  |
| toStageId | String | yes |  |
| changedBy | String | yes |  |
| changedByUserId | String | yes |  |
| changedAt | DateTime |  |  |
| daysInPreviousStage | Int |  |  |

### CrmAssignmentRule

Leads in this state (or wanting this service) go to this person.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| kind | CrmAssignmentKind | yes |  |
| key | String | yes |  |
| keyNorm | String | yes | The key in lower case with single spaces, so "Lagos" and "lagos" are the same rule. |
| userId | String | yes |  |
| userName | String | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### CrmQuote

A priced bid for a deal: posts, guards and bill rates, with what the guards cost the company and the margin. Only a DRAFT can be changed (the database refuses to change the lines of any other); a new version is made to change a sent quote. The costs are saved with the rule versions they used.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| opportunityId | String | yes |  |
| opportunity | → CrmOpportunity |  |  |
| number | String | yes | Shared by every version of the same quote. |
| versionNo | Int | yes |  |
| status | CrmQuoteStatus |  |  |
| validUntil | DateTime |  |  |
| notes | String |  |  |
| monthlyBill | Decimal |  |  |
| monthlyCost | Decimal |  |  |
| monthlyMargin | Decimal |  |  |
| marginBps | Int |  | Margin as basis points of the bill (905 = 9.05%). |
| minMarginBpsAtQuote | Int |  | The minimum margin in force when the quote was priced, and whether this quote is below it. |
| belowMinimum | Boolean |  |  |
| belowMarginApproved | Boolean |  |  |
| approvedBy | String |  |  |
| approvedByUserId | String |  |  |
| approvedAt | DateTime |  |  |
| approvalNote | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| sentAt | DateTime |  |  |
| sentBy | String |  |  |
| decidedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decisionNote | String |  |  |
| lines | → CrmQuoteLine[] |  |  |
| handover | → CrmHandover |  |  |

### CrmQuoteLine

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| quoteId | String | yes |  |
| quote | → CrmQuote |  |  |
| sortOrder | Int | yes |  |
| siteName | String | yes |  |
| siteAddress | String |  |  |
| postLabel | String |  |  |
| shiftPattern | String |  | A label only (24/7, Day 12h): it changes no sum. The headcount is what the client pays for. |
| salaryStructureId | String | yes |  |
| structureName | String | yes |  |
| businessLine | String | yes |  |
| headcount | Int | yes | The guards the client pays for (revenue is billed on this). |
| requiredPersonnel | Int | yes | The people actually needed to cover the agreed shifts (cost follows this). Often more than the billed headcount, for example on a 24/7 post. |
| billPerHead | Decimal | yes |  |
| operativeSharePct | Decimal | yes |  |
| grossPerHead | Decimal | yes |  |
| employerCostPerHead | Decimal | yes |  |
| costPerHead | Decimal | yes |  |
| lineBill | Decimal | yes |  |
| lineCost | Decimal | yes |  |
| lineMargin | Decimal | yes |  |
| costBreakdown | Json | yes | Every part of the employer cost as worked out, so the figure can be explained later. |
| ruleVersions | Json | yes | The versions of the pension and employer-cost rules the figures came from. |
| estimatedOn | DateTime | yes |  |

### CrmQuoteApprover

A person formally designated to approve a quote below the minimum margin. Only a designated approver (never the quote's maker) can approve one.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| userName | String | yes |  |
| active | Boolean |  |  |
| designatedBy | String | yes |  |
| designatedAt | DateTime |  |  |
| removedBy | String |  |  |
| removedAt | DateTime |  |  |

### CrmHandover

What an accepted quote hands over to Operations: the agreed scope, the client's requirements, the sites, headcount, shifts, pricing, start date, equipment and service-level obligations. One per deal. Sales prepares and submits it; Operations accepts it (or returns it with questions); only on acceptance are the client, contract (a draft), rates and sites created. The quote facts are copied in and never change; once ACCEPTED nothing can change (the database refuses). It holds no cost and no margin.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| opportunityId | String | yes |  |
| opportunity | → CrmOpportunity |  |  |
| quoteId | String | yes | (unique) |
| quote | → CrmQuote |  |  |
| accountId | String | yes |  |
| status | CrmHandoverStatus |  |  |
| revisionNo | Int |  | Goes up every time the handover is edited. Operations accepts only the revision it was sent. |
| submittedRevision | Int |  |  |
| quoteNumber | String | yes | From the accepted quote, copied in: never changes. |
| quoteVersion | Int | yes |  |
| monthlyBill | Decimal | yes |  |
| validUntil | DateTime |  |  |
| scope | String |  | Entered in the handover. |
| clientRequirements | String |  |  |
| startDate | DateTime |  |  |
| termMonths | Int |  |  |
| serviceLevels | Json |  | Special service-level obligations: lines of { obligation, measure, consequence }. noSpecialSla says there are none (an explicit answer). |
| noSpecialSla | Boolean |  |  |
| preparedBy | String | yes |  |
| preparedByUserId | String | yes |  |
| submittedAt | DateTime |  |  |
| submittedBy | String |  |  |
| submittedByUserId | String |  |  |
| returnedAt | DateTime |  |  |
| returnedBy | String |  |  |
| returnNote | String |  |  |
| acceptedAt | DateTime |  |  |
| acceptedBy | String |  |  |
| acceptedByUserId | String |  |  |
| acceptanceNote | String |  |  |
| acceptedRevision | Int |  |  |
| clientId | String |  | The real records made on acceptance. |
| contractId | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| sites | → CrmHandoverSite[] |  |  |
| posts | → CrmHandoverPost[] |  |  |
| events | → CrmHandoverEvent[] |  |  |

### CrmHandoverSite

One client site named on the quote. The address, state, local government, the client's site contact and the equipment are entered in the handover.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| handoverId | String | yes |  |
| handover | → CrmHandover |  |  |
| sortOrder | Int | yes |  |
| name | String | yes |  |
| address | String |  |  |
| state | String |  |  |
| lga | String |  |  |
| contactName | String |  |  |
| contactRole | String |  |  |
| contactPhoneE164 | String |  |  |
| contactEmail | String |  |  |
| equipment | Json |  | Lines of { item, quantity }. noEquipment says none is needed (an explicit answer). |
| noEquipment | Boolean |  |  |
| beatId | String |  | The site (Beat) made on acceptance. |
| posts | → CrmHandoverPost[] |  |  |

### CrmHandoverPost

One quote line, copied in with its billed guards, the personnel needed, the shift and the bill rate (never the cost or margin). Only the employee category is entered.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| handoverId | String | yes |  |
| handover | → CrmHandover |  |  |
| siteId | String | yes |  |
| site | → CrmHandoverSite |  |  |
| quoteLineId | String | yes |  |
| sortOrder | Int | yes |  |
| postLabel | String |  |  |
| shiftPattern | String |  |  |
| salaryStructureId | String | yes |  |
| structureName | String | yes |  |
| businessLine | String | yes |  |
| headcount | Int | yes |  |
| requiredPersonnel | Int | yes |  |
| billPerHead | Decimal | yes |  |
| operativeSharePct | Decimal | yes |  |
| categoryId | String |  | The employee category the contract rate is made for (entered). |

### CrmHandoverEvent

Who did what to a handover and when: submitted, returned (with the question), accepted. Never changed (the database refuses it).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| handoverId | String | yes |  |
| handover | → CrmHandover |  |  |
| kind | CrmHandoverEventKind | yes |  |
| revisionNo | Int | yes |  |
| byUserId | String | yes |  |
| byName | String | yes |  |
| note | String |  |  |
| at | DateTime |  |  |

### CrmHandoverAcceptor

A person formally designated to accept a handover for Operations (the Executive Director, Operations, or the Operations Manager). Never the person who prepared it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| userName | String | yes |  |
| active | Boolean |  |  |
| designatedBy | String | yes |  |
| designatedAt | DateTime |  |  |
| removedBy | String |  |  |
| removedAt | DateTime |  |  |

### CrmActivity

Something that happened with a lead, contact, account or deal: a call, meeting, site survey, WhatsApp, email or note. Never deleted and its content never changed (the database refuses both); a mistaken one is voided with a reason and stays on the timeline.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| kind | CrmActivityKind | yes |  |
| leadId | String |  |  |
| lead | → CrmLead |  |  |
| accountId | String |  |  |
| account | → CrmAccount |  |  |
| contactId | String |  |  |
| contact | → CrmContact |  |  |
| opportunityId | String |  |  |
| opportunity | → CrmOpportunity |  |  |
| occurredAt | DateTime |  |  |
| subject | String |  |  |
| body | String |  |  |
| callOutcome | CrmCallOutcome |  | A call's result; empty while a call started from a link has not yet been written up. |
| survey | Json |  | A site survey's checklist: site type, entry points, existing guards, risk notes, photo links. |
| purpose | CrmMessagePurpose |  | For a WhatsApp or an email: service or marketing. |
| viaLink | Boolean |  | Logged automatically by using a call or WhatsApp link. |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| voidedAt | DateTime |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |

### CrmTask

Something to do, by a date and time, for one person, optionally about a lead, contact, account or deal.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| title | String | yes |  |
| notes | String |  |  |
| dueAt | DateTime | yes |  |
| reminderAt | DateTime |  | Brings the task into that morning's digest; there is no push notification. |
| status | CrmTaskStatus |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| leadId | String |  |  |
| lead | → CrmLead |  |  |
| accountId | String |  |  |
| account | → CrmAccount |  |  |
| contactId | String |  |  |
| contact | → CrmContact |  |  |
| opportunityId | String |  |  |
| opportunity | → CrmOpportunity |  |  |
| completedAt | DateTime |  |  |
| completedBy | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### CrmDigestRun

One row for each user and day the digest email was sent, so it is never sent twice in a day.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| forDate | DateTime | yes | The Lagos day it was for. |
| sentAt | DateTime |  |  |

### CrmAutomationRule

When something happens to a deal (it enters a stage, its quote or handover is accepted, or it goes quiet), do one thing, at once or after a delay, if the condition holds. Starts switched off. Changed by switching it off and making a new one, so the run log stays true.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| trigger | CrmAutomationTrigger | yes |  |
| pipelineId | String | yes |  |
| pipeline | → CrmPipeline |  |  |
| stageId | String |  | For a stage-entry rule: the stage. |
| stage | → CrmStage |  |  |
| delayMinutes | Int |  | How long after the trigger the action runs (0 = at once). |
| quietDays | Int |  | For a no-activity rule: how many quiet days. |
| condition | Json |  | { field, op, value }: the rule acts only if it holds when the run is due. |
| actionType | CrmAutomationAction | yes |  |
| actionParams | Json | yes |  |
| enabled | Boolean |  |  |
| isStarter | Boolean |  | One of the rules offered to every organization (all start off). |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| updatedBy | String |  |  |
| runs | → CrmAutomationRun[] |  |  |

### CrmAutomationRun

One carrying-out of a rule for a deal and a stage entry (or quote, handover, quiet spell). The database allows one per rule, deal and entry, so a rule never fires twice for the same entry. Holds ids and figures, never message text.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| ruleId | String | yes |  |
| rule | → CrmAutomationRule |  |  |
| opportunityId | String | yes |  |
| opportunity | → CrmOpportunity |  |  |
| entryKey | String | yes | What this run is for: the stage-history row of the entry, the quote or handover, or the last-activity moment of a quiet spell. |
| status | CrmAutomationRunStatus |  |  |
| runAt | DateTime | yes |  |
| startedAt | DateTime |  |  |
| finishedAt | DateTime |  |  |
| durationMs | Int |  |  |
| inputs | Json |  |  |
| outputs | Json |  |  |
| error | String |  |  |
| createdAt | DateTime |  |  |

### CrmNotification

A message to a person inside the app (the email goes separately).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| title | String | yes |  |
| body | String | yes |  |
| href | String |  |  |
| createdAt | DateTime |  |  |
| readAt | DateTime |  |  |

### CrmSlaPolicy

How quickly a case of a priority must be answered and resolved. A policy for an account wins over the organization's default for that priority.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| accountId | String |  | Empty for the organization's default. |
| account | → CrmAccount |  |  |
| accountKey | String |  | The account's id, or empty for the default: lets the database allow one policy for each account and priority. |
| priority | CrmCasePriority | yes |  |
| firstResponseMinutes | Int | yes |  |
| resolutionMinutes | Int | yes |  |
| businessHoursOnly | Boolean |  | The clock runs only in business hours (not at night, at weekends or on holidays). |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| updatedBy | String |  |  |

### CrmBusinessHours

When the organization is open, in Lagos time. Without a row: Monday to Friday, 08:00 to 17:00.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| openMinute | Int |  |  |
| closeMinute | Int |  |  |
| workDays | Int[] |  | ISO weekdays, 1 = Monday to 7 = Sunday. |
| updatedBy | String | yes |  |
| updatedAt | DateTime |  |  |

### CrmHoliday

A day the organization is closed. Entered by an administrator: public holidays differ by year and are announced by government.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| date | DateTime | yes |  |
| name | String | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### CrmCase

A problem or request from a client account. The SLA deadlines are worked out when it opens and kept on the case, so a later change to a policy never moves them.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| accountId | String | yes |  |
| account | → CrmAccount |  |  |
| contactId | String |  |  |
| opportunityId | String |  |  |
| beatId | String |  | The client site (Beat) it is about, if any. |
| category | CrmCaseCategory | yes |  |
| priority | CrmCasePriority | yes |  |
| status | CrmCaseStatus |  |  |
| subject | String | yes |  |
| description | String |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| openedAt | DateTime |  |  |
| slaPolicyId | String |  |  |
| slaFirstResponseMinutes | Int |  |  |
| slaResolutionMinutes | Int |  |  |
| slaBusinessHoursOnly | Boolean |  |  |
| firstResponseDueAt | DateTime |  |  |
| firstResponseWarnAt | DateTime |  |  |
| firstRespondedAt | DateTime |  |  |
| firstResponseWarnedAt | DateTime |  |  |
| firstResponseBreachedAt | DateTime |  |  |
| resolutionStartedAt | DateTime |  | When the resolution clock last started: the opening, or the latest reopening. |
| resolutionDueAt | DateTime |  |  |
| resolutionWarnAt | DateTime |  |  |
| resolvedAt | DateTime |  |  |
| resolutionWarnedAt | DateTime |  |  |
| resolutionBreachedAt | DateTime |  |  |
| reopenedCount | Int |  | Reported separately, so closing cases early is not rewarded. |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| events | → CrmCaseEvent[] |  |  |

### CrmCaseEvent

Everything that happens to a case, in order. Never changed (the database refuses it).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| caseId | String | yes |  |
| case | → CrmCase |  |  |
| kind | CrmCaseEventKind | yes |  |
| byUserId | String |  |  |
| byName | String | yes |  |
| note | String |  |  |
| at | DateTime |  |  |

### CrmRenewalLink

The renewal deal opened for a contract: one for each contract, so the daily job can never open two.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| contractId | String | yes | (unique) |
| opportunityId | String | yes |  |
| createdAt | DateTime |  |  |

### CrmAccountHealth

The latest health score of a client account (0 to 100) with what each measure found, and when its band last changed. Recomputed nightly and when a case on the account changes.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| accountId | String | yes | (unique) |
| account | → CrmAccount |  |  |
| score | Int | yes |  |
| band | CrmHealthBand | yes |  |
| components | Json | yes | Each measure: its weight, its sub-score (empty when there was no data), and a sentence on what it found. |
| previousBand | CrmHealthBand |  |  |
| bandChangedAt | DateTime |  |  |
| computedAt | DateTime | yes |  |

### CrmSuppression

An email address or phone number that must receive no marketing, kept as a KEYED HASH (never the address), so it still works after the person has been erased.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| kind | CrmSuppressionKind | yes |  |
| valueHash | String | yes |  |
| reason | String | yes | UNSUBSCRIBED, WITHDRAWN or ERASED. |
| source | String | yes |  |
| createdAt | DateTime |  |  |

### CrmDataRequest

A request about the personal data held on a contact or lead: a copy (ACCESS), erasure (ERASURE), or erasure at the end of the retention period (RETENTION).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| number | String | yes |  |
| kind | CrmDataRequestKind | yes |  |
| subjectType | String | yes | CONTACT or LEAD. |
| subjectId | String | yes |  |
| requesterName | String |  | Who asked: replaced with a note once the person has been erased. |
| channel | String |  |  |
| receivedOn | DateTime | yes |  |
| dueOn | DateTime | yes |  |
| status | CrmDataRequestStatus |  |  |
| identityVerified | Boolean |  |  |
| identityNote | String |  |  |
| verifiedBy | String |  |  |
| verifiedByUserId | String |  | Who recorded the identity check (by id, so the person who erases can be told apart from them). |
| exportedAt | DateTime |  |  |
| exportChecksum | String |  | SHA-256 of the file generated, and how many records each section held. |
| exportSections | Json |  |  |
| reviewList | Json |  | Records that may still mention the person in free text and need a person's review after an erasure (ids by kind, never the text). |
| handledBy | String |  |  |
| completedOn | DateTime |  |  |
| outcomeNote | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### CrmTeam

A sales team: one manager (a sales manager) and its members. A team is closed, not deleted; closing it removes its members.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| managerUserId | String | yes |  |
| active | Boolean |  |  |
| assignmentCursor | Int |  | Where this team's round robin has got to: each new lead a manager adds goes to the next member. |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| members | → CrmTeamMember[] |  |  |

### CrmTeamMember

A person in a team. A person is in at most one team.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| teamId | String | yes |  |
| team | → CrmTeam |  |  |
| userId | String | yes |  |
| createdAt | DateTime |  |  |

### Subscription

One per company. Changed only by platform staff, or by a bureau for its own clients; a company cannot change its own.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| planKey | String | yes | A key of PLANS in the catalogue. |
| status | SubscriptionStatus |  |  |
| catalogueVersion | String | yes | The catalogue version the plan was chosen from. |
| employeeLimit | Int |  | Stored now and checked in a later step. Empty means no limit. |
| crmUserLimit | Int |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| modules | → SubscriptionModule[] |  |  |
| events | → SubscriptionEvent[] |  |  |

### SubscriptionModule

A module a company has, with the days it was on. A module that is taken away is given an end date, never deleted, so what a company had on any day can be answered.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| subscriptionId | String | yes |  |
| subscription | → Subscription |  |  |
| moduleKey | String | yes | A key of MODULES in the catalogue. |
| source | SubscriptionModuleSource | yes |  |
| startsOn | DateTime | yes |  |
| endsOn | DateTime |  |  |
| readOnlyUntil | DateTime |  | After the end date the module's data can still be read until this day (a later step); empty means not at all. |
| createdAt | DateTime |  |  |

### SubscriptionEvent

Every change to a subscription: append-only at the database (a trigger refuses any update or delete). Keys and plan names only; nothing personal.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| subscriptionId | String | yes |  |
| subscription | → Subscription |  |  |
| kind | String | yes | CREATED, PLAN_CHANGED, MODULE_ADDED, MODULE_REMOVED, LIMITS_CHANGED or GRANDFATHERED. |
| reason | String |  |  |
| byUserId | String |  |  |
| byName | String | yes |  |
| detail | Json |  |  |
| createdAt | DateTime |  |  |

### OrganizationDataKey

D8: a company's own data keys (one to seal values, one to hash them), each wrapped by the master key that lives OUTSIDE the database. One ACTIVE row per company; never deleted; wrapped keys never rewritten except to destroy them. The id is made before the row is, because the wrapped keys are bound to it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String | yes | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| version | Int | yes |  |
| wrappedEnc | String | yes |  |
| wrappedMac | String | yes |  |
| status | DataKeyStatus |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| retiredAt | DateTime |  |  |
| destroyedAt | DateTime |  |  |

### RunStatusEvent

Payroll controls A1: every status a payroll run has passed through, who moved it and why. Append-only (a database trigger refuses any change or removal).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| fromStatus | RunStatus |  |  |
| toStatus | RunStatus | yes |  |
| byUserId | String |  |  |
| byName | String | yes |  |
| reason | String |  |  |
| createdAt | DateTime |  |  |

### ModuleRequest

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| moduleKey | String | yes |  |
| message | String | yes | Free text from the requester, at most 1,000 characters. Never copied into the audit log. |
| status | String |  | PENDING, APPROVED, DECLINED or WITHDRAWN. |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decisionNote | String |  | Required when declining; optional when approving. The company can read it. |

### ClientBlueprint

What was proposed to a prospect: the plan and modules chosen from the answers to the configurator's questions, and why. Kept so that what the client was told can be shown later.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | The selling organization (the bureau or company that made the proposal), not the prospect. |
| organization | → Organization |  |  |
| leadId | String |  | The bureau's own lead and proposal this blueprint is for (ThreeRoots sells through its own pipeline, not a company's sales module). |
| lead | → Lead |  |  |
| proposalId | String |  |  |
| proposal | → Proposal |  |  |
| prospectName | String | yes |  |
| planKey | String | yes |  |
| modules | Json | yes |  |
| answers | Json | yes |  |
| reasons | Json | yes |  |
| configured | Json |  | Everything the configurator computed (plan, add-ons, runner-up, notes, limits), as it was when saved. |
| quote | Json |  | The quote as it was given, with the price book version it used. A snapshot: a later price change never rewrites it. |
| status | String |  | DRAFT, SENT, ACCEPTED or DROPPED. |
| provisionedAt | DateTime |  | Set once, when the blueprint is applied to the client it became (its plan, add-ons and limits become that client's subscription). The client's id is kept as text: a blueprint is a record. |
| provisionedOrganizationId | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### EntitlementSwitch

One row per module that is not OFF. Changed only by platform staff, and not turned on while a company has no subscription.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| moduleKey | String | yes | (key) |
| mode | EntitlementMode | yes |  |
| updatedBy | String | yes |  |
| updatedAt | DateTime |  |  |

### EntitlementSwitchEvent

Every change to the switch: append-only at the database (a trigger refuses any update or delete). Module keys and modes only, nothing personal.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| moduleKey | String | yes |  |
| fromMode | EntitlementMode | yes |  |
| toMode | EntitlementMode | yes |  |
| reason | String | yes |  |
| byUserId | String |  |  |
| byName | String | yes |  |
| createdAt | DateTime |  |  |

### SoftwarePriceBook

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| currency | String |  | An ISO currency code from CURRENCIES in src/lib/money.ts. |
| effectiveFrom | DateTime | yes |  |
| minimumMonthly | Decimal |  | The least the whole monthly quote can be; 0 for none. |
| note | String |  |  |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| verifiedBy | String |  | Set by a second person; the database refuses the maker, and refuses any change to a version once this is set. |
| verifiedByUserId | String |  |  |
| verifiedAt | DateTime |  |  |
| lines | → SoftwarePriceLine[] |  |  |

### SoftwarePriceLine

One price in a version: per employee, per CRM user or flat, per month, by the way the catalogue charges the module (kept here so a later change in how a module is charged cannot silently reinterpret an old price).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| bookId | String | yes |  |
| book | → SoftwarePriceBook |  |  |
| moduleKey | String | yes |  |
| basis | String | yes | active_employee, crm_user or flat. |
| amount | Decimal | yes |  |

### PensionFundAdministrator

A pension fund administrator on a company's own list (Settings → Pension fund administrators). The company administrator and the HR manager keep it; an employee's `pfa` (still the name, as typed on payroll records and schedules) is chosen from it. Switching one off stops it being chosen for anyone new; the people who already have it keep it. The PenCom number is the regulator's licence number for the PFA, recorded for the company's reference.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| penComNumber | String |  |  |
| active | Boolean |  |  |
| createdBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### ShiftDefinition

A shift the company works (D3, slice 1): a code, a start and an end on the clock, an unpaid break and a night flag. Times are whole minutes from midnight (Lagos clock time as the company means it). A shift that ends at or before its start crosses midnight; the same time again is 24 hours. Describes a shift only: it never pays anyone. Retired, never deleted.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| code | String | yes |  |
| name | String | yes |  |
| startMinute | Int | yes |  |
| endMinute | Int | yes |  |
| unpaidBreakMinutes | Int |  |  |
| isNight | Boolean |  |  |
| active | Boolean |  |  |
| createdBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| rotationSlots | → RosterRotationSlot[] |  |  |
| rosterEntries | → RosterEntry[] |  |  |
| extraRosterEntries | → RosterEntry[] |  |  |
| rosterExceptions | → RosterException[] |  |  |
| rosterExceptionsOther | → RosterException[] |  |  |
| beatRequirements | → BeatShiftRequirement[] |  |  |
| pairingRules | → BeatPairingRule[] |  |  |

### RosterRotation

A repeating pattern of 1 to 8 weeks (D3, slice 2): for each weekday of each week, a shift or a day off. People are put on it from a chosen week of the cycle.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| cycleWeeks | Int | yes |  |
| createdBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| slots | → RosterRotationSlot[] |  |  |

### RosterRotationSlot

One cell of a rotation: week (0 to cycleWeeks - 1), weekday (0 = Monday to 6 = Sunday) and the shift worked, or none for a day off. A day with no row is a day off.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| rotationId | String | yes |  |
| rotation | → RosterRotation |  |  |
| week | Int | yes |  |
| weekday | Int | yes |  |
| shiftDefinitionId | String |  |  |
| shiftDefinition | → ShiftDefinition |  |  |

### Roster

A plan of who works which shift at one site over a range of dates. A plan only: it never pays anyone and never changes attendance, a deployment or a payroll.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| name | String | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| status | RosterStatus |  |  |
| publishedAt | DateTime |  |  |
| publishedBy | String |  |  |
| lockedAt | DateTime |  |  |
| lockedBy | String |  |  |
| createdBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| entries | → RosterEntry[] |  |  |
| exceptions | → RosterException[] |  |  |

### RosterEntry

One person on one date of a roster: a shift, or (no shift) a day off that was set on purpose. A person has at most one entry a day in a roster.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| rosterId | String | yes |  |
| roster | → Roster |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| date | DateTime | yes |  |
| shiftDefinitionId | String |  |  |
| shiftDefinition | → ShiftDefinition |  |  |
| extraShiftDefinitionId | String |  | A second shift on the same day (a 24-hour double), only through an approved roster exception. Never set without a first shift. |
| extraShiftDefinition | → ShiftDefinition |  |  |
| source | RosterEntrySource |  |  |
| createdAt | DateTime |  |  |

### RosterException

A swap, cover or 24-hour double on a roster (D3 follow-on). Asked for by one person and decided by someone else; only an approval changes the roster plan (never pay). The shifts are those at the time of the request; an approval is checked against the plan as it is then. warningsSeen holds the COUNTS of warnings before and after (never names), as the approver saw them.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| rosterId | String | yes |  |
| roster | → Roster |  |  |
| kind | RosterExceptionKind | yes |  |
| status | RosterExceptionStatus |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| date | DateTime | yes |  |
| otherEmployeeId | String |  |  |
| otherEmployee | → Employee |  |  |
| otherDate | DateTime |  |  |
| shiftDefinitionId | String | yes |  |
| shiftDefinition | → ShiftDefinition |  |  |
| otherShiftDefinitionId | String |  |  |
| otherShiftDefinition | → ShiftDefinition |  |  |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| requestedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| warningsSeen | Json |  |  |

### ContractPayBasis

How a contract's pay is divided over the month, as agreed with the client (docs/plans/paid-days-basis.md). Effective-dated from the first day of a pay month; PROPOSED by someone who manages clients and APPROVED by a second person (the payroll manager) before it counts. A contract with no approved row keeps the company's payroll rule, so nothing existing changes.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| basis | PaidDaysBasis | yes |  |
| excludePublicHolidays | Boolean |  | Working-days basis only: the confirmed public holidays are not working days (work on them is overtime). |
| workingDaysPerWeek | Int |  | Working-days basis only: 5 = Monday to Friday, 6 = Monday to Saturday, 7 = every day. Empty: the company's "working days per week" in the leave policy. |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| reason | String | yes |  |
| status | PayRateProposalStatus |  |  |
| proposedBy | String | yes |  |
| proposedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### PublicHoliday

A public holiday the company has entered (some are announced each year, so the dates are the company's data, never in the code).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| date | DateTime | yes |  |
| name | String | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| states | → PublicHolidayState[] |  | The states this holiday applies to; none = a national holiday, which applies everywhere (docs/plans/hourly-payroll-phase2-explain-back.md). |

### PublicHolidayState

A state a public holiday is limited to (the founder's rule H11, 2026-11-19: the state of the WORK LOCATION decides which holidays apply to an hour worked). A holiday with no rows here is national. Hourly pay reads this. A contract's paid-days basis considers only NATIONAL holidays (a holiday with no rows here), the founder's H17 of 2026-11-19.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| holidayId | String | yes |  |
| holiday | → PublicHoliday |  |  |
| state | String | yes | A proper state name from src/lib/nigeria-states.ts. |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### HourlyPaySetting

Whether a company pays anyone by the hour (hourly pay, phase 2 of docs/plans/hourly-payroll-assessment.md). OFF until a company administrator switches it on; with it OFF no hourly screen opens and no hourly service acts.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes | (unique) |
| organization | → Organization |  |  |
| enabled | Boolean |  |  |
| changedBy | String | yes |  |
| changedByUserId | String | yes |  |
| changedAt | DateTime |  |  |
| holidayRecoveryEnabled | Boolean |  | Recovery of an overpayment of holiday pay from later payrolls (piece C): OFF by default, changed only with a reason, by someone with the settings right. The regular pay run reads it (piece C2). |
| holidayRecoveryChangedBy | String |  |  |
| holidayRecoveryChangedByUserId | String |  |  |
| holidayRecoveryChangedAt | DateTime |  |  |
| holidayRecoveryReason | String |  |  |

### HourlyRate

An agreed hourly rate for the three classes of day, effective-dated and approved by a second person (the same maker and checker rule as a personal monthly gross). The scope says whom it is for, and the founder's precedence (H1, 2026-11-19) is: the employee's own rate, then the contract and job role, then the job role. A rate is never edited once decided: a change is a new row, and approval ends the previous one the day before. The pay run reads these (since phase 4).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| scope | HourlyRateScope | yes |  |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| contractId | String |  |  |
| contract | → Contract |  |  |
| categoryId | String |  |  |
| category | → EmployeeCategory |  |  |
| weekdayRate | Decimal | yes |  |
| weekendRate | Decimal | yes |  |
| holidayRate | Decimal | yes |  |
| effectiveFrom | DateTime | yes |  |
| effectiveTo | DateTime |  |  |
| reason | String | yes |  |
| status | PayRateProposalStatus |  |  |
| proposedBy | String | yes |  |
| proposedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### EmployeeCompensationType

How a person is paid from a date: monthly (every employee, until a row says otherwise) or by the hour. Proposed by one person and approved by another; the type on a day is the latest APPROVED row starting on or before it. The pay run reads it (since phase 4).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| type | CompensationType | yes |  |
| effectiveFrom | DateTime | yes |  |
| reason | String | yes |  |
| status | PayRateProposalStatus |  |  |
| proposedBy | String | yes |  |
| proposedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### TimeEntry

One shift of an hourly-paid person: a clock-in and a clock-out in Nigerian time (hourly pay, phase 3 of docs/plans/hourly-payroll-assessment.md). Captured by one person and APPROVED by another, never the capturer (the founder's H9, 2026-11-19); an entry with no clock-out stays a DRAFT and is never payable (H10); an approved entry is never edited, a CORRECTION entry replaces it and the original is kept as SUPERSEDED (H16). Approval stores the paid pieces by day and class (TimeEntrySegment) and the breaks (TimeEntryBreak, H5). Nothing in the pay run reads these yet (phase 4).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| contractId | String | yes |  |
| contract | → Contract |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| clockIn | DateTime | yes |  |
| clockOut | DateTime |  | Empty until the real clock-out is entered: such an entry is never payable. |
| status | TimeEntryStatus |  |  |
| correctsId | String |  | The approved entry this one corrects; approving the correction makes that entry SUPERSEDED. |
| corrects | → TimeEntry |  |  |
| corrections | → TimeEntry[] |  |  |
| reason | String |  | Why a correction was made (words, kept here and never in the audit log). |
| capturedBy | String | yes |  |
| capturedByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| completedBy | String |  | Who entered the real clock-out when it was missing (H10). Changing the times makes them as much a maker as the capturer, so they can never approve the entry either. |
| completedByUserId | String |  |  |
| submittedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| placeState | String |  | Set at approval: the state of the work location (the founder's H11) and whether the holiday list of every year the shift touches was confirmed, as they were then; and the minutes that are paid. |
| calendarConfirmed | Boolean |  |  |
| payableMinutes | Int |  |  |
| breaks | → TimeEntryBreak[] |  |  |
| segments | → TimeEntrySegment[] |  |  |

### TimeEntryBreak

A break taken inside an approved shift, as the times it was taken (so it comes off the right day). Never changed or deleted.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| entryId | String | yes |  |
| entry | → TimeEntry |  |  |
| startsAt | DateTime | yes |  |
| endsAt | DateTime | yes |  |

### TimeEntrySegment

The paid minutes of an approved shift on one day, with that day's class as it was at approval. A day with a break in it can have more than one row. Never changed or deleted: a correction supersedes the entry and writes new rows.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| entryId | String | yes |  |
| entry | → TimeEntry |  |  |
| date | DateTime | yes |  |
| dayClass | DayClass | yes |  |
| minutes | Int | yes |  |
| payPieces | → HourlyPayPiece[] |  |  |

### HourlyPayLine

How an hourly person's pay was made up (hourly pay, phase 4b of docs/plans/hourly-payroll-phase4-plan.md): one row for each class of day at each rate within each site's piece of pay, kept with the payroll record it belongs to. It records the hours, the rate AS USED and the amount, so a later change of rate can never alter a payroll that was already worked, and `entryIds` say which approved shifts the line came from. Written when the payroll is calculated and replaced when it is calculated again; like the record it is never changed once the payroll is locked.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| recordId | String | yes |  |
| record | → PayrollRecord |  |  |
| employeeId | String | yes |  |
| clientId | String |  |  |
| contractId | String |  |  |
| beatId | String |  |  |
| clientName | String |  | The client's and the site's names as they were when the payroll was calculated, kept so a payslip already made never changes when a client or a site is renamed. Null on a line made before they were kept: the payslip then shows the current names. |
| siteName | String |  |  |
| structureCode | String | yes | The code of the salary structure that split this site's gross (the established structure for the location). |
| dayClass | DayClass | yes |  |
| minutes | Int | yes |  |
| rateId | String |  | The HourlyRate row that applied (kept as an id, not a link: rates are history and never deleted). |
| rate | Decimal | yes |  |
| amount | Decimal | yes |  |
| entryIds | String[] |  | The approved time entries this line was worked from. |
| createdAt | DateTime |  |  |

### HourlyAllowanceLine

How an hourly person's extra pay was made up (hourly pay, H14): one row for each kind of extra pay within each site's piece of pay, kept with the payroll record it belongs to. For the leave percentage it records the pay for hours worked the percentage was worked on (`baseAmount`), the percentage AS USED and the amount; for the day-based kinds (later pieces) the minutes, the rate and the amount. So a later change of the setting can never alter a payroll already worked. Written when the payroll is calculated and replaced when it is calculated again; like the record it is never changed once the payroll is locked.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| recordId | String | yes |  |
| record | → PayrollRecord |  |  |
| employeeId | String | yes |  |
| kind | HourlyAllowanceKind | yes |  |
| clientId | String |  |  |
| contractId | String |  |  |
| beatId | String |  |  |
| clientName | String |  | The client's and the site's names as they were when the payroll was calculated (see HourlyPayLine). Null on a line made before they were kept. |
| siteName | String |  |  |
| structureCode | String | yes | The code of the salary structure that split this site's gross, this extra pay included. |
| baseAmount | Decimal |  | LEAVE_PERCENT: the pay for hours worked (after the service period) the percentage was worked on. Null for the day-based kinds. |
| pct | Decimal |  | LEAVE_PERCENT: the percentage used. Null for the day-based kinds. |
| breakdown | Json |  | The day-based kinds on the gross-earnings basis: how the average was worked out (the window, the gross earnings in it, the days worked, the daily average, the kinds of day counted), kept for audit. Null on the hours-at-weekday-rate basis and for leave pay. |
| leaveBasis | HourlyLeaveBasis |  | LEAVE_PERCENT: what the percentage was taken of when it was worked out: BASIC (the base above is the Basic part of the eligible pay) or null (a line made before the founder's decision: the base above is all the eligible pay). Null for the day-based kinds. |
| minutes | Int |  | The day-based kinds: the minutes paid and the hourly rate used. Null for LEAVE_PERCENT. |
| rate | Decimal |  |  |
| dates | String[] |  | The day-based kinds: the days paid (YYYY-MM-DD), so a later (supplementary) payroll never pays the same day twice. Empty for LEAVE_PERCENT. |
| amount | Decimal | yes |  |
| createdAt | DateTime |  |  |

### HourlyPayPiece

Which approved pieces of shifts a payroll has dealt with (hourly pay, phase 4c, the founder's H22). A regular payroll marks every piece it pays; a supplementary payroll pays only the pieces no payroll has paid, and sets the pieces of shifts replaced by a later correction against what the correction owes. Replaced with the record when the payroll is calculated again.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| recordId | String |  | The person's payroll record the piece was paid on; none when the piece was only settled (a correction that nets to nothing or to an overpayment pays no one, so there is no record to put it on). |
| record | → PayrollRecord |  |  |
| employeeId | String | yes |  |
| segmentId | String | yes |  |
| segment | → TimeEntrySegment |  |  |
| kind | HourlyPieceKind | yes |  |
| createdAt | DateTime |  |  |

### HolidayCalendarYear

The company's confirmation that its list of public holidays for a year is complete and right. A contract that excludes public holidays cannot be paid cleanly for a month in an unconfirmed year.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| year | Int | yes |  |
| confirmedBy | String | yes |  |
| confirmedByUserId | String | yes |  |
| confirmedAt | DateTime |  |  |

### PerformanceFeedback

A short, dated note about an employee from their reporting manager or HR. The employee always sees it (no private notes about performance) and may reply once. Never edited: a mistake is voided with a reason, and kept. It changes no pay, status, discipline or appraisal score.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| authorUserId | String | yes |  |
| authorName | String | yes |  |
| authorEmployeeId | String |  |  |
| kind | FeedbackKind | yes |  |
| body | String | yes |  |
| relatesOn | DateTime | yes | The day the feedback is about (not in the future). |
| employeeReply | String |  |  |
| employeeReplyAt | DateTime |  |  |
| voidedAt | DateTime |  |  |
| voidedByUserId | String |  |  |
| voidedBy | String |  |  |
| voidReason | String |  |  |
| createdAt | DateTime |  |  |

### PerformanceImprovementPlan

A structured plan to bring an employee's performance up to the standard (capability, not conduct: it is not a sanction and changes no pay or status). Drafted by HR, started by a second person, reviewed at milestones, and closed with an outcome that a second person approves. At most one open plan per employee (checked in the service).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| appraisalId | String |  | The appraisal this plan was started from, if any (a plan is never started automatically by an appraisal). |
| appraisal | → Appraisal |  |  |
| status | PipStatus |  |  |
| concerns | String | yes |  |
| startDate | DateTime | yes |  |
| endDate | DateTime | yes |  |
| originalEndDate | DateTime | yes |  |
| extensionsUsed | Int |  |  |
| ownerUserId | String | yes |  |
| ownerName | String | yes |  |
| draftedByUserId | String | yes |  |
| draftedBy | String | yes |  |
| submittedAt | DateTime |  |  |
| activatedAt | DateTime |  |  |
| activatedByUserId | String |  |  |
| activatedBy | String |  |  |
| activationNote | String |  |  |
| returnNote | String |  |  |
| nextReviewDue | DateTime |  |  |
| proposedOutcome | PipOutcome |  |  |
| proposedEndDate | DateTime |  |  |
| proposedNote | String |  |  |
| proposedByUserId | String |  |  |
| proposedBy | String |  |  |
| proposedAt | DateTime |  |  |
| outcome | PipOutcome |  |  |
| outcomeNote | String |  |  |
| outcomeApprovedByUserId | String |  |  |
| outcomeApprovedBy | String |  |  |
| closedAt | DateTime |  |  |
| withdrawnAt | DateTime |  |  |
| withdrawnBy | String |  |  |
| withdrawReason | String |  |  |
| acknowledgedAt | DateTime |  |  |
| employeeAgreed | Boolean |  |  |
| employeeResponse | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| objectives | → PipObjective[] |  |  |
| reviews | → PipReview[] |  |  |

### PipObjective

One thing the employee is to put right: the gap, the measurable target, the support the company gives, and when.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| planId | String | yes |  |
| plan | → PerformanceImprovementPlan |  |  |
| sortOrder | Int |  |  |
| gap | String | yes |  |
| target | String | yes |  |
| support | String |  |  |
| dueDate | DateTime | yes |  |
| createdAt | DateTime |  |  |
| assessments | → PipReviewAssessment[] |  |  |

### PipReview

A review at a milestone. Append-only: once recorded it is never edited (the employee may add one comment of their own).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| planId | String | yes |  |
| plan | → PerformanceImprovementPlan |  |  |
| reviewedOn | DateTime | yes |  |
| summary | String | yes |  |
| recordedByUserId | String | yes |  |
| recordedBy | String | yes |  |
| employeeComment | String |  |  |
| employeeCommentAt | DateTime |  |  |
| createdAt | DateTime |  |  |
| assessments | → PipReviewAssessment[] |  |  |

### PipReviewAssessment

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| reviewId | String | yes |  |
| review | → PipReview |  |  |
| objectiveId | String | yes |  |
| objective | → PipObjective |  |  |
| result | PipObjectiveResult | yes |  |
| note | String |  |  |

### ProbationDecision

One probation decision (confirm, extend or fail), append-only: who, when, why, and a snapshot of the probation appraisal that supported it. The contract keeps its current outcome (probationOutcome) exactly as before; this is the history behind it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| contractId | String | yes |  |
| contract | → EmploymentContract |  |  |
| decision | ProbationOutcome | yes |  |
| decidedByUserId | String | yes |  |
| decidedBy | String | yes |  |
| decidedAt | DateTime |  |  |
| note | String |  |  |
| extensionMonths | Int |  | Confirm: months not used. Extend: the months added. |
| effectiveDate | DateTime |  | Confirm: the date the permanent contract starts. Extend: the new probation end date. Fail: none. |
| appraisalId | String |  | The signed-off probation appraisal behind the decision, as it stood then (no foreign key: a snapshot). |
| appraisalScore | Int |  | Its overall score in hundredths (3.80 = 380). |
| appraisalRecommendation | AppraisalRecommendation |  |  |
| againstRecommendation | Boolean |  | The decision went against that recommendation (and so carried the fuller reason). |
| informedAt | DateTime |  | When HR told the employee: only then does the employee see a line about it. |
| informedBy | String |  |  |
| reviewId | String |  | The review (recommendation, HR review) this decision completed, when the workflow is on. (unique) |
| review | → ProbationReview |  |  |

### ProbationReview

One round of the probation workflow: the manager's recommendation, HR's review, the decision, the feedback the employee receives and their one response. Each step fills its own fields once and is never overwritten; a returned recommendation stays as it was and a new round is a new row.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| contractId | String | yes |  |
| contract | → EmploymentContract |  |  |
| round | Int | yes |  |
| status | ProbationReviewStatus |  |  |
| recommendation | ProbationRecommendation | yes |  |
| recommendedMonths | Int |  | For Extend: the months proposed. |
| recommendationNote | String | yes |  |
| recommendedByUserId | String | yes |  |
| recommendedBy | String | yes |  |
| recommendedAt | DateTime |  |  |
| recordedByHr | Boolean |  | HR recorded it because the employee has no reporting manager. |
| reviewNote | String |  |  |
| reviewedByUserId | String |  |  |
| reviewedBy | String |  |  |
| reviewedAt | DateTime |  |  |
| appraisalSignedOff | Boolean |  | What the policy checks showed when HR reviewed it (null = not applicable or not reviewed yet). |
| minScoreMet | Boolean |  |  |
| withinMaxMonths | Boolean |  |  |
| decision | → ProbationDecision |  |  |
| decidedAt | DateTime |  |  |
| decidedAgainstRecommendation | Boolean |  | The decision was not the one the manager recommended (and so carried the fuller reason). |
| feedbackText | String |  | The statement the employee receives (separate from the internal reason). |
| feedbackByUserId | String |  |  |
| feedbackAt | DateTime |  |  |
| responseAgreed | Boolean |  |  |
| responseText | String |  |  |
| respondedAt | DateTime |  |  |
| responseReadByUserId | String |  | The decider recorded that they read the response. |
| responseReadBy | String |  |  |
| responseReadAt | DateTime |  |  |

### ProbationReconsideration

A reconsideration of a FAILED probation (never automatic): the supervisor's justification and measurable expectations, HR's review, the designated authority's decision, and the formal statement to the employee, after which the probation is extended. The failed decision itself is never edited. Every step fills its own fields once. The words are cleared when a former employee is erased.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| contractId | String | yes |  |
| contract | → EmploymentContract |  |  |
| failedDecisionId | String | yes | The failed decision this reconsiders (an id kept as a snapshot). |
| status | ReconsiderationStatus |  |  |
| justification | String | yes | Free text about a person: cleared on erasure. |
| proposedMonths | Int | yes |  |
| requestedByUserId | String | yes |  |
| requestedBy | String | yes |  |
| requestedAt | DateTime |  |  |
| recordedByHr | Boolean |  | HR recorded the request because the employee has no reporting manager. |
| hrNote | String |  |  |
| hrByUserId | String |  |  |
| hrBy | String |  |  |
| hrAt | DateTime |  |  |
| approvedMonths | Int |  |  |
| decisionNote | String |  |  |
| decidedByUserId | String |  |  |
| decidedBy | String |  |  |
| decidedAt | DateTime |  |  |
| withdrawnByUserId | String |  |  |
| withdrawnBy | String |  |  |
| withdrawnAt | DateTime |  |  |
| withdrawReason | String |  |  |
| statement | String |  | The statement the employee was given (facts only, generated), and who recorded that they were told. |
| communicatedByUserId | String |  |  |
| communicatedBy | String |  |  |
| communicatedAt | DateTime |  |  |
| newEndDate | DateTime |  | The revised probation end date once it took effect, and the extension decision that records it. |
| extensionDecisionId | String |  | (unique) |
| responseAgreed | Boolean |  | The employee's one response. |
| responseText | String |  |  |
| respondedAt | DateTime |  |  |
| expectations | → ProbationExpectation[] |  |  |

### ProbationExpectation

One measurable expectation of a reconsidered probation: what is measured, the target and the day it is reviewed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| reconsiderationId | String | yes |  |
| reconsideration | → ProbationReconsideration |  |  |
| sortOrder | Int | yes |  |
| measure | String | yes | Free text: cleared on erasure. |
| target | String | yes |  |
| reviewOn | DateTime | yes |  |

### ProbationDecider

A user the Company Administrator designated to make final probation decisions (for example a department head), optionally for one department. The Company Administrator and platform staff may always decide. Live until revoked.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| departmentId | String |  |  |
| department | → Department |  |  |
| reason | String | yes |  |
| grantedByUserId | String | yes |  |
| grantedBy | String | yes |  |
| grantedAt | DateTime |  |  |
| revokedAt | DateTime |  |  |
| revokedByUserId | String |  |  |
| revokedBy | String |  |  |
| revokeReason | String |  |  |

### TrainingProgramme

A course the company runs or buys. Its name is the course name a certificate carries, so attending a session of it satisfies a required course of the same name.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| provider | String |  |  |
| validityMonths | Int |  | How long the certificate stays valid, in months (null = it does not expire). |
| active | Boolean |  |  |
| evaluateEffectiveness | Boolean |  | HR marks the programmes worth asking the manager about effectiveness (stage 3 of the training evaluation); off by default so a short briefing does not burden managers. |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| sessions | → TrainingSession[] |  |  |

### TrainingSession

A dated occurrence of a programme, with seats (a hard limit; no waiting list).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| programmeId | String | yes |  |
| programme | → TrainingProgramme |  |  |
| sessionDate | DateTime | yes |  |
| startTime | String |  |  |
| venue | String |  |  |
| trainer | String |  |  |
| seats | Int | yes |  |
| status | TrainingSessionStatus |  |  |
| completedAt | DateTime |  |  |
| cancelledAt | DateTime |  |  |
| cancelledReason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| enrolments | → TrainingEnrolment[] |  |  |
| costLines | → TrainingCostLine[] |  |  |

### TrainingCostLine

What a training session cost, in naira and kobo. A RECORD kept by HR: it posts nothing to the accounts and moves no money. A correction is a new negative line that reverses an old one (never an edit), so the history is kept. Only APPROVED lines count in the spend; a line at or above the company's approval threshold waits for a second person.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| sessionId | String | yes |  |
| session | → TrainingSession |  |  |
| kind | TrainingCostKind | yes |  |
| amount | Decimal | yes | Naira, two decimals. Negative for a reversal. Money is only ever calculated in whole kobo (src/lib/money-exact.ts). |
| description | String | yes |  |
| invoiceReference | String |  | A text reference to the invoice, if any. There is no link to payables on purpose. |
| reversesId | String |  | The line this one reverses (each line can be reversed once). (unique) |
| reverses | → TrainingCostLine |  |  |
| reversal | → TrainingCostLine |  |  |
| status | TrainingCostStatus |  |  |
| recordedById | String | yes |  |
| recordedBy | String | yes |  |
| recordedAt | DateTime |  |  |
| decidedById | String |  |  |
| decidedBy | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### TrainingBudget

The year's training budget: one for the company (no department) and, optionally, one per department.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| year | Int | yes |  |
| departmentId | String |  |  |
| department | → Department |  |  |
| amount | Decimal | yes |  |
| setBy | String | yes |  |
| updatedAt | DateTime |  |  |

### TrainingEnrolment

One person in one session, and whether they attended. Marking Attended creates the certificate record (EmployeeTraining.enrolmentId).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| sessionId | String | yes |  |
| session | → TrainingSession |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| status | TrainingAttendance |  |  |
| absenceReason | String |  |  |
| enrolledBy | String | yes |  |
| markedBy | String |  |  |
| markedAt | DateTime |  |  |
| createdAt | DateTime |  |  |
| certificate | → EmployeeTraining |  |  |
| evaluations | → TrainingEvaluation[] |  |  |
| effectiveness | → TrainingEffectiveness |  |  |

### TrainingNeed

A person who needs a course: from a compliance gap, an appraisal recommendation, a request or anything else. Added by HR, never automatically.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| courseName | String | yes |  |
| source | TrainingNeedSource | yes |  |
| note | String |  |  |
| priority | TrainingPriority |  |  |
| dueBy | DateTime |  |  |
| status | TrainingNeedStatus |  |  |
| appraisalId | String |  | The appraisal it came from, if any (no foreign key: a reference only). |
| droppedReason | String |  |  |
| metAt | DateTime |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| request | → TrainingRequest |  | The manager's request this need came from, if it did. |

### RecognitionAwardType

A kind of award the company gives (Employee of the month, Safety star, 5 years' service). The company starts with none. Handles no money.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| description | String |  |  |
| longServiceYears | Int |  | For a long-service award: the years it marks (a prompt for HR; never awarded automatically). |
| mayAnnounce | Boolean |  | Whether an approved award of this kind may appear on the recognition board, if the recipient agrees. |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| awards | → RecognitionAward[] |  |  |

### RecognitionAward

A nomination and, once a second person approves it, an award. Never edited: a mistake is a withdrawal with a reason.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| typeId | String | yes |  |
| type | → RecognitionAwardType |  |  |
| citation | String | yes |  |
| status | RecognitionStatus |  |  |
| nominatedByUserId | String | yes |  |
| nominatedBy | String | yes |  |
| nominatedAt | DateTime |  |  |
| decidedByUserId | String |  |  |
| decidedBy | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  | The reason for a rejection. |
| awardedOn | DateTime |  |  |
| withdrawnByUserId | String |  |  |
| withdrawnBy | String |  |  |
| withdrawnAt | DateTime |  |  |
| withdrawReason | String |  |  |
| announceAgreed | Boolean |  | The recipient's answer to being shown on the recognition board (null = not asked or not answered). |
| announceAnsweredAt | DateTime |  |  |

### CareerPath

A move the company says one role (employee category) can lead to, with what it asks first. Guidance only: it warns, it never blocks a proposal.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| fromCategoryId | String | yes |  |
| fromCategory | → EmployeeCategory |  |  |
| toCategoryId | String | yes |  |
| toCategory | → EmployeeCategory |  |  |
| minMonths | Int |  | Months of service in the current role the company asks for (null = none asked). |
| requiredCourse | String |  | A course (by its training-requirement name) the company asks for (null = none asked). |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### PromotionProposal

A proposal that an employee moves to another role (category), and the decision on it. A record of a decision only: approving it changes no category, pay or payroll figure.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| fromCategoryId | String | yes |  |
| fromCategory | → EmployeeCategory |  |  |
| toCategoryId | String | yes |  |
| toCategory | → EmployeeCategory |  |  |
| reason | String | yes |  |
| intendedOn | DateTime | yes |  |
| status | PromotionStatus |  |  |
| warnings | String[] |  | The warning codes that applied when it was proposed (never text). |
| proposedByUserId | String | yes |  |
| proposedBy | String | yes |  |
| proposedAt | DateTime |  |  |
| decidedByUserId | String |  |  |
| decidedBy | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  | The reason for a decline, or for approving despite a warning. |
| withdrawnByUserId | String |  |  |
| withdrawnBy | String |  |  |
| withdrawnAt | DateTime |  |  |
| withdrawReason | String |  |  |
| appliedByUserId | String |  |  |
| appliedBy | String |  |  |
| appliedAt | DateTime |  |  |
| candidateId | String |  | Set when the proposal was started from an internal applicant's candidate record (recruitment slice B, part 2); empty for every other promotion. |
| candidate | → Candidate |  |  |

### SuccessionRole

A critical role (an employee category) the HR administrator keeps successors for. Read only by the HR administrator.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| candidates | → SuccessionCandidate[] |  |  |

### SuccessionCandidate

One named successor for a critical role, with how ready they are. Kept by a person; nothing is scored or suggested.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| roleId | String | yes |  |
| role | → SuccessionRole |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| readiness | SuccessionReadiness | yes |  |
| reason | String |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |
| status | SuccessionStatus |  | A new nomination is PROPOSED until a different holder of the succession function approves it, and counts only once APPROVED. Every row before this rule is APPROVED. |
| proposedByUserId | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| singleHolder | Boolean |  | Approved by the person who proposed it, being the only holder (flagged, with the reason kept). |
| singleReason | String |  |  |

### TrainingEffectiveness

The manager's effectiveness answer for one attended enrolment, a company-set number of days after the session, only for a programme HR has marked. It is about the outcome of the training, never a score on the person: it changes no pay, skill, appraisal or promotion. HR sees only the spread per programme from five answers; the employee reads their own.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| enrolmentId | String | yes | (unique) |
| enrolment | → TrainingEnrolment |  |  |
| outcome | TrainingEffectivenessOutcome | yes |  |
| comment | String |  |  |
| byUserId | String | yes |  |
| byName | String | yes |  |
| createdAt | DateTime |  |  |

### TrainingRequest

A manager's request for a course for one of their direct reports (HR for anyone). HR decides; accepting only adds a training need.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| courseName | String | yes |  |
| reason | String | yes |  |
| status | TrainingRequestStatus |  |  |
| requestedByUserId | String | yes |  |
| requestedBy | String | yes |  |
| requestedAt | DateTime |  |  |
| decidedByUserId | String |  |  |
| decidedBy | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  | The reason for a decline. |
| withdrawReason | String |  |  |
| needId | String |  | The training need an accepted request created. (unique) |
| need | → TrainingNeed |  |  |

### TrainingEvaluation

One answer about a course that was attended: the participant's (was it useful?) or the manager's (was it applied on the job?). Changes nothing about the person.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| enrolmentId | String | yes |  |
| enrolment | → TrainingEnrolment |  |  |
| kind | TrainingEvaluationKind | yes |  |
| rating | Int | yes |  |
| contentRating | Int |  | Stage 1 of the training evaluation: the participant's other three ratings (1 to 5), null on an answer given before they were asked. The existing `rating` is the relevance question and keeps its meaning. |
| facilitatorRating | Int |  |  |
| deliveryRating | Int |  |  |
| comment | String |  |  |
| byUserId | String | yes |  |
| byName | String | yes |  |
| createdAt | DateTime |  |  |

### Skill

A skill the company cares about (Shift supervision, First aid response). The company starts with none. Linked to the courses that build it by course name.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| name | String | yes |  |
| description | String |  |  |
| courses | String[] |  | The courses that build this skill, by course name (matched the way training compliance matches course names). |
| active | Boolean |  |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| roleSkills | → RoleSkill[] |  |  |
| assessments | → SkillAssessment[] |  |  |

### RoleSkill

The level of a skill a role (employee category) needs, 1 (Aware) to 4 (Expert).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| skillId | String | yes |  |
| skill | → Skill |  |  |
| requiredLevel | Int | yes |  |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |

### SkillAssessment

One assessment of one person's level of one skill. Append-only: the current level is the latest; a correction is a new assessment. The employee reads all of it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| skillId | String | yes |  |
| skill | → Skill |  |  |
| level | Int | yes |  |
| comment | String |  |  |
| assessedOn | DateTime | yes |  |
| assessedByUserId | String | yes |  |
| assessedBy | String | yes |  |
| createdAt | DateTime |  |  |

### Survey

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| title | String | yes |  |
| intro | String |  |  |
| categoryId | String |  | The audience: everyone when both are null, otherwise one role or one department. |
| departmentId | String |  |  |
| breakdownBy | SurveyBreakdown |  | The one breakdown the results show (and the one group label stored on an answer). Chosen by HR when the survey is created; a survey made before the choice existed shows the role. |
| opensOn | DateTime | yes |  |
| closesOn | DateTime | yes |  |
| status | SurveyStatus |  |  |
| invitedCount | Int |  | Employees invited when it was opened. |
| closedAt | DateTime |  |  |
| followUp | String |  | What the company is doing about the results; every invited employee can read it. |
| rawDeletedAt | DateTime |  | When the raw answers were deleted (the anonymised results are kept in SurveyAggregate). |
| answersRewrittenAt | DateTime |  | When the closed survey's access-code rows and answers were rewritten together, so that the database's transaction numbers no longer pair a person with their answers. Empty until then. |
| createdBy | String | yes |  |
| createdAt | DateTime |  |  |
| questions | → SurveyQuestion[] |  |  |
| codes | → SurveyAccessCode[] |  |  |
| sessions | → SurveyKioskSession[] |  |  |
| aggregate | → SurveyAggregate |  |  |
| actions | → SurveyAction[] |  |  |

### SurveyQuestion

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| surveyId | String | yes |  |
| survey | → Survey |  |  |
| position | Int | yes |  |
| kind | SurveyQuestionKind | yes |  |
| text | String | yes |  |
| answers | → SurveyAnswer[] |  |  |

### SurveyAccessCode

One invited employee's single-use access code (stored only as a hash). It is the participation record: HR sees counts of used and unused, never which.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| surveyId | String | yes |  |
| survey | → Survey |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| categoryId | String |  | The group the person belonged to when invited (for a breakdown, shown only when safe). |
| departmentId | String |  |  |
| stateCode | String |  | The state of residence and the deployed client site when invited (for the state and site breakdowns, shown only when safe). |
| siteId | String |  |  |
| codeHash | String | yes | (unique) |
| status | SurveyCodeStatus |  |  |
| usedOn | DateTime |  | The day it was used (a day only). |
| createdAt | DateTime |  |  |

### SurveyResponse

One submitted survey. NO person, NO user, NO time: only the survey and the group labels used for a breakdown. The id is a random UUID. A group label (role or department) is stored ONLY when that group had ten or more people invited; otherwise it is empty, so a person in a small group cannot be matched to their answer (answers stored before 2026-11-16 may still carry one).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| surveyId | String | yes |  |
| categoryId | String |  |  |
| departmentId | String |  |  |
| stateCode | String |  | Like the role and department, stored ONLY for the survey's one chosen breakdown, and only when the group had ten or more people invited. |
| siteId | String |  |  |
| answers | → SurveyAnswer[] |  |  |

### SurveyAnswer

One answer. No time, a random id. A comment HR hides (for example one that names a person) stays out of the results.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| responseId | String | yes |  |
| response | → SurveyResponse |  |  |
| questionId | String | yes |  |
| question | → SurveyQuestion |  |  |
| value | Int |  |  |
| comment | String |  |  |
| hidden | Boolean |  |  |
| hiddenReason | String |  |  |

### SurveyKioskSession

A record that an authorised HR representative ran an assisted session: the survey, the day and the device. Never who took part.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| surveyId | String | yes |  |
| survey | → Survey |  |  |
| day | DateTime | yes |  |
| deviceLabel | String | yes |  |
| startedByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### SurveyAction

What management is doing about a survey's results (HR analytics A2): a title, an owner, a due day and a status. It never points at an answer, a comment or a person who answered. Read and managed by people who may manage surveys; employees do not see it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| surveyId | String | yes |  |
| survey | → Survey |  |  |
| title | String | yes |  |
| ownerName | String | yes | A person's name and user id; the audit log keeps only the ids. |
| ownerUserId | String | yes |  |
| dueOn | DateTime | yes |  |
| status | SurveyActionStatus |  |  |
| outcome | String |  | What happened, or why it stopped. Required once the action is done or dropped. |
| createdBy | String | yes |  |
| createdByUserId | String | yes |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### SurveyAggregate

The anonymised results kept after the raw answers are deleted.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| surveyId | String | yes | (unique) |
| survey | → Survey |  |  |
| summary | Json | yes |  |
| createdAt | DateTime |  |  |

### UserFunctionGrant

One of four fixed HR functions granted to a Delegated HR Officer by the Company Administrator. Live until revoked or past its end date.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| function | HrFunction | yes |  |
| reason | String | yes | Why it was granted (kept; never shown outside Settings > HR officers). |
| grantedByUserId | String | yes |  |
| grantedBy | String | yes |  |
| grantedAt | DateTime |  |  |
| endsOn | DateTime |  | The last day it counts (null = no end). |
| revokedAt | DateTime |  |  |
| revokedByUserId | String |  |  |
| revokedBy | String |  |  |
| revokeReason | String |  |  |

### RetentionRule

How long one category of record is kept, counted from what, and what happens then. The founder’s proposed defaults are loaded UNVERIFIED (verifiedOn null) until the legal adviser has seen them; changing a rule clears its verification. A company has at most one rule per category.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| category | RetentionCategory | yes |  |
| periodMonths | Int | yes |  |
| trigger | RetentionTrigger | yes |  |
| action | RetentionAction | yes |  |
| note | String |  | Why this is the rule, in a line (for the legal adviser). |
| verifiedOn | DateTime |  | "Legal adviser verified on and by": the day, and the adviser’s name as given (not a user of the system). |
| verifiedBy | String |  |  |
| verifiedNote | String |  |  |
| updatedByUserId | String |  | The user who recorded the verification, or last changed the rule. |
| updatedBy | String |  |  |
| updatedAt | DateTime |  |  |

### RetentionHold

A legal hold: deletion is suspended for one person, one category of record, or the whole company, with a reason and a day to review it. Any HR administrator may place one; only the Company Administrator may release it. The deletions that exist check for a live hold before they run.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| scope | RetentionHoldScope | yes |  |
| employeeId | String |  |  |
| employee | → Employee |  |  |
| category | RetentionCategory |  |  |
| reason | String | yes |  |
| reviewOn | DateTime | yes |  |
| placedByUserId | String | yes |  |
| placedBy | String | yes |  |
| placedAt | DateTime |  |  |
| releasedAt | DateTime |  |  |
| releasedByUserId | String |  |  |
| releasedBy | String |  |  |
| releaseReason | String |  |  |

### RetentionRun

One retention run for one kind of record: HR proposes it, a different person (the Company Administrator) confirms it, and confirming clears the WORDS of the records past their period and keeps the shape. It records the rule as it stood, who proposed and who confirmed, the written acceptance where the rule was unverified, and what was done. Counts and ids only: no name and no record text.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| category | RetentionCategory | yes |  |
| status | RetentionRunStatus |  |  |
| periodMonths | Int | yes | The rule as it stood when proposed: confirming checks it has not changed since. |
| trigger | RetentionTrigger | yes |  |
| action | RetentionAction | yes |  |
| ruleVerified | Boolean |  |  |
| itemCount | Int | yes | What the proposal covered, and what it left out (held by a legal hold, or someone with a case or a data request still open). |
| skippedHeld | Int |  |  |
| skippedOpen | Int |  |  |
| proposedAt | DateTime |  |  |
| proposedByUserId | String | yes |  |
| proposedBy | String | yes |  |
| decidedAt | DateTime |  |  |
| decidedByUserId | String |  |  |
| decidedBy | String |  |  |
| decisionNote | String |  | The confirmer's note, or the reason a run was turned down. Where the rule was unverified or the confirmer was the only holder it is the written acceptance or reason (at least 20 characters). |
| acceptedUnverified | Boolean |  |  |
| singleHolder | Boolean |  |  |
| clearedItems | Int |  | What confirming did: how many items were cleared, how many were left out because a hold or an open case appeared since the proposal, and the records touched by kind. |
| skippedAtConfirm | Int |  |  |
| summary | Json |  |  |
| items | → RetentionRunItem[] |  |  |

### RetentionRunItem

What one run covered, one row per person (or per record): the ledger that stops a second run redoing the same items and keeps them out of the "what is due" count once cleared.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → RetentionRun |  |  |
| category | RetentionCategory | yes |  |
| subjectId | String | yes | The person (employee id) or, for a welfare case or a succession entry counted per record, the record id. |
| employeeId | String |  |  |
| clearedAt | DateTime |  |  |
| skippedReason | String |  |  |

### PayrollPolicy

One of the seven policies P1 to P7 of docs/legal-review/hourly-payroll-policies-review.md. Kept for the company that owns the register: a bureau's own organization, and for a bureau's client the bureau (the same pattern as the statutory rule library).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| ref | String | yes | P1 to P7. |
| name | String | yes |  |
| category | String | yes |  |
| createdAt | DateTime |  |  |
| reviews | → PolicyReview[] |  |  |

### PolicyReview

One review record of a policy. Never edited: a new review is a new row, and a policy's status is its latest row. The first row of every policy is the OUTSTANDING one the software makes; every other row is entered by a person who has been granted the right, from the adviser's written advice, with evidence.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| policyId | String | yes |  |
| policy | → PayrollPolicy |  |  |
| outcome | PolicyReviewOutcome |  |  |
| reviewerName | String |  |  |
| reviewerFirm | String |  |  |
| reviewerCapacity | String |  |  |
| submittedOn | DateTime |  |  |
| reviewedOn | DateTime |  |  |
| approvedWording | String |  |  |
| requiredAmendments | String |  |  |
| approvedValues | Json |  | The VALUES this review approved, for a policy that is a setting (piece G3): { settingName: value }, entered by the recorder from the adviser's advice, never by the software. Null for a policy with no setting, for a conflict, and for a review recorded before values were kept (such a review does not open the activation gate). |
| enteredBy | String |  | Who entered the record (a person with the right; never the software). |
| enteredByUserId | String |  |  |
| createdAt | DateTime |  |  |
| evidence | → PolicyReviewEvidence[] |  |  |
| founderDecision | → FounderPolicyDecision |  |  |

### PolicyReviewEvidence

A reference to the advice or document a review rests on. The document itself is kept by whoever holds it; a later piece can attach the file.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| reviewId | String | yes |  |
| review | → PolicyReview |  |  |
| title | String | yes |  |
| reference | String | yes |  |
| description | String |  |  |
| addedBy | String | yes |  |
| addedByUserId | String | yes |  |
| createdAt | DateTime |  |  |

### FounderPolicyDecision

The founder's response to a CONFLICT: amend the policy or accept a documented difference. It is not an approval of the policy.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| reviewId | String | yes | (unique) |
| review | → PolicyReview |  |  |
| kind | FounderDecisionKind | yes |  |
| decision | String | yes |  |
| supportingReference | String | yes |  |
| decidedBy | String | yes |  |
| decidedByUserId | String | yes |  |
| decidedAt | DateTime |  |  |

### UserPolicyGrant

Who may record a review (granted by the founder to a named person, with a reason, for a time; revoked rather than deleted).

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| capability | PolicyCapability | yes |  |
| reason | String | yes |  |
| grantedByUserId | String | yes |  |
| grantedBy | String | yes |  |
| grantedAt | DateTime |  |  |
| endsOn | DateTime |  | The last day it counts (null = no end). |
| revokedAt | DateTime |  |  |
| revokedByUserId | String |  |  |
| revokedBy | String |  |  |

### PolicyActivation

Every attempt to switch hourly pay or the recovery ON in a production company, whatever came of it (piece G2): who asked and why, what the gate said (the policies and their statuses, ids and words of the gate only), who approved or declined and why. The switch itself is made ONLY when a second person approves a request while the gate is open. A row is never deleted; a decision is written once.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| kind | ActivationKind | yes |  |
| status | ActivationStatus |  |  |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| requestedAt | DateTime |  |  |
| gateAtRequest | Json | yes | The gate as it stood when the request was made: [{ ref, status, open }]. |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionReason | String |  |  |
| gateAtDecision | Json |  | The gate as it stood when it was decided (or refused): [{ ref, status, open }]. |

### ClientRosterRule

D3 slice 3a: a client's own limits for the roster warnings. A blank (null) value means the default (60 hours a week, 8 hours of rest). Warnings only: nothing is blocked or paid.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| clientId | String | yes | (unique) |
| client | → Client |  |  |
| weeklyHoursCap | Int |  |  |
| minRestHours | Int |  |  |
| updatedBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### BeatShiftRequirement

What a site needs (D3, slice 3b): how many people on a shift on a weekday (0 = Monday ... 6 = Sunday). Only counts above zero are stored. Feeds coverage warnings on rosters; it never pays or blocks anything.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| shiftDefinitionId | String | yes |  |
| shiftDefinition | → ShiftDefinition |  |  |
| weekday | Int | yes |  |
| requiredCount | Int | yes |  |
| updatedBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### BeatPairingRule

Who must be together on a shift (D3, slice 3c): IF a person with a characteristic (attribute + attributeValue: MALE or FEMALE for GENDER, an employee category id for CATEGORY) is planned on the shift at the site, THEN the same shift that day must have at least minOthers other people, optionally of a second kind (otherAttribute + otherValue). shiftDefinitionId null = any shift. Feeds pairing warnings on rosters; it never pays or blocks anything.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| shiftDefinitionId | String |  |  |
| shiftDefinition | → ShiftDefinition |  |  |
| label | String | yes |  |
| attribute | PairingAttribute | yes |  |
| attributeValue | String | yes |  |
| minOthers | Int | yes |  |
| otherAttribute | PairingAttribute |  |  |
| otherValue | String |  |  |
| updatedBy | String |  |  |
| createdAt | DateTime |  |  |
| updatedAt | DateTime |  |  |

### AttendancePunch

Append-only (a database trigger refuses any update or delete): when a person arrived at (IN) or left (OUT) a site (D4, slice 1). The instant is stored in UTC and the Lagos date it belongs to is stored with it (a night shift belongs to its start date). The server's clock and the device's clock are both kept, and a difference of more than 5 minutes is flagged. A correction is a NEW row that supersedes the old one, with a reason, made by someone other than whoever recorded the row it replaces. DISPLAY ONLY: no hours or pay are read from here. Location is not recorded.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| employeeId | String | yes |  |
| employee | → Employee |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| kind | PunchKind | yes |  |
| punchedAt | DateTime | yes | The instant the person arrived or left (UTC), on a whole minute. |
| localDate | DateTime | yes | The Lagos calendar date the punch belongs to. |
| serverAt | DateTime |  | The server's clock when it was recorded. |
| deviceAt | DateTime |  | The recording device's clock when it was recorded, if it said. |
| clockSkewed | Boolean |  |  |
| source | PunchSource | yes |  |
| recordedBy | String | yes |  |
| recordedByUserId | String | yes |  |
| supersedesId | String |  | The punch this one replaces (a correction); one punch can be replaced only once. (unique) |
| supersedes | → AttendancePunch |  |  |
| replacedBy | → AttendancePunch |  |  |
| reason | String |  | Why a correction was made (words, kept here and never in the audit log). Empty on an original punch. |
| createdAt | DateTime |  |  |

### AttendancePeriodLock

A client's attendance for one finished month, locked by an approver who did not record or correct it (D7 slice 2). While the lock is live that client's days for that month cannot be added, corrected, approved, withdrawn or taken by approved leave. A lock is never deleted or rewritten: it is released once, with who and why (a database trigger enforces this), and a month can be locked again, which makes a new row. Only one live lock per client and month (a partial unique index in the migration). Nothing here changes pay; slice 3 reads the lock to decide when a contract on an attendance basis may be invoiced.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| clientId | String | yes |  |
| client | → Client |  |  |
| month | DateTime | yes | The first day of the locked month. |
| lockedAt | DateTime |  |  |
| lockedBy | String | yes |  |
| lockedByUserId | String | yes |  |
| dayCount | Int | yes | How many recorded days the lock covered when it was made. |
| releasedAt | DateTime |  |  |
| releasedBy | String |  |  |
| releasedByUserId | String |  |  |
| releaseReason | String |  |  |

### OnboardingBatch

One upload of the bulk onboarding workbook (phase 2: stored and checked; nothing is posted). The file itself is in OnboardingBatchFile, encrypted. This row holds no name, NIN or account number.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| fileName | String | yes |  |
| fileSize | Int | yes |  |
| fileSha256 | String | yes | SHA-256 of the file as uploaded, so the same file is recognised and a stored copy can be shown to be unchanged. |
| templateVersion | String |  |  |
| schemaHash | String |  |  |
| modules | String |  | The modules switched on in the template that made the file, comma separated. |
| status | OnboardingBatchStatus |  |  |
| summary | Json |  | Per sheet: rows, errors, warnings, create, update (what the check found). Counts only. |
| errorCount | Int |  |  |
| warningCount | Int |  |  |
| issuesTruncated | Boolean |  | True when more problems were found than are listed (the list stops at 10,000). |
| overQuotaSites | Int |  |  |
| overQuotaGuards | Int |  |  |
| checkCount | Int |  |  |
| uploadedBy | String | yes |  |
| uploadedByUserId | String | yes |  |
| uploadedAt | DateTime |  |  |
| checkedAt | DateTime |  |  |
| retainUntil | DateTime | yes | The stored file must be deleted on this date (90 days after the upload). Nothing deletes it yet: that comes with the retention step (a later phase). |
| discardedAt | DateTime |  |  |
| discardedBy | String |  |  |
| discardedByUserId | String |  |  |
| plan | Json |  | What posting would make and what it would not (counts and reasons only, no personal data), worked out when the file was checked. |
| postedBy | String |  | Who posted the setup sheets and when. Never the uploader (a different person posts). |
| postedByUserId | String |  |  |
| postedAt | DateTime |  |  |
| postStartedAt | DateTime |  | When the last posting started: a posting that began long ago and never finished (the server stopped) can be taken up again. |
| postAttempts | Int |  |  |
| postSummary | Json |  | The reconciliation after posting: per kind of record, rows in the file, made, already there, not posted. Counts only. |
| postError | String |  | Why the last posting stopped (no personal data). |
| shiftMapping | Json |  | "Rotating" sites mapped to a shift (site code to Day, Night or Full), saved before the guards are posted. |
| staffPostedBy | String |  | Who posted the guards and when (a different person from the uploader). The setup step keeps its own columns above. |
| staffPostedByUserId | String |  |  |
| staffPostedAt | DateTime |  |  |
| staffPostStartedAt | DateTime |  |  |
| staffPostAttempts | Int |  |  |
| staffPostSummary | Json |  | The reconciliation after posting the guards: rows in the file, made, already there, refused. Counts only. |
| staffPostError | String |  |  |
| file | → OnboardingBatchFile |  |  |
| issues | → OnboardingIssue[] |  |  |
| postedItems | → OnboardingPostedItem[] |  |  |
| changeRequests | → EmployeeChangeRequest[] |  |  |

### OnboardingBatchFile

The uploaded workbook, encrypted with the document key (AES-256-GCM, the batch id bound into the encryption). Kept apart so listing batches never reads it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| batchId | String | yes | (key) |
| batch | → OnboardingBatch |  |  |
| data | Bytes | yes |  |
| iv | Bytes | yes |  |
| tag | Bytes | yes |  |

### OnboardingIssue

One problem found by a check. Replaced as a whole when the batch is checked again. Messages name the sheet, row and column and never repeat a personal value.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| batchId | String | yes |  |
| batch | → OnboardingBatch |  |  |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| sheet | String | yes |  |
| row | Int | yes | The row in the workbook; 0 for a problem with the whole sheet or file. |
| field | String |  |  |
| column | String |  |  |
| severity | OnboardingIssueSeverity | yes |  |
| code | String | yes |  |
| message | String | yes |  |

### OnboardingPostedItem

The ledger of what posting a batch did: one row for each record it made or found already there, with the file's own key for it. Posting uses it to be repeatable; rolling a batch back (a later phase) reads it.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| batchId | String | yes |  |
| batch | → OnboardingBatch |  |  |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| kind | OnboardingPostedKind | yes |  |
| naturalKey | String | yes | The key the file uses: a client code, a contract reference, a site code, "site\|grade\|shift", "client\|grade". |
| entityId | String |  | The id of the record made or found; empty for a UNIT. |
| outcome | OnboardingPostOutcome | yes |  |
| createdAt | DateTime |  |  |

### SiteQuota

The headcount a contract pays for at a site, by job grade and shift (made from the SITES_QUOTA sheet of a bulk onboarding). The site's approved strength is the sum of its rows.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| beatId | String | yes |  |
| beat | → Beat |  |  |
| categoryId | String | yes |  |
| category | → EmployeeCategory |  |  |
| shift | SiteQuotaShift |  |  |
| headcount | Int | yes |  |
| hoursPerWeek | Decimal |  |  |
| onboardingBatchId | String |  | The bulk onboarding batch that made it, when one did. |
| createdAt | DateTime |  |  |

### TenantOwnerDesignation

The company's Tenant Owner (payroll governance step 3a): a DESIGNATION held by one named, active Company Administrator, not a role. It grants no payroll right of any kind. The owner is the person who may later request the sole-operator exception. One row per period of ownership; rows are never deleted or rewritten (a database trigger refuses it), only ended. The history is the record of who owned the company and who handed it over.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| user | → User |  |  |
| current | Boolean |  | true while this is the company's owner, null once it has ended. Unique with the company, and nulls do not clash, so the database allows only one current owner per company. |
| designatedAt | DateTime |  |  |
| designatedBy | String | yes |  |
| designatedByUserId | String | yes |  |
| confirmation | String | yes | What the person confirmed when designating or transferring (the evidence of the explicit confirmation). |
| endedAt | DateTime |  |  |
| endedBy | String |  |  |
| endedByUserId | String |  |  |
| endKind | String |  | TRANSFERRED (handed to another administrator), REASSIGNED (the owner had lost access) or REVOKED (no owner now). |
| endReason | String |  |  |

### ApprovalException

The sole-operator exception (payroll governance step 3b): approval authority over ONE payroll run for the Tenant Owner of a company with exactly one person who can run payroll. It changes no permanent permission and is not counted as a payroll user. ACTIVE until used or revoked; USED once the payroll was approved under it, when an independent review falls due within five working days. Rows are never deleted; a database trigger refuses it and any rewriting of who asked, when, why and what they acknowledged.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| requestedByUserId | String | yes |  |
| requestedBy | String | yes |  |
| requestedAt | DateTime |  |  |
| reason | String | yes |  |
| acknowledgement | String | yes | The words the owner acknowledged. |
| controlUserCount | Int | yes | How many people could run payroll when it was granted (always 1). |
| calculationCount | Int | yes | The run's calculation count when granted: figures calculated afterwards are not covered. |
| status | String | yes | ACTIVE \| USED \| REVOKED |
| live | Boolean |  | true while ACTIVE, or USED and the approval still stands; null once revoked or the approval was withdrawn. Unique with the run: one live exception per payroll. |
| usedAt | DateTime |  |  |
| revokedAt | DateTime |  |  |
| revokedBy | String |  |  |
| revokedByUserId | String |  |  |
| revokeReason | String |  |  |
| reviewStatus | String |  | OUTSTANDING \| COMPLETED \| CANCELLED (the approval was withdrawn). Set when the exception is used. |
| reviewDueOn | String |  | The last day for the independent review (YYYY-MM-DD): five working days after the approval. |
| reviewedAt | DateTime |  |  |
| reviewedBy | String |  |  |
| reviewedByUserId | String |  |  |
| reviewOutcome | String |  | CONFIRMED \| CONCERNS |
| reviewNotes | String |  |  |

### ReconciliationWaiver

A reconciliation waiver (payroll governance step 4a): a controlled exception to the three-way tie-out of a posted payroll. It is an INDICATOR beside the payroll's status and NEVER makes the payroll Reconciled. The real tie-out result at the time of the request is kept as it was. Asked for with a reason and the outstanding items, decided by a DIFFERENT person (a database check says so too). Rows are never deleted; a database trigger refuses it and any rewriting of what was asked.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| status | String | yes | REQUESTED \| APPROVED \| REJECTED \| WITHDRAWN |
| live | Boolean |  | true while REQUESTED or APPROVED and the payroll is not yet tied out; null once it ends. Unique with the payroll: one live waiver per payroll. |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| requestedAt | DateTime |  |  |
| reason | String | yes |  |
| investigation | String |  | What was investigated and found. Required when the difference is material. |
| payslipTotal | Decimal | yes | The tie-out result as it stood when the waiver was asked for, kept as it was. |
| ledgerTotal | Decimal |  |  |
| bankTotal | Decimal |  |  |
| differenceTotal | Decimal | yes | The widest distance between the figures that exist. |
| missingFigures | String[] |  | "ledger" and/or "bank" when that figure did not exist yet. |
| materialityThreshold | Decimal | yes | The materiality threshold used (the greater of N10,000 or 0.1% of net payroll) and the part of the difference the items do not explain. |
| unexplained | Decimal | yes |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |
| followUpDueOn | String |  | The follow-up task: bring the payroll to a real reconciliation. OPEN until the payroll is tied out, then DONE. |
| followUpStatus | String |  |  |
| followUpDoneAt | DateTime |  |  |
| items | → ReconciliationWaiverItem[] |  |  |

### ReconciliationWaiverItem

One outstanding item on a waiver (a payment in transit, a returned payment, a bank charge...). Never changed or removed.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| waiverId | String | yes |  |
| waiver | → ReconciliationWaiver |  |  |
| category | String | yes |  |
| amount | Decimal | yes |  |
| note | String |  |  |

### ReconciliationFinding

A critical finding on a payroll (payroll governance step 4a): suspected fraud, a duplicate payment, an unauthorised banking change, an unexplained payment discrepancy or payroll data manipulation (a list fixed centrally, here and in the database). While one is OPEN it blocks the payroll's waiver, its tie-out and its archiving. Resolved only with a written resolution, by a different person. Never deleted or rewritten.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| category | String | yes |  |
| description | String | yes |  |
| amount | Decimal |  |  |
| status | String | yes | OPEN \| RESOLVED |
| raisedBy | String | yes |  |
| raisedByUserId | String | yes |  |
| raisedAt | DateTime |  |  |
| resolvedBy | String |  |  |
| resolvedByUserId | String |  |  |
| resolvedAt | DateTime |  |  |
| resolution | String |  |  |

### SupportAccessGrant

Break-glass support access (payroll controls P3): a platform person asks, in writing, to look at ONE company's records, read only, in named areas, for 1 to 24 hours; that company's Company Administrator says yes or no. Changed as it moves on (REQUESTED, ACTIVE, DECLINED, REVOKED, ENDED_EARLY); expiry is read from the times, never stored. Every step is also in the audit log.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| supportUserId | String | yes |  |
| supportUser | → User |  |  |
| supportName | String | yes |  |
| reason | String | yes |  |
| areas | String[] |  | Named areas, from the fixed list in src/lib/support-access.ts. |
| requestedHours | Int | yes |  |
| status | String |  | REQUESTED, ACTIVE, DECLINED, REVOKED, ENDED_EARLY. |
| requestedAt | DateTime |  |  |
| authorisedByUserId | String |  |  |
| authorisedBy | String |  |  |
| authorisedAt | DateTime |  |  |
| startsAt | DateTime |  |  |
| endsAt | DateTime |  |  |
| closedByUserId | String |  |  |
| closedBy | String |  |  |
| closedAt | DateTime |  |  |
| closeReason | String |  |  |
| events | → SupportAccessEvent[] |  |  |

### SupportAccessEvent

Where a support person went while a grant was on (payroll controls P3). Append-only. Holds the PATH and the kind of access, never a value that was shown.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| grantId | String | yes |  |
| grant | → SupportAccessGrant |  |  |
| userId | String | yes |  |
| kind | String | yes | ENTERED, PAGE, ACTION, REFUSED_WRITE, REFUSED_EXPIRED. |
| path | String |  |  |
| createdAt | DateTime |  |  |

### PayrollReviewRecord

A documented payroll review (payroll controls phase 2, piece P4): who reviewed, when, the outcome, the reviewer's note and the findings still open at that moment (ids and codes only). Append-only: the database refuses to change or remove a row.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| outcome | String | yes | PASSED or RETURNED (a check in the database). |
| reviewerUserId | String | yes |  |
| reviewer | String | yes |  |
| selfReview | Boolean |  | The preparer reviewed their own payroll (small company): never independent review. |
| comments | String |  |  |
| findings | Json |  | [{ issueId, category, severity, code }]: the findings neither resolved nor overridden at the time. |
| createdAt | DateTime |  |  |

### PaymentException

A problem that puts a hold on a payroll's payments (payroll controls P5). Raised once per problem (the key), resolved once, never deleted: the database refuses to remove one, to change what was raised, or to reopen a resolved one. Detail holds ids only.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| runId | String | yes |  |
| run | → PayrollRun |  |  |
| key | String | yes | Stable per problem, so the same one is never raised twice. |
| category | String | yes | DUPLICATE_EMPLOYEE \| SHARED_ACCOUNT \| NO_BANK_DETAILS |
| severity | String | yes | CRITICAL (holds the payments) \| WARNING |
| status | String |  | OPEN \| RESOLVED |
| detail | Json |  | { employeeIds, recordIds }: ids only, never a name, an amount or an account number. |
| raisedBy | String | yes |  |
| raisedByUserId | String | yes |  |
| raisedAt | DateTime |  |  |
| resolvedBy | String |  |  |
| resolvedByUserId | String |  |  |
| resolvedAt | DateTime |  |  |
| resolution | String |  |  |

### PaymentOutcomeEvent

Every outcome given to a payment (payroll controls P5): PAID, FAILED or REJECTED, with the evidence and, for a manual mark, the reason. Append-only: the database refuses to change or remove one.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| transactionId | String | yes |  |
| transaction | → PaymentTransaction |  |  |
| outcome | String | yes | PAID \| FAILED \| REJECTED |
| source | String | yes | BANK_STATEMENT \| BATCH_RELEASE \| MANUAL |
| evidence | String |  | The bank's own reference, when there is one. |
| reason | String |  |  |
| byUserId | String | yes |  |
| by | String | yes |  |
| createdAt | DateTime |  |  |

### PaymentOutsideBankRequest

A request to record a REJECTED payment as paid outside the bank (cheque, cash or a separate transfer): one person asks, another approves (docs/plans/cancel-payment.md, part A). Never removed; a decided one never changes. `live` is true while it waits or once approved, and null once declined.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| transactionId | String | yes |  |
| transaction | → PaymentTransaction |  |  |
| status | String |  | REQUESTED \| APPROVED \| DECLINED |
| live | Boolean |  |  |
| reference | String | yes | The cheque, receipt or transfer number. |
| reason | String | yes |  |
| requestedBy | String | yes |  |
| requestedByUserId | String | yes |  |
| requestedAt | DateTime |  |  |
| decidedBy | String |  |  |
| decidedByUserId | String |  |  |
| decidedAt | DateTime |  |  |
| decisionNote | String |  |  |

### StatutoryPackDraft

The Nigeria 2026 starter pack, staged as DRAFT and UNVERIFIED (docs/plans/nigeria-2026-draft-pack.md). Nothing here is a rule: no payroll lookup reads this table, so a draft can never decide any pay. Activating a draft creates the real rule through the existing audited creator and records who verified it, when, and against what source.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| packCode | String | yes | NG-2026. |
| kind | String | yes | TAX, PENSION, PAYROLL or EMPLOYER_COST. |
| status | String |  | DRAFT until activated. |
| payload | Json | yes | The figures with where each came from and how sure that source is (src/lib/payroll/packs/ng-2026.ts). |
| loadedBy | String | yes |  |
| loadedByUserId | String | yes |  |
| loadedAt | DateTime |  |  |
| verifiedBy | String |  | Set on activation: who checked the figures against which source, and on what date. |
| verifiedOn | DateTime |  |  |
| verifiedSource | String |  |  |
| activatedAt | DateTime |  |  |
| activatedByUserId | String |  |  |
| activatedRuleId | String |  | The rule the activation created. |

### ApprovalNotification

What has been waiting for a person's decision (docs/plans/admin-approvals-steps-2-5.md, step 2). Holds which queue, which record and the link: no name, amount or typed text. Rows are never deleted by the app. At most one open row (leftAt empty) per person and record: the database holds that with a partial unique index.

| Field | Type | Required | What it holds |
| --- | --- | --- | --- |
| id | String |  | (key) |
| organizationId | String | yes |  |
| organization | → Organization |  |  |
| userId | String | yes |  |
| queue | String | yes |  |
| recordId | String | yes |  |
| href | String | yes |  |
| firstSeenAt | DateTime |  |  |
| readAt | DateTime |  | When the person marked it read. Empty means it still shows as new. |
| leftAt | DateTime |  | When it stopped waiting for this person (decided, returned or passed to someone else). |

## Fixed sets of values

### Role

`SUPER_ADMIN`, `COMPANY_ADMIN`, `HR_ADMIN`, `HR_OFFICER`, `OPERATIONS`, `PAYROLL_ADMIN`, `FINANCE`, `AUDITOR`, `SUPERVISOR`, `EMPLOYEE`, `CLIENT_APPROVER`, `CLIENT_HR`, `BUSINESS_DEV`, `SALES_REP`, `SALES_MANAGER`, `ACCOUNT_MANAGER`

### EmployeeStatus

`ACTIVE`, `INACTIVE`, `SUSPENDED`, `ON_LEAVE`, `TERMINATED`, `RESIGNED`, `EXITED`, `ONBOARDING`

### Gender

`MALE`, `FEMALE`

### PairingAttribute

What a pairing rule (D3, slice 3c) can be about. A further characteristic is one more value here and one more entry in src/lib/roster-pairing.ts.

`GENDER`, `CATEGORY`

### DocumentType

`NATIONAL_ID`, `PASSPORT`, `DRIVERS_LICENSE`, `GUARD_LICENSE`, `FIREARMS_LICENSE`, `MEDICAL_CERTIFICATE`, `POLICE_CLEARANCE`, `EMPLOYMENT_CONTRACT`, `ACADEMIC_CERTIFICATE`, `OTHER`

### DocumentCategory

The seven categories of employee document. The TYPES inside them are data (EmployeeDocumentType).

`EMPLOYMENT`, `IDENTIFICATION`, `EDUCATION_PROFESSIONAL`, `COMPLIANCE`, `MEDICAL`, `STATUTORY`, `EXIT`

### DocumentStatus

Pending (no approval yet) to Submitted to Under review to Approved or Rejected; Expired is worked out from the expiry date; Archived is a deliberate step.

`PENDING`, `SUBMITTED`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, `EXPIRED`, `ARCHIVED`

### TrainingStatus

`VALID`, `EXPIRED`, `REVOKED`

### DisciplinaryType

`QUERY`, `VERBAL_WARNING`, `WRITTEN_WARNING`, `SUSPENSION`, `TERMINATION_RECOMMENDATION`, `COMMENDATION`

### ChecklistStatus

`PENDING`, `DONE`, `NOT_APPLICABLE`

### ExitType

`RESIGNATION`, `TERMINATION`, `END_OF_CONTRACT`, `RETIREMENT`, `ABSCONDMENT`, `DECEASED`

### ExitReasonCategory

Why an employee is leaving — drives attrition analytics and (for REDUNDANCY) severance.

`BETTER_PAY`, `CAREER_GROWTH`, `RELOCATION`, `PERSONAL_OR_HEALTH`, `WORK_CONDITIONS`, `MANAGER_RELATIONSHIP`, `PERFORMANCE`, `MISCONDUCT`, `REDUNDANCY`, `CONTRACT_END`, `RETIREMENT`, `DEATH`, `OTHER`

### EmploymentType

`PERMANENT`, `FIXED_TERM`, `PROBATION`, `CASUAL`, `CONSULTANT`, `INTERNSHIP`

### EmploymentContractStatus

`ACTIVE`, `SUPERSEDED`, `TERMINATED`, `EXPIRED`

### ProbationOutcome

`PENDING`, `CONFIRMED`, `EXTENDED`, `FAILED`

### ChecklistKind

`ONBOARDING`, `EXIT_CLEARANCE`

### RequisitionStatus

`PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `ON_HOLD`, `FILLED`, `CLOSED`

### CandidateStage

`APPLIED`, `SCREENING`, `INTERVIEW`, `ASSESSMENT`, `OFFER`, `HIRED`, `REJECTED`, `WITHDRAWN`, `MOVED`

### CandidateSource

`REFERRAL`, `JOB_BOARD`, `WALK_IN`, `AGENCY`, `INTERNAL`, `SOCIAL_MEDIA`, `OTHER`

### InterviewRecommendation

`STRONG_HIRE`, `HIRE`, `NO_HIRE`, `STRONG_NO_HIRE`

### CandidateCheckType

`REFERENCE`, `ID_VERIFICATION`, `POLICE_CLEARANCE`, `GUARANTOR`, `MEDICAL`, `EDUCATION`, `CREDIT`, `OTHER`

### CheckStatus

`PENDING`, `CLEARED`, `FAILED`, `WAIVED`

### OfferStatus

`PENDING_APPROVAL`, `APPROVED`, `SENT`, `ACCEPTED`, `DECLINED`, `EXPIRED`, `WITHDRAWN`, `REJECTED`

### RecruitmentCostCategory

What a recruitment cost was for (HR analytics A4). Staff time and salaries are deliberately not a category: only cash costs are recorded.

`AGENCY_FEE`, `JOB_ADVERT`, `ASSESSMENT`, `VETTING_CHECK`, `REFERRAL_BONUS`, `TRAVEL_RELOCATION`, `OTHER`

### HrBenefitCategory

What a benefit or welfare cost line is for (HR analytics A6). Company-wide: no person is named.

`HEALTH_COVER`, `GROUP_LIFE`, `WELFARE_SUPPORT`, `WELLNESS`, `STAFF_EVENTS`, `OTHER`

### HrInitiativeStatus

`ACTIVE`, `COMPLETED`, `CANCELLED`

### RelationsCaseType

`GRIEVANCE`, `MISCONDUCT`, `HARASSMENT`, `WHISTLEBLOWING`, `COUNSELLING`, `MEDIATION`, `WELFARE`, `OTHER`

### CaseSeverity

`LOW`, `MEDIUM`, `HIGH`

### CaseStatus

`OPEN`, `INVESTIGATING`, `HEARING`, `RESOLVED`, `CLOSED`

### CaseOutcome

`SUBSTANTIATED`, `PARTIALLY_SUBSTANTIATED`, `UNSUBSTANTIATED`, `RESOLVED_INFORMALLY`, `WITHDRAWN`

### CaseNoteKind

`NOTE`, `INVESTIGATION`, `HEARING`, `EVIDENCE`, `DECISION`, `APPEAL`

### SettlementStatus

`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `RELEASED`, `CANCELLED`

### SettlementLineKind

`EARNING`, `DEDUCTION`

### EosPayBasis

Which monthly figure a pay-in-service formula (gratuity, leave encashment) is based on.

`GROSS`, `BASIC`

### DeductionScope

`GLOBAL`, `LOCATION`, `INDIVIDUAL`

### RecurringDeductionCalcType

`PERCENTAGE_OF_GROSS`, `FIXED_AMOUNT`

### ClientStatus

`ACTIVE`, `INACTIVE`, `SUSPENDED`, `CLOSED`

### ContractStatus

`DRAFT`, `ACTIVE`, `EXPIRED`, `TERMINATED`

### ContractInvoiceBasis

What an invoice needs before it can be issued. PAYROLL_LOCKED: a locked payroll. ATTENDANCE_LOCKED: a locked attendance period (fixed-rate contracts; not usable until slice 3).

`PAYROLL_LOCKED`, `ATTENDANCE_LOCKED`

### BillingMethod

`PER_HEAD_MONTHLY`, `LUMP_SUM_MONTHLY`, `PER_SHIFT`

### BeatStatus

`UNMAPPED`, `MAPPED`, `UNDERSTAFFED`, `OVERSTAFFED`, `INACTIVE`

### StructureStatus

`DRAFT`, `ACTIVE`, `INACTIVE`

### StructureMethod

`PERCENTAGE_OF_GROSS`, `MIXED`

### ComponentCalcType

`PERCENTAGE`, `FIXED_AMOUNT`, `FORMULA`

### ApprovalStatus

`PENDING`, `APPROVED`, `REJECTED`, `PROCESSED`, `CANCELLED`

### DeploymentStatus

`ACTIVE`, `ENDED`

### MovementType

`PERMANENT_TRANSFER`, `TEMPORARY_TRANSFER`, `RELIEF`, `REPLACEMENT`, `CLIENT_TRANSFER`, `LOCATION_TRANSFER`, `SHIFT_CHANGE`

### AttendanceStatus

`PRESENT`, `LATE`, `ABSENT`, `LEAVE`, `OFF`, `SUSPENDED`

### Shift

`DAY`, `NIGHT`, `FULL`

### EntrySource

`MANUAL`, `IMPORT`, `SUPERVISOR`, `CLIENT_SCHEDULE`, `SYSTEM`

### PeriodStatus

`OPEN`, `PROCESSING`, `PENDING_VALIDATION`, `PENDING_APPROVAL`, `APPROVED`, `LOCKED`, `PAID`, `CLOSED`

### RunType

`REGULAR`, `SUPPLEMENTARY`

### RunStatus

`DRAFT`, `CALCULATED`, `REVIEWED`, `PENDING_APPROVAL`, `APPROVED`, `LOCKED`, `PAID`, `RECONCILED`, `ARCHIVED`, `SUPERSEDED`

### Severity

`CRITICAL`, `WARNING`, `INFO`

### DeductionType

`PENALTY`, `RECOVERY`, `LOAN`, `SALARY_ADVANCE`, `OTHER`

### ArrearsType

`SALARY_ADJUSTMENT`, `LATE_SALARY_INCREASE`, `PAYROLL_CORRECTION`, `MISSED_PAYMENT`, `RETROSPECTIVE_PROMOTION`, `APPROVED_ALLOWANCE`, `APPROVED_CORRECTION`

### ReliefType

`PERCENT_OF_GROSS`, `FIXED_ANNUAL`, `PERCENT_OF_RENT_CAPPED`, `EMPLOYEE_PENSION`, `NHF`, `NHIS`

### ProrationBasis

`CALENDAR_DAYS`, `FIXED_30`

### BusinessLine

Which line of business a contract belongs to. Back-office staff carry no contract at all (paid via EmployeePayRate) and are treated as their own segment by that absence.

`GUARDING`, `OUTSOURCING`

### PaymentStatus

`PENDING`, `PAID`, `FAILED`, `REJECTED`, `RETURNED`

### RemittanceType

`PAYE`, `PENSION`, `ITF`, `NSITF`, `NHF_MEDICAL`, `INSURANCE`, `UNIFORM_KITS`, `RECRUITMENT_TRAINING`, `LEAVE_RELIEVER`, `OUTSOURCING_LEAVE_ALLOWANCE`

### HourlyAverageBasis

`HOURS_AT_WEEKDAY_RATE`, `GROSS_EARNINGS`

### HourlyLeaveBasis

`ALL_PAY`, `BASIC`

### HolidayAdjustmentStatus

`PROPOSED`, `APPROVED`, `REJECTED`, `APPLIED`, `RECOVERING`, `RECOVERED`, `WAIVED`

### LeaveStatus

`PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`

### GlAccountType

`ASSET`, `LIABILITY`, `EQUITY`, `INCOME`, `EXPENSE`

### GlHeadType

How a payroll head is posted: EARNING → debit expense; DEDUCTION → credit liability; EMPLOYER → debit expense + credit liability; NET_PAY → credit net salaries payable.

`EARNING`, `DEDUCTION`, `EMPLOYER`, `NET_PAY`

### InvoiceStatus

`DRAFT`, `SUBMITTED`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `CANCELLED`

### VendorCategory

`UNIFORM_KITS`, `EQUIPMENT`, `UTILITIES`, `PROFESSIONAL_SERVICES`, `RENT`, `MAINTENANCE`, `OTHER`

### BillMatchStatus

Where a vendor bill stands against its purchase order and the goods or services received.

`NOT_REQUIRED`, `MATCHED`, `EXCEPTION`, `APPROVED`

### GoodsReceiptStatus

`POSTED`, `CANCELLED`

### PurchaseInvoiceStatus

`RECORDED`, `PARTIALLY_PAID`, `PAID`, `CANCELLED`

### PurchaseInvoiceDeductionType

`WITHHOLDING_TAX`, `OTHER`

### QueryStatus

`OPEN`, `ANSWERED`, `CLOSED`

### HrEnquiryCategory

The kinds of question an employee can put to HR (docs/plans/hr-phases-4-5-plan.md, rule E1).

`PAY`, `LEAVE`, `LETTER`, `POLICY`, `BENEFITS`, `OTHER`

### HrEnquiryStatus

`OPEN`, `ANSWERED`, `CLOSED`

### LeadStage

`QUALIFIED`, `DISCOVERY`, `PROPOSAL`, `PILOT`, `WON`, `LOST`

### LeadSegment

`SECURITY_FACILITIES`, `SME`, `OTHER`

### LeadSource

`OUTBOUND`, `INBOUND`, `REFERRAL`, `EVENT`, `OTHER`

### PartnerKind

`ACCOUNTANT`, `HR_CONSULTANT`, `OTHER`

### OutreachChannel

`CALL`, `EMAIL`, `WHATSAPP`, `LINKEDIN`, `MEETING`, `OTHER`

### OutreachOutcome

`NO_ANSWER`, `CONNECTED`, `MEETING_BOOKED`, `QUALIFIED`, `NOT_INTERESTED`

### ProposalStatus

`DRAFT`, `APPROVED`, `SENT`, `ACCEPTED`, `DECLINED`, `SUPERSEDED`, `WITHDRAWN`

### HealthCheckStatus

`IN_PROGRESS`, `IN_REVIEW`, `ISSUED`, `WITHDRAWN`

### ControlResponse

What was found for one control. "In place" means the control was seen operating, with evidence; it is never a certification.

`NOT_ASSESSED`, `IN_PLACE`, `PARTLY`, `NOT_SEEN`, `NOT_APPLICABLE`

### FindingSeverity

`HIGH`, `MEDIUM`, `LOW`, `OBSERVATION`

### ClientInputStatus

`SUBMITTED`, `ACCEPTED`, `REJECTED`, `WITHDRAWN`

### ClientDecision

`APPROVED`, `REJECTED`

### InputItemStatus

`EXPECTED`, `RECEIVED`, `NOT_APPLICABLE`

### InputIssueStatus

`OPEN`, `RESOLVED`

### RuleKind

`TAX`, `PENSION`, `EMPLOYER_COST`, `MINIMUM_WAGE`, `NHF`

### RuleReleaseStatus

`PROPOSED`, `VERIFIED`, `PUBLISHED`, `WITHDRAWN`

### VerifierSlot

The two sign-offs a statutory rate change needs before it reaches any client: one from HR, one from Finance.

`HR`, `FINANCE`

### RulePublicationOutcome

`PUBLISHED`, `ALREADY_HELD`, `FAILED`

### EngagementPackage

`PAYROLL_ESSENTIALS`, `PAYROLL_COMPLIANCE`, `MANAGED_PAYROLL_PLUS`, `ENTERPRISE`, `HEALTH_CHECK`

### EngagementStatus

`ONBOARDING`, `ACTIVE`, `PAUSED`, `ENDED`

### SelectionStatus

`PENDING`, `APPROVED`, `REJECTED`

### ScreeningKind

`MUST_HAVE`, `PREFERRED`

### ScreeningOutcome

`MET`, `NOT_MET`, `UNCLEAR`

### ShortlistDecision

`SHORTLISTED`, `NOT_SHORTLISTED`

### AnalyticsAlertStatus

`OPEN`, `IN_PROGRESS`, `RESOLVED`, `DISMISSED`

### PayRateProposalStatus

`PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`

### DeploymentEndReason

`REPLACED_SAME_DAY`, `ABSENT`, `RESIGNED`, `CLIENT_REQUEST`

### AttendanceApproval

`NOT_REQUIRED`, `WAITING`, `APPROVED`

### AttendanceRevisionKind

`CORRECTION`, `APPROVED`, `UNAPPROVED`

### FindingFollowUp

The follow-up of a compliance finding in a payroll (piece G4). For tracking only: none of them clears the finding.

`OPEN`, `IN_PROGRESS`, `WAITING_FOR_ADVICE`, `ACTION_TAKEN`

### MinimumWageChangeStatus

REQUESTED waits for a second person; APPLIED = the setting was changed (approved, or switched back on directly); DECLINED = the approver said no.

`REQUESTED`, `APPLIED`, `DECLINED`

### InvoiceSource

Where a client invoice came from.

`PAYROLL_RUN`, `ATTENDANCE`, `MANUAL`

### InvoiceDeductionType

`WITHHOLDING_TAX`, `LEAVE_ALLOWANCE`, `OTHER`

### PurchaseOrderStatus

`DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `CONVERTED`, `CANCELLED`

### FixedAssetCategory

`VEHICLE`, `RADIO_COMMS`, `CCTV_SECURITY`, `FIREARM`, `OFFICE_EQUIPMENT`, `IT_EQUIPMENT`, `FURNITURE`, `OTHER`

### FixedAssetStatus

`ACTIVE`, `DISPOSED`

### BankLineMatchType

`CLIENT_RECEIPT`, `VENDOR_PAYMENT`, `MANUAL`

### InventoryCategory

`UNIFORM`, `FOOTWEAR`, `ACCESSORY`, `EQUIPMENT`, `OTHER`

### StockMovementType

`RECEIPT`, `ISSUE`, `RETURN`, `ADJUSTMENT`, `WRITE_OFF`

### ReturnCondition

What state kit comes back in. Only GOOD kit goes back on the shelf.

`GOOD`, `DAMAGED`, `LOST`

### LoanType

`LOAN`, `SALARY_ADVANCE`

### LoanStatus

`PENDING_APPROVAL`, `ACTIVE`, `REJECTED`, `CANCELLED`, `WRITTEN_OFF`

### LoanInstallmentKind

How an instalment is settled: by a payroll deduction, by a deduction on the end-of-service settlement, or in cash/transfer paid straight to the company.

`PAYROLL`, `SETTLEMENT`, `CASH`

### LetterType

`OFFER`, `EMPLOYMENT_CONFIRMATION`, `PROBATION_CONFIRMATION`, `WARNING`, `EXIT_LETTER`, `EXPERIENCE`, `CLEARANCE_CERTIFICATE`

### ContactKind

`NEXT_OF_KIN`, `EMERGENCY_CONTACT`, `DEPENDANT`, `REFEREE`

### GuarantorStatus

`PENDING`, `VERIFIED`, `REJECTED`, `RELEASED`

### AppraisalKind

`ANNUAL`, `PROBATION`, `AD_HOC`

### AppraisalCycleStatus

`OPEN`, `CLOSED`

### AppraisalStatus

`DRAFT`, `SUBMITTED`, `APPROVED`, `ACKNOWLEDGED`

### AppraisalRecommendation

`NONE`, `CONFIRM_EMPLOYMENT`, `INCREMENT`, `PROMOTION`, `TRAINING`, `PERFORMANCE_PLAN`

### KpiUnit

`PERCENT`, `COUNT`, `NAIRA`, `RATING`

### KpiDirection

`HIGHER_IS_BETTER`, `LOWER_IS_BETTER`

### JobDescriptionStatus

`DRAFT`, `ACTIVE`, `RETIRED`

### ChangeKind

`BANK`, `TAX`, `PENSION`

### ChangeStatus

`PENDING`, `APPROVED`, `REJECTED`, `CANCELLED`

### PolicyStatus

`ACTIVE`, `ARCHIVED`

### AckMethod

`SELF`, `RECORDED`

### PolicyKind

A company policy (code of conduct, data protection, safety…) that employees must read and acknowledge — everyone, or one category. The wording lives in its versions, which are never edited once published. What a company document is: a policy, the staff handbook, or a standard operating procedure. They share versions, effective dates and the audience; they differ in whether employees must acknowledge them.

`POLICY`, `HANDBOOK`, `SOP`

### DataRequestStatus

`OPEN`, `FULFILLED`, `REFUSED`

### BreachStatus

`OPEN`, `CLOSED`

### BreachAssessment

What the controller concluded about the harm a breach could do to the people affected. Until someone has assessed it the notification clock is treated as running.

`UNASSESSED`, `NO_RISK`, `RISK`, `HIGH_RISK`

### ErasureKind

`RETENTION`, `REQUEST`

### ErasureStatus

`PENDING`, `EXECUTED`, `REJECTED`

### AccountingPeriodStatus

`OPEN`, `SOFT_CLOSED`, `CLOSED`, `LOCKED`

### JournalDocumentKind

`MANUAL`, `ADJUSTMENT`, `ACCRUAL`, `RECLASSIFICATION`

### JournalDocumentStatus

`DRAFT`, `SUBMITTED`, `APPROVED`, `POSTED`, `REJECTED`, `CANCELLED`

### RecurrenceFrequency

`MONTHLY`, `QUARTERLY`, `YEARLY`

### ClientNoteType

`CREDIT`, `DEBIT`

### ClientNoteReason

`BILLING_ERROR`, `SERVICE_CREDIT`, `DISCOUNT`, `PRICE_ADJUSTMENT`, `PENALTY_OR_FEE`, `OTHER`

### NoteStatus

`PENDING`, `APPROVED`, `REJECTED`

### RefundStatus

`PENDING`, `APPROVED`, `REJECTED`

### BillingBase

`INDIRECT`, `DIRECT`, `FULL`, `NONE`

### BillingRuleStatus

`PENDING`, `APPROVED`, `REJECTED`

### TaxType

`VAT`, `WHT`

### TaxRateStatus

`PENDING`, `APPROVED`, `REJECTED`

### TaxTransactionKind

`OUTPUT_VAT`, `EXPECTED_WHT`

### JournalReversalStatus

`PENDING`, `APPROVED`, `REJECTED`

### CrmMode

`CLASSIC`, `SIMPLE`

### CrmRecordStatus

`ACTIVE`, `VOID`

### CrmAccountType

`PROSPECT`, `CLIENT`, `FORMER_CLIENT`

### CrmSource

`REFERRAL`, `WALK_IN`, `PHONE`, `WEBSITE`, `WHATSAPP`, `TENDER`, `EVENT`, `EXISTING_CLIENT`, `OTHER`

### CrmServiceInterest

`GUARDING`, `CLEANING`, `FACILITY`, `STAFFING`, `OTHER`

### CrmDecisionRole

`DECISION_MAKER`, `INFLUENCER`, `USER`, `FINANCE`, `PROCUREMENT`, `GATEKEEPER`

### CrmLeadStatus

`NEW`, `CONTACTED`, `QUALIFIED`, `UNQUALIFIED`, `CONVERTED`, `VOID`

### CrmConsentPurpose

`MARKETING`, `SERVICE`

### CrmConsentStatus

`GRANTED`, `WITHDRAWN`

### CrmChannel

`EMAIL`, `WHATSAPP`, `SMS`, `PHONE`, `IN_PERSON`, `WEB_FORM`, `OTHER`

### CrmPipelineKind

`NEW_BUSINESS`, `RENEWAL`, `RATE_REVIEW`, `EXPANSION`

### CrmStageType

`OPEN`, `WON`, `LOST`

### CrmAssignmentMethod

`NONE`, `ROUND_ROBIN`, `BY_STATE`, `BY_SERVICE`

### CrmAssignmentKind

`STATE`, `SERVICE`

### CrmLostReason

`PRICE`, `QUALITY`, `RELATIONSHIP`, `INCUMBENT_RETAINED`, `NO_DECISION`, `BUDGET`, `OTHER`

### CrmQuoteStatus

`DRAFT`, `SENT`, `ACCEPTED`, `REJECTED`, `SUPERSEDED`

### CrmHandoverStatus

`DRAFT`, `SUBMITTED`, `RETURNED`, `ACCEPTED`

### CrmHandoverEventKind

`CREATED`, `SUBMITTED`, `RETURNED`, `ACCEPTED`

### CrmActivityKind

`CALL`, `MEETING`, `SITE_SURVEY`, `WHATSAPP`, `EMAIL`, `NOTE`

### CrmCallOutcome

`REACHED`, `NO_ANSWER`, `CALLBACK`, `WRONG_NUMBER`

### CrmMessagePurpose

Whether an outbound message is a service message (about an active contract) or marketing (needs the person's consent).

`SERVICE`, `MARKETING`

### CrmTaskStatus

`OPEN`, `DONE`, `CANCELLED`

### CrmAutomationTrigger

`STAGE_ENTRY`, `QUOTE_ACCEPTED`, `HANDOVER_ACCEPTED`, `NO_ACTIVITY`

### CrmAutomationAction

`CREATE_TASK`, `NOTIFY`, `SEND_EMAIL`, `CHANGE_OWNER`, `SET_FIELD`, `CREATE_FOLLOW_UP`, `MOVE_TO_STAGE`

### CrmAutomationRunStatus

`PENDING`, `RUNNING`, `DONE`, `FAILED`, `CANCELLED`, `SKIPPED`

### CrmCasePriority

`LOW`, `NORMAL`, `HIGH`, `CRITICAL`

### CrmCaseCategory

`SERVICE_QUALITY`, `STAFFING`, `BILLING`, `COMPLAINT`, `REQUEST`, `OTHER`

### CrmCaseStatus

`OPEN`, `RESOLVED`

### CrmCaseEventKind

`OPENED`, `RESPONDED`, `NOTE`, `REASSIGNED`, `RESOLVED`, `REOPENED`, `WARNING`, `BREACH`, `ESCALATED`

### CrmHealthBand

`HEALTHY`, `WATCH`, `AT_RISK`

### CrmSuppressionKind

`EMAIL`, `PHONE`

### CrmDataRequestKind

`ACCESS`, `ERASURE`, `RETENTION`

### CrmDataRequestStatus

`OPEN`, `COMPLETED`, `REFUSED`

### SubscriptionStatus

`ACTIVE`, `SUSPENDED`, `ENDED`

### SubscriptionModuleSource

`PLAN`, `ADD_ON`, `GRANDFATHERED`

### DataKeyStatus

A company administrator's request for a module (People Suite step S2). It changes nothing by itself: platform staff (or a bureau for its own client) approve it, and approving adds the module through the subscription service, which records the history. Only one request per module can wait at a time (a partial unique index in the migration).

`ACTIVE`, `RETIRED`, `DESTROYED`

### EntitlementMode

`OFF`, `REPORT`, `ENFORCE`

### RosterStatus

How a roster stands. A draft can be edited; a published plan is the one in force for its site and dates (and can go back to draft); a locked plan is frozen for good. A roster is a plan only: it never pays anyone.

`DRAFT`, `PUBLISHED`, `LOCKED`

### RosterEntrySource

Where a roster entry came from. Generating from a rotation replaces only GENERATED entries, never what a person typed (MANUAL) or imported (IMPORT).

`GENERATED`, `MANUAL`, `IMPORT`

### RosterExceptionKind

`SWAP`, `COVER`, `DOUBLE`

### RosterExceptionStatus

`REQUESTED`, `APPROVED`, `REJECTED`, `CANCELLED`

### PaidDaysBasis

`CALENDAR_DAYS`, `WORKING_DAYS`

### CompensationType

`MONTHLY`, `HOURLY`

### HourlyRateScope

`EMPLOYEE`, `CONTRACT_CATEGORY`, `CATEGORY`

### TimeEntryStatus

`DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `WITHDRAWN`, `SUPERSEDED`

### DayClass

`WEEKDAY`, `WEEKEND`, `HOLIDAY`

### HourlyAllowanceKind

What an hourly person is paid besides the hours they worked (the founder's H14, docs/plans/hourly-payroll-h14-build-plan.md).

`LEAVE_PERCENT`, `SICK_DAY`, `HOLIDAY_NOT_WORKED`, `HOLIDAY_ADJUSTMENT`

### HourlyPieceKind

`PAID`, `CREDITED`

### FeedbackKind

`RECOGNITION`, `COACHING`

### PipStatus

`DRAFT`, `AWAITING_APPROVAL`, `ACTIVE`, `OUTCOME_PROPOSED`, `CLOSED`, `WITHDRAWN`

### PipOutcome

`SUCCESSFUL`, `EXTENDED`, `UNSUCCESSFUL`

### PipObjectiveResult

`OPEN`, `MET`, `PARTLY_MET`, `NOT_MET`

### ProbationRecommendation

`CONFIRM`, `EXTEND`, `NOT_CONFIRM`

### ProbationReviewStatus

`RECOMMENDED`, `RETURNED`, `FORWARDED`, `DECIDED`

### ReconsiderationStatus

`REQUESTED`, `RETURNED`, `FORWARDED`, `APPROVED`, `DECLINED`, `EFFECTIVE`, `WITHDRAWN`

### TrainingSessionStatus

`SCHEDULED`, `COMPLETED`, `CANCELLED`

### TrainingAttendance

`ENROLLED`, `ATTENDED`, `ABSENT`

### TrainingNeedSource

`COMPLIANCE`, `APPRAISAL`, `REQUEST`, `OTHER`

### TrainingNeedStatus

`OPEN`, `PLANNED`, `MET`, `DROPPED`

### TrainingPriority

`LOW`, `NORMAL`, `HIGH`

### TrainingCostKind

`FEE`, `TRAVEL`, `MATERIALS`, `VENUE`, `OTHER`

### TrainingCostStatus

`PENDING`, `APPROVED`, `REJECTED`

### WelfareKind

`BEREAVEMENT`, `FINANCIAL_HARDSHIP`, `HEALTH_WELLBEING`, `FAMILY`, `HOUSING_TRANSPORT`, `OTHER`

### RecognitionStatus

`NOMINATED`, `APPROVED`, `REJECTED`, `WITHDRAWN`

### PromotionStatus

`PROPOSED`, `APPROVED`, `DECLINED`, `WITHDRAWN`, `APPLIED`

### SuccessionReadiness

`READY_NOW`, `READY_1_2_YEARS`, `READY_3_PLUS`

### SuccessionStatus

`PROPOSED`, `APPROVED`

### TrainingRequestStatus

`REQUESTED`, `ACCEPTED`, `DECLINED`, `WITHDRAWN`

### TrainingEvaluationKind

`PARTICIPANT`, `MANAGER`

### TrainingEffectivenessOutcome

Stage 3 of the training evaluation: did the person's performance on the work the training targets improve? "Not yet visible" is a choice so a manager is never forced to judge.

`CLEARLY_IMPROVED`, `SOMEWHAT_IMPROVED`, `NO_VISIBLE_CHANGE`, `NOT_YET_VISIBLE`

### SurveyStatus

`DRAFT`, `OPEN`, `CLOSED`

### SurveyQuestionKind

`SCALE`, `COMMENT`, `NPS`

### SurveyCodeStatus

`ACTIVE`, `USED`, `CANCELLED`

### SurveyBreakdown

An engagement survey: a few five-point statements and optional comments, for everyone, one role or one department. What a survey's results are broken down by. ONE per survey, never both: showing the role and the department views together lets a reader subtract one from the other and recover a group the rules hide.

`ROLE`, `DEPARTMENT`, `STATE`, `SITE`

### SurveyActionStatus

`PLANNED`, `IN_PROGRESS`, `DONE`, `DROPPED`

### HrFunction

`WELFARE`, `SURVEYS`, `SURVEY_ASSIST`, `SUCCESSION`

### RetentionCategory

`EMPLOYEE_FILE`, `APPRAISALS`, `PROBATION`, `FEEDBACK`, `IMPROVEMENT_PLANS`, `DISCIPLINARY`, `TRAINING`, `SKILLS`, `WELFARE_CASES`, `SUCCESSION`, `RAW_SURVEYS`, `SURVEY_REPORTS`, `AUDIT_LOGS`, `UNSUCCESSFUL_APPLICANTS`, `ACCESS_LOGS`

### RetentionTrigger

`AFTER_EXIT`, `AFTER_CLOSURE`, `AFTER_RECORD_DATE`, `AFTER_SURVEY_CLOSE`, `AFTER_RECRUITMENT_CLOSE`, `AFTER_ACCOUNT_CLOSURE`

### RetentionAction

`DELETE`, `ANONYMISE`, `REVIEW`, `KEEP`

### RetentionHoldScope

`EMPLOYEE`, `CATEGORY`, `COMPANY`

### RetentionRunStatus

`PROPOSED`, `EXECUTED`, `REJECTED`

### PolicyReviewOutcome

The formal outcomes of a legal or payroll-tax review. OUTSTANDING is the state before any review: nobody can record it.

`OUTSTANDING`, `APPROVED_AS_BUILT`, `APPROVED_WITH_AMENDMENTS`, `CONFLICT`

### FounderDecisionKind

`AMEND_POLICY`, `ACCEPT_DOCUMENTED_DIFFERENCE`

### PolicyCapability

What a named person may be granted (the founder grants it; a role never carries it).

`RECORD_REVIEW`, `APPROVE_ACTIVATION`

### ActivationKind

The two switches the activation gate guards in a production company (piece G2).

`HOURLY_PAY_ON`, `HOLIDAY_RECOVERY_ON`

### ActivationStatus

REQUESTED waits for a second person; APPLIED = approved and switched on; DECLINED = the approver said no; REFUSED = the gate was closed (the attempt is kept).

`REQUESTED`, `APPLIED`, `DECLINED`, `REFUSED`

### PunchKind

`IN`, `OUT`

### PunchSource

`SUPERVISOR`, `SHARED_DEVICE`

### OnboardingBatchStatus

`CHECKING`, `HAS_ERRORS`, `READY`, `POSTING`, `POST_FAILED`, `SETUP_POSTED`, `UNREADABLE`, `DISCARDED`, `STAFF_POSTING`, `STAFF_POST_FAILED`, `STAFF_POSTED`

### OnboardingIssueSeverity

`ERROR`, `WARNING`, `INFO`

### OnboardingPostedKind

`UNIT`, `CLIENT`, `CONTRACT`, `SITE`, `QUOTA`, `STRUCTURE_PARENT`, `STRUCTURE`, `EMPLOYEE`, `DEPLOYMENT`

### OnboardingPostOutcome

`CREATED`, `EXISTS`

### SiteQuotaShift

`ANY`, `DAY`, `NIGHT`, `ROTATING`

