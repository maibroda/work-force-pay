import { ActionButton } from "@/components/action-button";
import { ApproveButton } from "@/components/approve-button";
import type { OwnEntry } from "@/lib/second-person";
import { rejectInputAction } from "@/app/actions/payroll";
import type { ActionResult } from "@/lib/action-result";

export function ApproveReject({
  kind,
  id,
  approve,
  canApprove,
  status,
  own,
}: {
  kind: "overtime" | "deduction" | "arrears" | "otherEarning";
  id: string;
  approve: (r?: string) => Promise<ActionResult>;
  canApprove: boolean;
  status: string;
  /** Whether this person entered the line themselves. */
  own: OwnEntry;
}) {
  if (!canApprove || status !== "PENDING") return null;
  return (
    <span className="space-x-1">
      <ApproveButton own={own} action={approve}>
        Approve
      </ApproveButton>
      <ActionButton action={rejectInputAction.bind(null, kind, id)} reason variant="outline">
        Reject
      </ActionButton>
    </span>
  );
}
