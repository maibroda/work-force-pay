"use client";
import { useState } from "react";
import { ActionButton } from "@/components/action-button";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/action-result";

/** The company's attendance approval setting: what it is now, and (for administrators with the settings right) the buttons to change it. */
export function AttendanceApprovalSwitch({
  required,
  from,
  canChange,
  today,
  setAction,
}: {
  required: boolean;
  from: string | null;
  canChange: boolean;
  today: string;
  setAction: (required: boolean, from?: string) => Promise<ActionResult>;
}) {
  const [start, setStart] = useState(from ?? today);
  return (
    <div className="space-y-3 text-sm">
      <p>
        {required ? (
          <>
            Attendance approval is <b>on</b>, from <b>{from ?? "the beginning"}</b>. Every day recorded from then on waits for Operations (or the Company Administrator) to approve it, and a payroll cannot be submitted, approved or locked while
            any day of its period is waiting. Days before that date are marked &ldquo;not required&rdquo;.
          </>
        ) : (
          <>Attendance approval is <b>off</b>. Days are recorded and counted for payroll as they always were, with no approval step.</>
        )}
      </p>
      {canChange ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">
            <span className="mb-1 block text-muted-foreground">First day it applies to</span>
            <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="w-44" />
          </label>
          <ActionButton
            action={() => setAction(true, start)}
            confirm={`Require approval of attendance from ${start}? Recorded days from that date, in months whose payroll is not yet approved, will wait for approval, and payroll cannot be approved while any day waits. This is recorded.`}
            variant="outline"
          >
            {required ? "Change the start date" : "Switch approval on"}
          </ActionButton>
          {required && (
            <ActionButton action={() => setAction(false)} confirm="Switch attendance approval off? Days waiting stop holding payroll up. This is recorded." variant="outline">
              Switch approval off
            </ActionButton>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only an administrator with the settings right can change this.</p>
      )}
    </div>
  );
}
