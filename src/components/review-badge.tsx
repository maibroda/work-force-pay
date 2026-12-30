import { Badge } from "@/components/ui/badge";
import { fmtDate } from "@/lib/dates";
import type { RuleRecord, RuleReviewStatus } from "@/server/services/statutory-verification";

const RECORD_STATUS = { PROPOSED: "Waiting for signatures", VERIFIED: "Signed", PUBLISHED: "Published", WITHDRAWN: "Withdrawn" } as const;

/** The approval record of a rule version (docs/plans/rule-approval-record.md). Spans only, so it can sit inside a sentence or a table cell. */
export function ApprovalRecord({ record }: { record: RuleRecord | null }) {
  if (!record) return null;
  const reviewers = record.reviewers.map((r) => `${r.slot === "HR" ? "HR" : "Finance"}: ${r.name}, ${fmtDate(r.at)}`);
  return (
    <span className="mt-1 block text-xs font-normal text-muted-foreground">
      <span className="block">Source: {record.source}</span>
      <span className="block">
        Jurisdiction: {record.jurisdiction ?? "Not recorded"}. Employee category: {record.category ?? "Not recorded"}.
      </span>
      <span className="block">
        {RECORD_STATUS[record.status]}. Proposed by {record.proposedBy}, {fmtDate(record.proposedAt)}.{reviewers.length ? ` ${reviewers.join("; ")}.` : ""}
      </span>
    </span>
  );
}

/** Where a statutory rule version stands (docs/plans/unverified-rule-label.md). Anything not known to be signed reads as awaiting review. */
export function ReviewBadge({ status }: { status?: RuleReviewStatus }) {
  const signed = status?.verified ? `Signed by ${status.signedBy.map((s) => `${s.name} (${s.slot === "HR" ? "HR" : "Finance"})`).join(" and ")}` : undefined;
  return (
    <>
      <span title={signed}>{signed ? <Badge tone="green">Verified</Badge> : <Badge tone="amber">Awaiting Professional Review</Badge>}</span>
      <ApprovalRecord record={status?.record ?? null} />
    </>
  );
}
