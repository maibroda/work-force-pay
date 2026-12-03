/**
 * Benchmark of the HR analytics pages on a synthetic company (HR analytics A8). INVENTED DATA ONLY.
 *
 * It builds one company of BENCH_EMPLOYEES people (default 3,000, the payroll target) with six months of attendance (one register row for every person for every day), overtime, invoices, exits, payroll runs and
 * targets, then times every analytics report as a company administrator would open it, and prints a table. The page target is 3 seconds for 95% of requests.
 *
 * It WRITES a lot of rows, so it refuses to run unless the database name contains "bench" or "scratch". Make one first, point DATABASE_URL at it, apply the migrations, then run it:
 *
 *   docker exec workforcepay-db psql -U postgres -c "CREATE DATABASE wfp_bench"
 *   DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/wfp_bench npx prisma migrate deploy
 *   DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/wfp_bench npm run bench:analytics
 *
 * Nothing here is part of the application or of the test suite.
 */
import "dotenv/config";

const url = process.env.DATABASE_URL ?? "";
const dbName = (() => {
  try {
    return new URL(url).pathname.replace(/^\//, "");
  } catch {
    return "";
  }
})();
if (!/bench|scratch/i.test(dbName)) {
  console.error(`Refusing to run: the database "${dbName}" is not a throwaway one (its name must contain "bench" or "scratch"). This script writes hundreds of thousands of rows.`);
  process.exit(1);
}

const N = Number(process.env.BENCH_EMPLOYEES ?? 3000);
const RUNS = Number(process.env.BENCH_RUNS ?? 3);
const TODAY = "2026-12-03";
const MONTH = "2026-11";
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const addDays = (s: string, n: number) => new Date(day(s).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const chunks = <T>(rows: T[], size: number): T[][] => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));

