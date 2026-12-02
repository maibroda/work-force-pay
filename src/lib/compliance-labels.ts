/**
 * Legal governance, PIECE G6: the words the dashboard, the reports and the adviser pack use for a review outcome, for how the configured values compare with the approved ones, and for the result of an activation request. One place, so a screen, a report and the pack
 * never describe the same state differently. Nothing here says a policy is lawful or approved in law: an outcome is only what the register records.
 */
export const OUTCOME_LABELS: Record<string, string> = {
  OUTSTANDING: "Outstanding",
  APPROVED_AS_BUILT: "Approved as built",
  APPROVED_WITH_AMENDMENTS: "Approved with amendments",
  CONFLICT: "Conflict",
};

export const OUTCOMES = ["OUTSTANDING", "APPROVED_AS_BUILT", "APPROVED_WITH_AMENDMENTS", "CONFLICT"] as const;

export const VALUES_STATE_LABELS: Record<string, string> = {
  NO_SETTINGS: "No setting to compare",
  MISSING: "No approved values recorded",
  MATCH: "Configuration matches the approved values",
  DIFFERENT: "Configuration differs from the approved values",
};

export const ACTIVATION_STATUS_LABELS: Record<string, string> = {
  REQUESTED: "Waiting for approval",
  APPLIED: "Approved and switched on",
  DECLINED: "Declined",
  REFUSED: "Refused: a review does not approve it",
};

export const FOUNDER_DECISION_LABELS: Record<string, string> = {
  AMEND_POLICY: "Amend the policy",
  ACCEPT_DOCUMENTED_DIFFERENCE: "Accept a documented difference",
};
