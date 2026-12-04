import { requirePage } from "@/lib/auth/session";
import { koboToNumber, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import { options } from "@/server/options";
import { BusinessError } from "@/server/services/_base";
import { defaultTrendRange, profitabilityTrend, type TrendResult } from "@/server/services/profitability-trend";
import { Empty, FilterBar, FilterField, KV, PageHeader, Section } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/input";
import { Table, TBody, TD, TFoot, TH, THead, TR } from "@/components/ui/table";

/** Naira with kobo; a loss in brackets, as the Contract profitability page shows it. */
const money = (k: Kobo) => (k < 0 ? `(${naira(Math.abs(koboToNumber(k)))})` : naira(koboToNumber(k)));
/** A margin held in hundredths of a percent, as "18.00%"; "—" when there is no revenue. */
const pct = (h: number | null) => (h === null ? "—" : `${(h / 100).toFixed(2)}%`);
const tone = (k: Kobo) => (k < 0 ? "text-red-700" : "");
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export default async function ProfitabilityTrendPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const [o, def] = await Promise.all([options(ctx), defaultTrendRange(ctx)]);
  const from = sp.from || def.from;
  const to = sp.to || def.to;
  const thresholdPct = sp.threshold ?? "0";

  let r: TrendResult | null = null;
  let problem: string | null = null;
  try {
    r = await profitabilityTrend(ctx, { from, to, contractId: sp.contractId || undefined, beatId: sp.beatId || undefined, thresholdPct });
  } catch (e) {
    if (e instanceof BusinessError) problem = e.message;
    else throw e;
  }

  return (
    <>
      <PageHeader
        title="Profitability by month"
        description="Each contract's revenue, cost and contribution month by month, from payrolls that are locked or paid. The figures are the Contract profitability page's, added up: a payroll that is still being prepared is never counted. This page only reads; it changes nothing."
      />
      <FilterBar>
        <FilterField label="From month">
          <Input type="month" name="from" defaultValue={from} />
        </FilterField>
        <FilterField label="To month">
          <Input type="month" name="to" defaultValue={to} />
        </FilterField>
        <FilterField label="Contract">
          <Select name="contractId" defaultValue={sp.contractId ?? ""} className="min-w-56">
            <option value="">All contracts</option>
            {o.contracts.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Site">
          <Select name="beatId" defaultValue={sp.beatId ?? ""} className="min-w-56">
            <option value="">All sites</option>
            {o.beats.map((b) => (
              <option key={b.value} value={b.value}>
                {b.label}
              </option>
            ))}
          </Select>
        </FilterField>
        <FilterField label="Flag when net margin is below (%)">
          <Input type="text" inputMode="decimal" name="threshold" defaultValue={thresholdPct} className="w-24" />
        </FilterField>
      </FilterBar>

      {problem && <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{problem}</p>}

      {r && (
        <>
          <Section title="Over the months shown">
            <KV
              cols={4}
              items={[
                ["Revenue", money(r.total.revenue)],
                ["Gross contribution", `${money(r.total.grossContribution)} (${pct(r.total.grossMarginHundredths)})`],
                ["Net contribution after back office", <span key="n" className={tone(r.total.netContribution)}>{`${money(r.total.netContribution)} (${pct(r.total.netMarginHundredths)})`}</span>],
                ["Contracts flagged", `${r.unprofitableCount} of ${r.contracts.length}`],
              ]}
            />
            <p className="mt-3 text-xs text-muted-foreground">
              {r.runsIncluded} locked or paid payroll{r.runsIncluded === 1 ? "" : "s"} read. A contract is flagged when its net margin over these months is below {r.thresholdPct}% of revenue; at 0 that means it loses money after
              the back office charge. The threshold is only for this view and is not saved.
            </p>
            {r.monthsWithoutPayroll.length > 0 && (
              <p className="mt-2 text-xs text-amber-800">No locked or paid payroll for: {r.monthsWithoutPayroll.map(monthLabel).join(", ")}. Those months show nothing, which is not the same as no revenue.</p>
            )}
          </Section>

          {!r.contracts.length ? (
            <Empty>No billed contracts in locked or paid payrolls for these months and filters.</Empty>
          ) : (
            <>
              <Section title="Net contribution by contract and month" description="Net contribution after the back office charge, with its margin on revenue. A loss is in brackets and red." flush>
                <Table>
                  <THead>
                    <TR>
                      <TH>Contract</TH>
                      {r.months.map((m) => (
                        <TH key={m} className="text-right">
                          {monthLabel(m)}
                        </TH>
                      ))}
                      <TH className="text-right">Total</TH>
                      <TH />
                    </TR>
                  </THead>
                  <TBody>
                    {r.contracts.map((c) => (
                      <TR key={c.contractId}>
                        <TD>
                          <div className="font-medium">{c.contractName}</div>
                          <div className="text-xs text-muted-foreground">
                            {c.clientName} · <span className="font-mono">{c.contractNumber}</span>
                          </div>
                        </TD>
                        {r!.months.map((m) => {
                          const l = c.byMonth[m];
                          const empty = l.revenue === 0 && l.cost + l.otherCosts === 0;
                          return (
                            <TD key={m} className={`text-right tabular-nums ${tone(l.netContribution)}`}>
                              {empty ? (
                                "—"
                              ) : (
                                <>
                                  <div>{money(l.netContribution)}</div>
                                  <div className="text-xs text-muted-foreground">{pct(l.netMarginHundredths)}</div>
                                </>
                              )}
                            </TD>
                          );
                        })}
                        <TD className={`text-right font-semibold tabular-nums ${tone(c.total.netContribution)}`}>
                          <div>{money(c.total.netContribution)}</div>
                          <div className="text-xs font-normal text-muted-foreground">{pct(c.total.netMarginHundredths)}</div>
                        </TD>
                        <TD>{c.unprofitable ? <Badge tone="red">Below {r!.thresholdPct}%</Badge> : c.unprofitableMonths.length ? <Badge tone="amber">{c.unprofitableMonths.length} month(s) below</Badge> : null}</TD>
                      </TR>
                    ))}
                  </TBody>
                  <TFoot>
                    <TR className="font-semibold">
                      <TD>All contracts shown</TD>
                      {r.months.map((m) => (
                        <TD key={m} className={`text-right tabular-nums ${tone(r!.monthTotals[m].netContribution)}`}>
                          {r!.monthTotals[m].revenue === 0 && r!.monthTotals[m].cost === 0 ? "—" : money(r!.monthTotals[m].netContribution)}
                        </TD>
                      ))}
                      <TD className={`text-right tabular-nums ${tone(r.total.netContribution)}`}>{money(r.total.netContribution)}</TD>
                      <TD />
                    </TR>
                  </TFoot>
                </Table>
              </Section>

              <Section title="Revenue, cost and contribution over the months shown" description="Back office is a charge on the whole contract, so the sites below show gross contribution only; they add up to the contract's gross contribution." flush>
                {r.contracts.map((c) => (
                  <div key={c.contractId} className="border-b last:border-b-0">
                    <Table>
                      <THead>
                        <TR>
                          <TH>
                            {c.contractName} <span className="font-normal text-muted-foreground">· {c.clientName}</span>
                          </TH>
                          <TH className="text-right">Revenue</TH>
                          <TH className="text-right">Operatives&apos; pay</TH>
                          <TH className="text-right">Other employer costs</TH>
                          <TH className="text-right">Gross contribution</TH>
                          <TH className="text-right">Gross margin</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {c.sites.map((s) => (
                          <TR key={s.beatId ?? "none"}>
                            <TD>{s.beatName}</TD>
                            <TD className="text-right tabular-nums">{money(s.revenue)}</TD>
                            <TD className="text-right tabular-nums">{money(s.cost)}</TD>
                            <TD className="text-right tabular-nums">{money(s.otherCosts)}</TD>
                            <TD className={`text-right tabular-nums ${tone(s.grossContribution)}`}>{money(s.grossContribution)}</TD>
                            <TD className="text-right tabular-nums">{pct(s.grossMarginHundredths)}</TD>
                          </TR>
                        ))}
                      </TBody>
                      <TFoot>
                        <TR className="font-semibold">
                          <TD>Contract total (back office {money(c.total.backOfficeCharges)}, net {money(c.total.netContribution)})</TD>
                          <TD className="text-right tabular-nums">{money(c.total.revenue)}</TD>
                          <TD className="text-right tabular-nums">{money(c.total.cost)}</TD>
                          <TD className="text-right tabular-nums">{money(c.total.otherCosts)}</TD>
                          <TD className={`text-right tabular-nums ${tone(c.total.grossContribution)}`}>{money(c.total.grossContribution)}</TD>
                          <TD className="text-right tabular-nums">{pct(c.total.grossMarginHundredths)}</TD>
                        </TR>
                      </TFoot>
                    </Table>
                  </div>
                ))}
              </Section>
            </>
          )}
        </>
      )}
    </>
  );
}