async function main() {
  const { db } = await import("../src/lib/db");
  const t0 = Date.now();
  const stamp = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;

  // BENCH_REUSE=1 times the pages again on the company built by an earlier run (building takes a quarter of an hour), instead of building another
  const reuse = process.env.BENCH_REUSE === "1";
  let orgId = "";
  if (reuse) {
    orgId = (await db.organization.findFirstOrThrow({ where: { name: { startsWith: "Bench company" } }, orderBy: { createdAt: "desc" } })).id;
    console.log(`Using the company built earlier in "${dbName}".
`);
  } else {
  console.log(`Building a company of ${N} employees in "${dbName}" ...`);
  const code = `BENCH${Date.now().toString(36).toUpperCase()}`;
  const org = await db.organization.create({ data: { name: `Bench company ${code}`, code } });
  orgId = org.id;
  const cat = await db.employeeCategory.create({ data: { organizationId: orgId, code: "GUARD", name: "Security Guard" } });
  const CLIENTS = 50;
  const BEATS_PER_CLIENT = 4;

  const clients = await Promise.all(Array.from({ length: CLIENTS }, (_, i) => db.client.create({ data: { organizationId: orgId, code: `C${pad(i, 3)}`, name: `Client ${i}` } })));
  const contracts = await Promise.all(clients.map((c, i) => db.contract.create({ data: { organizationId: orgId, clientId: c.id, contractNumber: `K-${pad(i, 3)}`, name: "Guarding", startDate: day("2025-01-01") } })));
  const beats: Array<{ id: string; clientId: string; contractId: string }> = [];
  for (const [i, c] of clients.entries()) {
    for (let b = 0; b < BEATS_PER_CLIENT; b++) {
      const beat = await db.beat.create({ data: { organizationId: orgId, clientId: c.id, contractId: contracts[i].id, code: `B${pad(i, 3)}${b}`, name: `Site ${i}-${b}`, approvedStrength: Math.ceil(N / (CLIENTS * BEATS_PER_CLIENT)) } as never });
      beats.push({ id: beat.id, clientId: c.id, contractId: contracts[i].id });
    }
  }

  // payroll: twelve months of periods; approved runs for the first eleven
  const periods = [];
  for (let m = 1; m <= 12; m++) {
    const p = await db.payrollPeriod.create({ data: { organizationId: orgId, name: `2026-${pad(m)}`, year: 2026, month: m, startDate: day(`2026-${pad(m)}-01`), endDate: day(`2026-${pad(m)}-28`) } });
    periods.push(p);
  }
  const runs = [];
  for (const [i, p] of periods.slice(0, 11).entries()) runs.push(await db.payrollRun.create({ data: { organizationId: orgId, periodId: p.id, runNumber: 1, status: "APPROVED", type: "REGULAR", totalEmployerCost: (N * (90_000 + i * 100)).toFixed(2) } as never }));

  // employees: 10% have left, spread over the last year
  const emps: Array<{ id: string; beat: number; left: string | null }> = [];
  for (const part of chunks(Array.from({ length: N }, (_, i) => i), 1000)) {
    const rows = part.map((i) => {
      const left = i % 10 === 0 ? addDays("2026-01-15", (i * 7) % 300) : null;
      return { id: `bench-e-${code}-${i}`, organizationId: orgId, employeeNumber: `E${pad(i, 6)}`, firstName: `Bench${i}`, lastName: "Employee", employmentDate: day(addDays("2022-01-03", (i * 3) % 1500)), categoryId: cat.id, status: left ? "EXITED" : "ACTIVE", exitDate: left ? day(left) : null };
    });
    await db.employee.createMany({ data: rows as never });
    for (const r of rows) emps.push({ id: r.id, beat: Number(r.id.split("-").pop()) % beats.length, left: left0(r.exitDate) });
  }
  function left0(d: Date | null) {
    return d ? d.toISOString().slice(0, 10) : null;
  }
  for (const part of chunks(emps, 2000)) {
    await db.employmentContract.createMany({ data: part.map((e, i) => ({ organizationId: orgId, contractNumber: `EC-${e.id}`, employeeId: e.id, type: i % 40 === 0 ? "FIXED_TERM" : "PERMANENT", jobTitle: "Guard", startDate: day("2022-01-03"), endDate: e.left ? day(e.left) : null, createdBy: "bench" })) as never });
    await db.deployment.createMany({ data: part.filter((e) => !e.left).map((e) => ({ organizationId: orgId, employeeId: e.id, clientId: beats[e.beat].clientId, contractId: beats[e.beat].contractId, beatId: beats[e.beat].id, categoryId: cat.id, startDate: day("2025-06-01") })) as never });
  }
  await db.exitRecord.createMany({ data: emps.filter((e) => e.left).map((e) => ({ organizationId: orgId, employeeId: e.id, exitType: "RESIGNATION", noticeDate: day(addDays(e.left!, -30)), lastWorkingDate: day(e.left!), reason: "Bench", initiatedBy: "bench", status: "APPROVED", reasonCategory: "BETTER_PAY" })) as never });
  console.log(`  people, contracts, deployments and exits built (${stamp()})`);

  // attendance: every working person, every day, June to November 2026
  const from = "2026-06-01";
  const days = 183;
  let regRows = 0;
  for (let d = 0; d < days; d++) {
    const date = day(addDays(from, d));
    const dateIso = addDays(from, d);
    const rows = emps
      .filter((e) => !e.left || e.left > dateIso)
      .map((e, k) => ({ organizationId: orgId, date, employeeId: e.id, clientId: beats[e.beat].clientId, contractId: beats[e.beat].contractId, beatId: beats[e.beat].id, categoryId: cat.id, attendanceStatus: (k + d) % 23 === 0 ? "ABSENT" : (k + d) % 31 === 0 ? "LATE" : "PRESENT", recordedBy: "bench" }));
    regRows += rows.length;
    for (const part of chunks(rows, 5000)) await db.workRegister.createMany({ data: part as never });
    if (d % 30 === 0) console.log(`  attendance day ${d + 1}/${days} (${regRows} rows, ${stamp()})`);
  }

  // overtime: a fifth of the people, a few records a month
  const otRows = [];
  for (let m = 6; m <= 11; m++) {
    const period = periods[m - 1];
    for (const [i, e] of emps.entries()) {
      if (i % 5 !== 0 || e.left) continue;
      for (let k = 0; k < 3; k++) otRows.push({ organizationId: orgId, employeeId: e.id, clientId: beats[e.beat].clientId, contractId: beats[e.beat].contractId, beatId: beats[e.beat].id, periodId: period.id, date: day(`2026-${pad(m)}-${pad(5 + k * 7)}`), hours: "4.00", amount: "8000.00", createdBy: "bench", status: "APPROVED" });
    }
  }
  for (const part of chunks(otRows, 5000)) await db.overtime.createMany({ data: part as never });

  // invoices: one per client per month for eleven months
  const inv = [];
  for (const [ri, run] of runs.entries()) {
    for (const [ci, c] of clients.entries()) inv.push({ organizationId: orgId, clientId: c.id, runId: run.id, periodId: periods[ri].id, invoiceNumber: `INV-${pad(ri)}-${pad(ci, 3)}`, invoiceDate: day(`2026-${pad(ri + 1)}-28`), dueDate: day(`2026-${pad(ri + 1)}-28`), subtotal: "1500000.00", totalAmount: "1612500.00", createdBy: "bench", status: "ISSUED" });
  }
  for (const part of chunks(inv, 2000)) await db.clientInvoice.createMany({ data: part as never });

  // targets
  for (const [metricId, value] of [["absenteeism-rate", "5"], ["post-coverage", "95"], ["time-to-fill", "30"]] as const) await db.metricTarget.create({ data: { organizationId: orgId, metricId, value, effectiveFrom: day("2026-01-01"), setBy: "bench", setByUserId: "bench" } });
  console.log(`Built: ${N} employees, ${regRows} register rows, ${otRows.length} overtime rows, ${inv.length} invoices (${stamp()}).\n`);
  }

  // time every page
  const { executiveDashboard } = await import("../src/server/services/hr-metrics");
  const { recruitmentReport } = await import("../src/server/services/recruitment-analytics");
  const { productivityReport } = await import("../src/server/services/productivity");
  const { hrInvestmentReport } = await import("../src/server/services/hr-investment");
  const { retentionReport } = await import("../src/server/services/hire-retention");
  const { scorecard } = await import("../src/server/services/scorecard");
  const { raiseAlerts } = await import("../src/server/services/analytics-alerts");
  const { analyticsReport } = await import("../src/server/services/analytics-reports");
  const ctx = { userId: "bench-user", orgId, role: "COMPANY_ADMIN" as const, name: "Bench Admin", email: "bench@bench.test", employeeId: null };

  const cases: Array<[string, () => Promise<unknown>]> = [
    ["Executive dashboard", () => executiveDashboard(ctx, MONTH)],
    ["Recruitment", () => recruitmentReport(ctx, MONTH, TODAY)],
    ["Productivity (no sickness detail)", () => productivityReport(ctx, MONTH, TODAY, { sickness: false })],
    ["Workforce cost and HR investment", () => hrInvestmentReport(ctx, MONTH, TODAY)],
    ["Turnover and retention", () => retentionReport(ctx, MONTH, TODAY)],
    ["HR scorecard (live)", () => scorecard(ctx, MONTH, TODAY)],
    ["Alerts check", () => raiseAlerts(ctx, MONTH, TODAY)],
    ["Scorecard download (table)", () => analyticsReport(ctx, "analytics-scorecard", { month: MONTH })],
  ];
  const rows: string[] = [];
  for (const [name, fn] of cases) {
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) {
      const s = performance.now();
      await fn();
      times.push(performance.now() - s);
    }
    times.sort((a, b) => a - b);
    const fmt = (ms: number) => `${(ms / 1000).toFixed(2)}s`;
    rows.push(`| ${name} | ${fmt(times[0])} | ${fmt(times[Math.floor(times.length / 2)])} | ${fmt(times[times.length - 1])} | ${times[times.length - 1] <= 3000 ? "within 3s" : "OVER 3s"} |`);
  }
  console.log(`Analytics pages on ${N} employees, month ${MONTH} (${RUNS} runs each; the first run is cold):\n`);
  console.log("| Page | Fastest | Median | Slowest | Against the 3-second target |");
  console.log("|---|---|---|---|---|");
  for (const r of rows) console.log(r);
  console.log(`\nMemory in use: ${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MB.`);
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
