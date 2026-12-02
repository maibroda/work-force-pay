import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { isProductionOrg } from "@/server/services/policy-gate";
import { fmtDate } from "@/lib/dates";
import { naira, num } from "@/lib/money";
import { compensationTypeOn } from "@/lib/payroll/hourly-rates";
import { hourlyPayEnabled, listCompensationTypes, listHourlyRates } from "@/server/services/hourly-pay";
import { options } from "@/server/options";
import { Empty, FormPanel, PageHeader, Section } from "@/components/page";
import { SmartForm } from "@/components/smart-form";
import { ActionButton } from "@/components/action-button";
import { StatusBadge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  approveCompensationTypeAction,
  approveHourlyRateAction,
  cancelCompensationTypeAction,
  cancelHourlyRateAction,
  proposeCompensationTypeAction,
  proposeHourlyRateAction,
  rejectCompensationTypeAction,
  rejectHourlyRateAction,
  setHolidayRecoveryAction,
  setHourlyPayAction,
} from "@/app/actions/hourly-pay";
import { getHolidayRecoverySwitch } from "@/server/services/holiday-recovery";

const SCOPE_LABEL: Record<string, string> = { EMPLOYEE: "One employee", CONTRACT_CATEGORY: "A contract and job role", CATEGORY: "A job role" };

