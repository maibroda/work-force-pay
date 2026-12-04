/** Plain words for why a deployment ended (audit gap G9). Null means it ended in the usual way, or has not ended. */
export type DeploymentEndReasonKey = "REPLACED_SAME_DAY" | "ABSENT" | "RESIGNED" | "CLIENT_REQUEST";

const LABELS: Record<DeploymentEndReasonKey, string> = {
  REPLACED_SAME_DAY: "Replaced the same day",
  ABSENT: "Absent",
  RESIGNED: "Resigned",
  CLIENT_REQUEST: "Client request",
};

export function endReasonLabel(reason: string | null | undefined): string | null {
  return reason && reason in LABELS ? LABELS[reason as DeploymentEndReasonKey] : null;
}
