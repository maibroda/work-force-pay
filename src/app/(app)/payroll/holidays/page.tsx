import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { fmtDate } from "@/lib/dates";
import { listHolidays } from "@/server/services/holidays";
import { listHolidayAdjustments } from "@/server/services/holiday-adjustments";
import { getHolidayRecoverySwitch } from "@/server/services/holiday-recovery";
import { adjustmentNote } from "@/lib/payroll/holiday-adjustment-note";
import { holidayStatesOfYear, hourlyPayEnabled } from "@/server/services/hourly-pay";
import { naira, num } from "@/lib/money";
import { fullName } from "@/lib/utils";
import { Empty, FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { ActionButton } from "@/components/action-button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { addHolidayAction, confirmHolidayYearAction, removeHolidayAction } from "@/app/actions/holidays";
import { approveHolidayAdjustmentAction, recordRecoveryNoticeAction, rejectHolidayAdjustmentAction, waiveHolidayRecoveryAction } from "@/app/actions/holiday-adjustments";
import { setHolidayStatesAction } from "@/app/actions/hourly-pay";

export default async function HolidaysPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("payroll.view");
  const sp = await searchParams;
  const thisYear = new Date().getUTCFullYear();
  const year = Number(sp.year) >= 2000 && Number(sp.year) <= 2100 ? Number(sp.year) : thisYear;
  const { holidays, confirmed } = await listHolidays(ctx, year);
  // with hourly pay switched on, a holiday can be limited to states (the state of the work location decides which holidays apply to an hour worked)
  const hourly = await hourlyPayEnabled(ctx.orgId);
  const states = hourly ? await holidayStatesOfYear(ctx, year) : {};
  const manage = can(ctx.role, "payroll.run");
  const confirm = can(ctx.role, "payrate.approve");
  const review = can(ctx.role, "payroll.inputs.approve");
  // a public-holiday shift approved after the day was paid as not worked, waiting for (or already given) a payroll review
  const adjustments = hourly ? await listHolidayAdjustments(ctx, {}) : [];
  const recoveryOn = hourly ? (await getHolidayRecoverySwitch(ctx)).enabled : false;
  return (
    <>
      <PageHeader
        title="Public holidays"
        description="The company's public holidays for the year. Some are announced each year, so no date is built in: enter them, then a payroll manager confirms the year. A contract that is paid on working days without the public holidays uses these dates, and cannot be paid cleanly for a month in an unconfirmed year. Changing a confirmed year un-confirms it."
      />
      <nav aria-label="Year" className="no-print mb-3 flex flex-wrap gap-2 text-sm">
        {[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => (
          <Link key={y} href={`/payroll/holidays?year=${y}`} aria-current={y === year ? "true" : undefined} className={y === year ? "rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground" : "rounded-full border px-3 py-1 text-muted-foreground hover:text-foreground"}>
            {y}
          </Link>
        ))}
      </nav>
      <Section
        title={`${year}: ${holidays.length} holiday(s)`}
        actions={
          confirmed ? (
            <Badge tone="green">
              Confirmed by {confirmed.confirmedBy} on {fmtDate(confirmed.confirmedAt)}
            </Badge>
          ) : confirm ? (
            <ActionButton action={confirmHolidayYearAction.bind(null, year)} confirm={`Confirm that the list of public holidays for ${year} is complete and right?`} variant="success">
              Confirm {year}
            </ActionButton>
          ) : (
            <Badge tone="amber">Not confirmed</Badge>
          )
        }
        flush
      >
        {holidays.length ? (
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Holiday</TH>
                {hourly && <TH>Applies to</TH>}
                {manage && <TH />}
              </TR>
            </THead>
            <TBody>
              {holidays.map((h) => (
                <TR key={h.id}>
                  <TD>{fmtDate(h.date)}</TD>
                  <TD>{h.name}</TD>
                  {hourly && <TD className="text-xs">{states[h.id]?.length ? states[h.id].join(", ") : "Every state"}</TD>}
                  {manage && (
                    <TD className="text-right">
                      <ActionButton action={removeHolidayAction.bind(null, h.id)} confirm="Remove this holiday? The year will need confirming again." variant="outline">
                        Remove
                      </ActionButton>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No holidays entered for {year}.</Empty>
        )}
      </Section>
      {hourly && adjustments.length > 0 && (
        <Section title="Holiday adjustments" flush>
          <p className="px-4 pt-3 text-xs text-muted-foreground">
            A shift worked on a public holiday that a payroll had already paid as <b>not worked</b>, approved after that payroll was final. The corrected entitlement is the hours worked at the holiday rate; the net difference is that less what was paid. A payroll reviewer who did not approve the shift
            approves or rejects it. The closed payroll is <b>never touched</b>. While it waits (or once approved) a supplementary payroll does not pay the late shift; an approved adjustment with a positive net difference is paid <b>once</b>, as an extra pay line, by the
            earliest open payroll after the one that paid the day. A rejected one lets the supplementary payroll pay the shift in full. A negative difference (an overpayment) is recovered only when the company&apos;s recovery switch is on (on the Hourly pay page): each regular payroll then takes up to the cap, never below zero net pay, and the rest is carried forward; while it is off the adjustment stays approved and a finding says so. The balance still owed can be waived by someone other than the reviewer and the person, with a reason, and a leaver&apos;s balance is offered to their exit settlement.
          </p>
          <Table>
            <THead>
              <TR>
                <TH>Employee</TH>
                <TH>Holiday</TH>
                <TH className="text-right">Paid as not worked</TH>
                <TH className="text-right">Corrected entitlement</TH>
                <TH className="text-right">Net difference</TH>
                <TH>Shift approved by</TH>
                <TH>Status</TH>
              </TR>
            </THead>
            <TBody>
              {adjustments.map((a) => {
                const note = adjustmentNote({ status: a.status, netDifference: a.netDifference === null ? null : num(a.netDifference), nextOpenPeriodName: a.nextOpenPeriod?.name ?? null, recoveryOn, appliedPeriodName: a.appliedPeriodName });
                return (
                <TR key={a.id}>
                  <TD>
                    {a.employee.employeeNumber} {fullName(a.employee)}
                  </TD>
                  <TD>{fmtDate(a.holidayDate)}</TD>
                  <TD className="text-right">{naira(a.originalPaid)}</TD>
                  <TD className="text-right">{a.correctedEntitlement === null ? <span className="text-xs text-muted-foreground">no approved rate</span> : naira(a.correctedEntitlement)}</TD>
                  <TD className="text-right">{a.netDifference === null ? "—" : naira(a.netDifference)}</TD>
                  <TD className="text-xs">{a.shiftApprovedBy}</TD>
                  <TD>
                    <StatusBadge status={a.status} />
                    {a.reviewedBy && <div className="text-xs text-muted-foreground">by {a.reviewedBy}{a.reviewNote ? ` — “${a.reviewNote}”` : ""}</div>}
                    {note && <div className={note.tone === "warn" ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>{note.text}</div>}
                    {(a.status === "RECOVERING" || a.status === "RECOVERED" || (a.status === "APPROVED" && num(a.stillOwed) > 0)) && (
                      <div className="text-xs text-muted-foreground">
                        Recovered {naira(num(a.recovered))}; {num(a.stillOwed) > 0 ? `${naira(num(a.stillOwed))} still owed` : "nothing owed"}
                      </div>
                    )}
                    {a.noticeGivenOn && (a.status === "RECOVERING" || a.status === "APPROVED") && <div className="text-xs text-muted-foreground">Person told on {fmtDate(a.noticeGivenOn)}</div>}
                    {a.status === "WAIVED" && (
                      <div className="text-xs text-muted-foreground">
                        {a.waivedAmount !== null ? `${naira(num(a.waivedAmount))} waived` : "Waived"} by {a.waivedBy}
                        {a.waiveNote ? ` — “${a.waiveNote}”` : ""}
                      </div>
                    )}
                    {(review || manage) && (
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        {a.status === "PROPOSED" &&
                            (a.shiftApprovedByUserId === ctx.userId || a.employeeId === ctx.employeeId ? (
                              <span className="text-xs text-muted-foreground">Needs another reviewer</span>
                            ) : (
                              <>
                                <ActionButton action={approveHolidayAdjustmentAction.bind(null, a.id)} variant="success">
                                  Approve
                                </ActionButton>
                                <ActionButton action={rejectHolidayAdjustmentAction.bind(null, a.id)} reason variant="outline">
                                  Reject
                                </ActionButton>
                              </>
                            ))}
                          {(a.status === "RECOVERING" || (a.status === "APPROVED" && num(a.stillOwed) > 0)) && (
                            <>
                              {manage && (
                                <ActionButton action={recordRecoveryNoticeAction.bind(null, a.id)} reason reasonPlaceholder="Date told, YYYY-MM-DD" variant="outline">
                                  {a.noticeGivenOn ? "Change notice date" : "Record notice given"}
                                </ActionButton>
                              )}
                              {review &&
                                (a.reviewedByUserId === ctx.userId || a.employeeId === ctx.employeeId ? (
                                  <span className="text-xs text-muted-foreground">Another approver can waive it</span>
                                ) : (
                                  <ActionButton action={waiveHolidayRecoveryAction.bind(null, a.id)} reason variant="outline">
                                    Waive balance
                                  </ActionButton>
                                ))}
                            </>
                          )}
                      </div>
                    )}
                  </TD>
                </TR>
                );
              })}
            </TBody>
          </Table>
        </Section>
      )}
      {manage && (
        <FormPanel title="Add a public holiday">
          <SmartForm
            columns={2}
            submitLabel="Add"
            action={addHolidayAction}
            fields={[
              { name: "date", label: "Date", type: "date", required: true },
              { name: "name", label: "Holiday", required: true, placeholder: "e.g. Independence Day" },
            ]}
          />
        </FormPanel>
      )}
      {manage && hourly && holidays.length > 0 && (
        <FormPanel title="Limit a holiday to states (hourly pay)">
          <SmartForm
            columns={2}
            submitLabel="Save"
            action={setHolidayStatesAction}
            fields={[
              { name: "holidayId", label: "Holiday", type: "select", required: true, options: holidays.map((h) => ({ value: h.id, label: `${fmtDate(h.date)} — ${h.name}` })) },
              { name: "states", label: "States it applies in", placeholder: "e.g. Lagos, Ogun (leave empty for every state)", help: "The state of the place where the hours were worked decides which holidays apply. Changing this takes the year's confirmation away." },
            ]}
          />
        </FormPanel>
      )}
    </>
  );
}