export default async function HourlyPayPage() {
  const ctx = await requirePage("payroll.view");
  const enabled = await hourlyPayEnabled(ctx.orgId);
  const switchRight = can(ctx.role, "settings.manage");
  const production = await isProductionOrg(ctx.orgId); // a production company switches on only through an activation request (legal governance, piece G2)
  if (!enabled)
    return (
      <>
        <PageHeader title="Hourly pay" description="Paying some employees by the hour, at one rate for weekdays, one for weekends and one for public holidays." />
        <Section title="Hourly pay is not switched on for this company">
          <p className="text-sm text-muted-foreground">
            Nothing here is in use. When it is switched on you can agree hourly rates (proposed by the payroll team, approved by a payroll manager) and record who is paid by the hour; the pay run then pays the approved hours of those people at the agreed rates. Until then every employee is paid as before.
          </p>
          {production ? (
            <p className="mt-3 text-sm">
              This is a production company, so hourly pay can be switched on only through an <Link className="text-primary underline" href="/compliance/activation">activation request</Link> (the legal reviews recorded as approved, and a second person to approve).
            </p>
          ) : switchRight ? (
            <div className="mt-3">
              <ActionButton action={setHourlyPayAction.bind(null, true)} confirm="Switch hourly pay on for this company?" variant="success">
                Switch hourly pay on
              </ActionButton>
            </div>
          ) : (
            <p className="mt-3 text-sm">A company administrator can switch it on.</p>
          )}
        </Section>
      </>
    );
  const [{ rates }, { records }, o, recovery] = await Promise.all([listHourlyRates(ctx), listCompensationTypes(ctx), options(ctx), getHolidayRecoverySwitch(ctx)]);
  const propose = can(ctx.role, "payroll.run");
  const approve = can(ctx.role, "payrate.approve");
  const today = new Date();
  const inForce = rates.filter((r) => r.status === "APPROVED" && r.effectiveFrom <= today && (!r.effectiveTo || r.effectiveTo >= today));
  const pending = rates.filter((r) => r.status === "PENDING");
  const history = rates.filter((r) => r.status !== "PENDING");
  const whom = (r: (typeof rates)[number]) =>
    r.scope === "EMPLOYEE" && r.employee
      ? `${r.employee.employeeNumber} — ${r.employee.firstName} ${r.employee.lastName}`
      : r.scope === "CONTRACT_CATEGORY" && r.contract
        ? `${r.contract.contractNumber} — ${r.contract.client.name}: ${r.contract.name}, ${r.category?.name ?? ""}`
        : `${r.category?.name ?? ""} (every employee in the role)`;
  const rateCells = (r: (typeof rates)[number]) => (
    <>
      <TD className="text-right">{naira(num(r.weekdayRate))}</TD>
      <TD className="text-right">{naira(num(r.weekendRate))}</TD>
      <TD className="text-right">{naira(num(r.holidayRate))}</TD>
    </>
  );
  const hourly = records.filter((r) => r.status === "APPROVED");
  const byPerson = new Map<string, typeof records>();
  for (const r of hourly) byPerson.set(r.employeeId, [...(byPerson.get(r.employeeId) ?? []), r]);
  const hourlyNow = [...byPerson.values()].filter((rows) => compensationTypeOn(rows, today) === "HOURLY");
  const pendingTypes = records.filter((r) => r.status === "PENDING");
  return (
    <>
      <PageHeader
        title="Hourly pay"
        description="The hourly rates agreed for weekdays, weekends and public holidays, and who is paid by the hour. The pay run pays the approved hours of the people paid by the hour at these rates; everyone else is paid as before. A rate counts only when a second person has approved it, and nothing is overwritten."
        actions={
          switchRight ? (
            <ActionButton action={setHourlyPayAction.bind(null, false)} confirm="Switch hourly pay off? Nothing already agreed is deleted." variant="outline">
              Switch off
            </ActionButton>
          ) : undefined
        }
      />
      <Section title="Recovery of overpaid holiday pay" description="A holiday paid as not worked, then worked, can mean a person was paid too much (a holiday adjustment with a negative difference).">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <StatusBadge status={recovery.enabled ? "ON" : "OFF"} />
          {recovery.changedBy && recovery.changedAt ? (
            <span className="text-muted-foreground">
              Changed by {recovery.changedBy} on {fmtDate(recovery.changedAt)}: {recovery.reason}
            </span>
          ) : (
            <span className="text-muted-foreground">Never switched on.</span>
          )}
          {switchRight && (recovery.enabled || !production) && (
            <ActionButton action={setHolidayRecoveryAction.bind(null, !recovery.enabled)} reason variant={recovery.enabled ? "outline" : "success"}>
              {recovery.enabled ? "Switch recovery off" : "Switch recovery on"}
            </ActionButton>
          )}
          {production && !recovery.enabled && (
            <Link className="text-primary underline" href="/compliance/activation">
              Ask for it through an activation request
            </Link>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          While it is <b>on</b>, a regular payroll recovers an overpayment (up to the cap on deductions, never below zero net pay, the rest carried to the next payroll) as a Recovery deduction; while it is <b>off</b> nothing is recovered and an overpayment waits for a deduction entered by hand. It is off by default and is changed only with a reason. Recovery takes money out of a person&apos;s pay: in a production company it can be switched on only through an
          activation request, while the legal and payroll-tax review of deductions from wages (P6) is recorded as approved as built, and a second person approves it.
        </p>
      </Section>
      <Section title="Hourly rates in force today" description="The most specific applies: the employee's own, then the contract and job role, then the job role." flush>
        {inForce.length ? (
          <Table>
            <THead>
              <TR>
                <TH>For</TH>
                <TH>Applies to</TH>
                <TH className="text-right">Weekday / hour</TH>
                <TH className="text-right">Weekend / hour</TH>
                <TH className="text-right">Public holiday / hour</TH>
                <TH>From</TH>
              </TR>
            </THead>
            <TBody>
              {inForce.map((r) => (
                <TR key={r.id}>
                  <TD>{SCOPE_LABEL[r.scope]}</TD>
                  <TD>{whom(r)}</TD>
                  {rateCells(r)}
                  <TD>{fmtDate(r.effectiveFrom)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>No hourly rate is in force.</Empty>
        )}
      </Section>
      <Section title={`Rates waiting for approval (${pending.length})`} flush>
        {pending.length ? (
          <Table>
            <THead>
              <TR>
                <TH>Applies to</TH>
                <TH className="text-right">Weekday</TH>
                <TH className="text-right">Weekend</TH>
                <TH className="text-right">Holiday</TH>
                <TH>From</TH>
                <TH>Reason</TH>
                <TH>Proposed by</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {pending.map((r) => (
                <TR key={r.id}>
                  <TD>{whom(r)}</TD>
                  {rateCells(r)}
                  <TD>{fmtDate(r.effectiveFrom)}</TD>
                  <TD className="max-w-xs whitespace-normal text-xs">{r.reason}</TD>
                  <TD className="text-xs">{r.proposedBy}</TD>
                  <TD className="space-x-1 whitespace-nowrap text-right">
                    {approve && r.proposedByUserId !== ctx.userId && (
                      <>
                        <ActionButton action={approveHourlyRateAction.bind(null, r.id)} confirm="Approve this hourly rate? It applies from its date." variant="success">
                          Approve
                        </ActionButton>
                        <ActionButton action={rejectHourlyRateAction.bind(null, r.id)} reason variant="outline">
                          Reject
                        </ActionButton>
                      </>
                    )}
                    {r.proposedByUserId === ctx.userId && (
                      <ActionButton action={cancelHourlyRateAction.bind(null, r.id)} confirm="Withdraw this proposal?" variant="outline">
                        Withdraw
                      </ActionButton>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>Nothing waiting.</Empty>
        )}
      </Section>
      {propose && (
        <FormPanel title="Propose an hourly rate">
          <SmartForm
            columns={3}
            submitLabel="Propose"
            action={proposeHourlyRateAction}
            fields={[
              { name: "scope", label: "The rate is for", type: "select", required: true, options: [{ value: "CATEGORY", label: "A job role (everyone in it)" }, { value: "CONTRACT_CATEGORY", label: "A contract and job role" }, { value: "EMPLOYEE", label: "One employee" }] },
              { name: "categoryId", label: "Job role (job role, or contract and job role)", type: "select", options: o.categories },
              { name: "contractId", label: "Contract (contract and job role only)", type: "select", options: o.contracts },
              { name: "employeeId", label: "Employee (one employee only)", type: "select", options: o.employees },
              { name: "effectiveFrom", label: "From", type: "date", required: true },
              { name: "weekdayRate", label: "Weekday rate per hour (₦)", required: true, placeholder: "e.g. 1000.00" },
              { name: "weekendRate", label: "Weekend rate per hour (₦)", required: true },
              { name: "holidayRate", label: "Public holiday rate per hour (₦)", required: true },
              { name: "reason", label: "Why (what was agreed)", required: true, span: 3 },
            ]}
          />
        </FormPanel>
      )}
      <Section title={`Who is paid by the hour today (${hourlyNow.length})`} description="Everyone else is paid monthly, as before. A change counts from its date, after a second person approves it." flush>
        {hourlyNow.length ? (
          <Table>
            <THead>
              <TR>
                <TH>Employee</TH>
                <TH>Hourly from</TH>
              </TR>
            </THead>
            <TBody>
              {hourlyNow.map((rows) => {
                const latest = [...rows].filter((r) => r.effectiveFrom <= today).sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime())[0];
                return (
                  <TR key={latest.id}>
                    <TD>
                      {latest.employee.employeeNumber} — {latest.employee.firstName} {latest.employee.lastName}
                    </TD>
                    <TD>{fmtDate(latest.effectiveFrom)}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        ) : (
          <Empty>Nobody is paid by the hour.</Empty>
        )}
      </Section>
      <Section title={`How people are paid: waiting for approval (${pendingTypes.length})`} flush>
        {pendingTypes.length ? (
          <Table>
            <THead>
              <TR>
                <TH>Employee</TH>
                <TH>Paid</TH>
                <TH>From</TH>
                <TH>Reason</TH>
                <TH>Proposed by</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {pendingTypes.map((r) => (
                <TR key={r.id}>
                  <TD>
                    {r.employee.employeeNumber} — {r.employee.firstName} {r.employee.lastName}
                  </TD>
                  <TD>{r.type === "HOURLY" ? "By the hour" : "Monthly"}</TD>
                  <TD>{fmtDate(r.effectiveFrom)}</TD>
                  <TD className="max-w-xs whitespace-normal text-xs">{r.reason}</TD>
                  <TD className="text-xs">{r.proposedBy}</TD>
                  <TD className="space-x-1 whitespace-nowrap text-right">
                    {approve && r.proposedByUserId !== ctx.userId && (
                      <>
                        <ActionButton action={approveCompensationTypeAction.bind(null, r.id)} confirm="Approve this? It applies from its date." variant="success">
                          Approve
                        </ActionButton>
                        <ActionButton action={rejectCompensationTypeAction.bind(null, r.id)} reason variant="outline">
                          Reject
                        </ActionButton>
                      </>
                    )}
                    {r.proposedByUserId === ctx.userId && (
                      <ActionButton action={cancelCompensationTypeAction.bind(null, r.id)} confirm="Withdraw this proposal?" variant="outline">
                        Withdraw
                      </ActionButton>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : (
          <Empty>Nothing waiting.</Empty>
        )}
      </Section>
      {propose && (
        <FormPanel title="Change how an employee is paid">
          <SmartForm
            columns={2}
            submitLabel="Propose"
            action={proposeCompensationTypeAction}
            fields={[
              { name: "employeeId", label: "Employee", type: "select", required: true, options: o.employees },
              { name: "type", label: "Paid", type: "select", required: true, options: [{ value: "HOURLY", label: "By the hour" }, { value: "MONTHLY", label: "Monthly" }] },
              { name: "effectiveFrom", label: "From", type: "date", required: true, help: "Not inside a payroll period that is already approved or locked." },
              { name: "reason", label: "Why", required: true },
            ]}
          />
        </FormPanel>
      )}
      {history.length > 0 && (
        <Section title="Rate history" description="Every rate ever proposed. Nothing is overwritten or deleted." flush>
          <Table>
            <THead>
              <TR>
                <TH>Applies to</TH>
                <TH className="text-right">Weekday</TH>
                <TH className="text-right">Weekend</TH>
                <TH className="text-right">Holiday</TH>
                <TH>From</TH>
                <TH>To</TH>
                <TH>Status</TH>
                <TH>Decided by</TH>
              </TR>
            </THead>
            <TBody>
              {history.map((r) => (
                <TR key={r.id}>
                  <TD>{whom(r)}</TD>
                  {rateCells(r)}
                  <TD>{fmtDate(r.effectiveFrom)}</TD>
                  <TD>{fmtDate(r.effectiveTo)}</TD>
                  <TD>
                    <StatusBadge status={r.status} />
                  </TD>
                  <TD className="text-xs">{r.decidedBy ?? "—"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Section>
      )}
    </>
  );
}
