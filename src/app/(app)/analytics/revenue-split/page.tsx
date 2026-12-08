import { requirePage } from "@/lib/auth/session";
import { koboToNumber, type Kobo } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import { options } from "@/server/options";
import { BusinessError } from "@/server/services/_base";
import { defaultRevenueRange, revenueSplit, type RevenueResult } from "@/server/services/revenue-split";
import { Empty, FilterBar, FilterField, KV, PageHeader, Section } from "@/components/page";
import { Input, Select } from "@/components/ui/input";
import { Table, TBody, TD, TFoot, TH, THead, TR } from "@/components/ui/table";

/** Naira with kobo; a negative amount in brackets and red, as the profitability pages show a loss. */
const money = (k: Kobo) => (k < 0 ? `(${naira(Math.abs(koboToNumber(k)))})` : naira(koboToNumber(k)));
const tone = (k: Kobo) => (k < 0 ? "text-red-700" : "");
/** A ratio held in hundredths of a percent, as "72.56%"; "—" when nothing was invoiced (that is not the same as 0%). */
const pct = (h: number | null) => (h === null ? "—" : `${(h / 100).toFixed(2)}%`);
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });

export default async function RevenueSplitPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requirePage("analytics.view");
  const sp = await searchParams;
  const [o, def] = await Promise.all([options(ctx), defaultRevenueRange(ctx)]);
  const from = sp.from || def.from;
  const to = sp.to || def.to;

  let r: RevenueResult | null = null;
  let problem: string | null = null;
  try {
    r = await revenueSplit(ctx, { from, to, clientId: sp.clientId || undefined });
  } catch (e) {
    if (e instanceof BusinessError) problem = e.message;
    else throw e;
  }

  return (
    <>
      <PageHeader
        title="Recognised, invoiced and collected revenue"
        description="Three different questions, side by side for each client and month. Recognised is the service delivered; invoiced is what was billed; collected is cash that came in. This page only reads; it changes nothing."
      />
      <FilterBar>
        <FilterField label="From month">
          <Input type="month" name="from" defaultValue={from} />
        </FilterField>
        <FilterField label="To month">
          <Input type="month" name="to" defaultValue={to} />
        </FilterField>
        <FilterField label="Client">
          <Select name="clientId" defaultValue={sp.clientId ?? ""} className="min-w-56">
            <option value="">All clients</option>
            {o.clients.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
        </FilterField>
      </FilterBar>

      {problem && <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{problem}</p>}

      {r && (
        <>
          <Section title="Over the months shown">
            <KV
              cols={4}
              items={[
                ["Recognised (service delivered)", money(r.total.recognised)],
                ["Invoiced, before VAT", money(r.total.invoiced)],
                ["Unbilled (delivered, not yet invoiced)", <span key="u" className={tone(r.total.unbilled)}>{money(r.total.unbilled)}</span>],
                ["Collected (cash)", money(r.total.collected)],
                ["Invoiced, with VAT", money(r.total.invoicedWithVat)],
                ["Tax withheld by clients", money(r.total.whtApplied)],
                ["Deductions applied by clients", money(r.total.deductions)],
                ["Received but not yet applied to an invoice", money(r.heldUnapplied)],
              ]}
            />
            <div className="mt-3 space-y-1 text-xs text-muted-foreground">
              <p>
                {r.runsIncluded} locked or paid payroll{r.runsIncluded === 1 ? "" : "s"} read. Recognised is the verified days worked at the contract rate in force, before VAT, taken from locked or paid payrolls (the same figures as
                Profitability by month), plus debit notes and less credit notes in the month each note is issued.
              </p>
              <p>
                Invoiced counts posted invoices only (not drafts, drafts awaiting approval or cancelled invoices), before VAT, plus the same notes. Unbilled is delivered less invoiced, so notes do not change it. Tax a client withholds is a tax credit
                against what they owe, not cash and not a cut in revenue, so it is shown beside collected and never added to it.
              </p>
              <p>
                Collection ratio = cash, tax withheld and client deductions settled in the month, divided by invoices posted that month including VAT. It is not matched invoice by invoice, so a month that collects earlier invoices can pass
                100%, and a month with no invoice shows a dash. Totals are worked from the summed amounts, not averaged. The cash-only ratio leaves out tax withheld and deductions.
              </p>
              <p>An agreed deduction for an uncovered post is not recorded anywhere in the application yet, so it is not subtracted here except through a credit note.</p>
            </div>
            {r.monthsWithoutPayroll.length > 0 && (
              <p className="mt-2 text-xs text-amber-800">No locked or paid payroll for: {r.monthsWithoutPayroll.map(monthLabel).join(", ")}. Nothing is recognised in those months yet, which is not the same as no service delivered.</p>
            )}
            {r.unlockedRuns > 0 && (
              <p className="mt-2 text-xs text-amber-800">
                {r.unlockedRuns} payroll{r.unlockedRuns === 1 ? " in these months is" : "s in these months are"} not locked yet, so {r.unlockedRuns === 1 ? "its" : "their"} service is not counted until {r.unlockedRuns === 1 ? "it is" : "they are"} locked.
              </p>
            )}
          </Section>

          {!r.clients.length ? (
            <Empty>No billing, invoices or receipts in these months for the client shown.</Empty>
          ) : (
            <>
              <Section title="By client and month" description="Each client has one row per measure. Amounts in brackets and red are negative (a credit note larger than the month, or more invoiced than delivered)." flush>
                <Table>
                  <THead>
                    <TR>
                      <TH>Client</TH>
                      <TH>Measure</TH>
                      {r.months.map((m) => (
                        <TH key={m} className="text-right">
                          {monthLabel(m)}
                        </TH>
                      ))}
                      <TH className="text-right">Total</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {r.clients.flatMap((c) => [
                      ...(
                        [
                          ["Recognised", (m: string) => c.byMonth[m].recognised, c.total.recognised],
                          ["Invoiced (before VAT)", (m: string) => c.byMonth[m].invoiced, c.total.invoiced],
                          ["Unbilled in the month", (m: string) => c.byMonth[m].unbilled, c.total.unbilled],
                          ["Unbilled, running", (m: string) => c.unbilledRunning[m], null],
                          ["Collected (cash)", (m: string) => c.byMonth[m].collected, c.total.collected],
                          ["Tax withheld and deductions", (m: string) => c.byMonth[m].settledOtherwise, c.total.settledOtherwise],
                        ] as Array<[string, (m: string) => Kobo, Kobo | null]>
                      ).map(([label, pick, total], i) => (
                        <TR key={`${c.clientId}-${label}`} className={i === 0 ? "border-t-2" : ""}>
                          <TD className="font-medium">{i === 0 ? c.clientName : ""}</TD>
                          <TD className="text-muted-foreground">{label}</TD>
                          {r!.months.map((m) => (
                            <TD key={m} className={`text-right tabular-nums ${tone(pick(m))}`}>
                              {pick(m) === 0 ? "—" : money(pick(m))}
                            </TD>
                          ))}
                          <TD className={`text-right font-semibold tabular-nums ${total === null ? "" : tone(total)}`}>{total === null ? "" : total === 0 ? "—" : money(total)}</TD>
                        </TR>
                      )),
                      <TR key={`${c.clientId}-ratio`}>
                        <TD />
                        <TD className="text-muted-foreground">Collection ratio (settled / invoiced with VAT)</TD>
                        {r!.months.map((m) => (
                          <TD key={m} className="text-right tabular-nums">
                            {pct(c.byMonth[m].collectionRatioHundredths)}
                          </TD>
                        ))}
                        <TD className="text-right font-semibold tabular-nums">{pct(c.total.collectionRatioHundredths)}</TD>
                      </TR>,
                      <TR key={`${c.clientId}-cashratio`}>
                        <TD />
                        <TD className="text-muted-foreground">Cash-only ratio</TD>
                        {r!.months.map((m) => (
                          <TD key={m} className="text-right tabular-nums">
                            {pct(c.byMonth[m].cashRatioHundredths)}
                          </TD>
                        ))}
                        <TD className="text-right tabular-nums">{pct(c.total.cashRatioHundredths)}</TD>
                      </TR>,
                    ])}
                  </TBody>
                  <TFoot>
                    {(
                      [
                        ["Recognised", (m: string) => r!.monthTotals[m].recognised, r.total.recognised],
                        ["Invoiced (before VAT)", (m: string) => r!.monthTotals[m].invoiced, r.total.invoiced],
                        ["Unbilled in the month", (m: string) => r!.monthTotals[m].unbilled, r.total.unbilled],
                        ["Collected (cash)", (m: string) => r!.monthTotals[m].collected, r.total.collected],
                      ] as Array<[string, (m: string) => Kobo, Kobo]>
                    ).map(([label, pick, total], i) => (
                      <TR key={label} className="font-semibold">
                        <TD>{i === 0 ? "All clients shown" : ""}</TD>
                        <TD>{label}</TD>
                        {r!.months.map((m) => (
                          <TD key={m} className={`text-right tabular-nums ${tone(pick(m))}`}>
                            {pick(m) === 0 ? "—" : money(pick(m))}
                          </TD>
                        ))}
                        <TD className={`text-right tabular-nums ${tone(total)}`}>{total === 0 ? "—" : money(total)}</TD>
                      </TR>
                    ))}
                    <TR className="font-semibold">
                      <TD />
                      <TD>Collection ratio</TD>
                      {r.months.map((m) => (
                        <TD key={m} className="text-right tabular-nums">
                          {pct(r!.monthTotals[m].collectionRatioHundredths)}
                        </TD>
                      ))}
                      <TD className="text-right tabular-nums">{pct(r.total.collectionRatioHundredths)}</TD>
                    </TR>
                  </TFoot>
                </Table>
              </Section>
            </>
          )}
        </>
      )}
    </>
  );
}
