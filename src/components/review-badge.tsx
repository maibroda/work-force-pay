import { Badge } from "@/components/ui/badge";
import type { RuleReviewStatus } from "@/server/services/statutory-verification";

/** Where a statutory rule version stands (docs/plans/unverified-rule-label.md). Anything not known to be signed reads as awaiting review. */
export function ReviewBadge({ status }: { status?: RuleReviewStatus }) {
  if (!status?.verified) return <Badge tone="amber">Awaiting Professional Review</Badge>;
  const signed = `Signed by ${status.signedBy.map((s) => `${s.name} (${s.slot === "HR" ? "HR" : "Finance"})`).join(" and ")}`;
  return (
    <span title={signed}>
      <Badge tone="green">Verified</Badge>
    </span>
  );
}
