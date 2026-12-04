"use client";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { ActionButton } from "@/components/action-button";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { approvalLabel } from "@/lib/attendance-approval";
import type { ActionResult } from "@/lib/action-result";

export interface TableRow {
  id: string;
  date: string;
  employeeNumber: string;
  name: string;
  beatName: string;
  attendanceStatus: string;
  hoursWorked: number;
  overtimeHours: number;
  approval: "NOT_REQUIRED" | "WAITING" | "APPROVED";
  recordedBy: string;
  own: boolean;
  approvedBy: string | null;
  locked: boolean;
  history: Array<{ id: string; kind: string; reason: string | null; changedBy: string; changedAt: string; summary: string }>;
}

const KIND: Record<string, string> = { CORRECTION: "Corrected", APPROVED: "Approved", UNAPPROVED: "Approval withdrawn" };

/** The days an approver works from: pick days and approve them, or withdraw an approval with a reason. Days you recorded yourself and days in a closed month cannot be picked. */
export function AttendanceApprovalTable({
  rows,
  approve,
  withdraw,
}: {
  rows: TableRow[];
  approve: (ids: string[]) => Promise<ActionResult>;
  withdraw: (ids: string[], reason?: string) => Promise<ActionResult>;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const canPick = (r: TableRow) => !r.locked && (r.approval === "APPROVED" || !r.own);
  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const chosen = rows.filter((r) => picked.has(r.id));
  const chosenWaiting = chosen.filter((r) => r.approval === "WAITING").map((r) => r.id);
  const chosenApproved = chosen.filter((r) => r.approval === "APPROVED").map((r) => r.id);
  const allPickable = rows.filter(canPick);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
        <span className="text-muted-foreground">{picked.size} selected</span>
        <button type="button" className="text-primary underline" onClick={() => setPicked(new Set(allPickable.map((r) => r.id)))}>
          Select all you can approve
        </button>
        <button type="button" className="text-primary underline" onClick={() => setPicked(new Set())}>
          Clear
        </button>
        <span className="flex-1" />
        {chosenWaiting.length > 0 && (
          <ActionButton action={() => approve(chosenWaiting)} variant="success">
            Approve {chosenWaiting.length} selected
          </ActionButton>
        )}
        {chosenApproved.length > 0 && (
          <ActionButton action={(reason) => withdraw(chosenApproved, reason)} reason reasonPlaceholder="Why is the approval withdrawn?" variant="outline">
            Withdraw approval for {chosenApproved.length}
          </ActionButton>
        )}
      </div>
      <Table>
        <THead>
          <TR>
            <TH className="w-8" />
            <TH>Date</TH>
            <TH>Emp. No.</TH>
            <TH>Name</TH>
            <TH>Site</TH>
            <TH>Attendance</TH>
            <TH className="text-right">Hours</TH>
            <TH>Recorded by</TH>
            <TH>Approval</TH>
            <TH>History</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map((r) => {
            const l = approvalLabel(r.approval);
            return (
              <TR key={r.id}>
                <TD>
                  <input type="checkbox" aria-label={`Select ${r.employeeNumber} on ${r.date}`} disabled={!canPick(r)} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                </TD>
                <TD className="whitespace-nowrap">{r.date}</TD>
                <TD className="font-mono text-xs">{r.employeeNumber}</TD>
                <TD>{r.name}</TD>
                <TD>{r.beatName}</TD>
                <TD>{r.attendanceStatus}</TD>
                <TD className="text-right tabular-nums">
                  {r.hoursWorked}
                  {r.overtimeHours ? <span className="text-xs text-muted-foreground"> +{r.overtimeHours} OT</span> : null}
                </TD>
                <TD className="text-xs">
                  {r.recordedBy}
                  {r.own && <div className="text-amber-700">you · cannot approve</div>}
                </TD>
                <TD>
                  <Badge tone={l.tone}>{l.text}</Badge>
                  {r.approval === "APPROVED" && r.approvedBy && <div className="text-xs text-muted-foreground">by {r.approvedBy}</div>}
                  {r.locked && <div className="text-xs text-muted-foreground">month closed</div>}
                </TD>
                <TD className="text-xs">
                  {r.history.length === 0 ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <details>
                      <summary className="cursor-pointer text-primary">{r.history.length} {r.history.length === 1 ? "entry" : "entries"}</summary>
                      <ul className="mt-1 space-y-1">
                        {r.history.map((h) => (
                          <li key={h.id}>
                            <b>{KIND[h.kind] ?? h.kind}</b> by {h.changedBy}, {h.changedAt}
                            {h.reason ? <> — “{h.reason}”</> : null}
                            <div className="text-muted-foreground">{h.summary}</div>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}
