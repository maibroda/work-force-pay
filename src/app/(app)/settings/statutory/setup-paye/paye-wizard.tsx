"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Textarea } from "@/components/ui/input";
import { toast } from "@/components/toaster";
import { checkPayeSetupAction, previewPayeSetupAction, saveDraftPayeAction } from "@/app/actions/payroll";
import { parseBandLines, parseExemptionLines, parseReliefLines, RELIEF_KIND_LIST, type PayeSetupInput, type PreviewResult, type SetupIssue } from "@/lib/payroll/paye-setup";

const num = (s: string): number | null => (s.trim() === "" ? null : Number(s));
const naira = (n: number) => n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * The guided first PAYE setup: 1 jurisdiction and source, 2 effective date, 3 the schedule, 4 check, 5 preview, 6 save as a draft. Nothing is built in: every figure is typed from the tax adviser's
 * schedule. The check and the preview run on the server and write nothing; only the last button saves, and what it saves is switched off until HR and Finance have verified it.
 */
export function PayeWizard() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [f, setF] = useState({ code: "", name: "", version: "", legalBasis: "", effectiveFrom: "", bands: "", reliefs: "", exemptions: "", payeDueDay: "", annualReturnMonth: "", annualReturnDay: "", latePenaltyPct: "" });
  const [sample, setSample] = useState({ regularTaxable: "", irregularTaxable: "0", employeePension: "0", basic: "", annualRent: "" });
  const [issues, setIssues] = useState<{ errors: SetupIssue[]; warnings: SetupIssue[] } | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
    setIssues(null);
    setPreview(null);
  };

  /** What was typed, as the structured schedule; line problems are returned with it, so nothing is guessed. */
  const build = (): { input: PayeSetupInput; lineProblems: SetupIssue[] } => {
    const b = parseBandLines(f.bands);
    const r = parseReliefLines(f.reliefs);
    const x = parseExemptionLines(f.exemptions);
    return {
      lineProblems: [...b.problems, ...r.problems, ...x.problems],
      input: { code: f.code, name: f.name, version: f.version, legalBasis: f.legalBasis, effectiveFrom: f.effectiveFrom, bands: b.value, reliefs: r.value, exemptions: x.value, payeDueDay: num(f.payeDueDay), annualReturnMonth: num(f.annualReturnMonth), annualReturnDay: num(f.annualReturnDay), latePenaltyPct: num(f.latePenaltyPct) },
    };
  };

  const check = () =>
    start(async () => {
      const { input, lineProblems } = build();
      if (lineProblems.length) return setIssues({ errors: lineProblems, warnings: [] });
      const r = await checkPayeSetupAction(input);
      if (!r.ok) return toast(false, r.error ?? "The check failed.");
      setIssues(r.data as { errors: SetupIssue[]; warnings: SetupIssue[] });
    });
  const runPreview = () =>
    start(async () => {
      const { input, lineProblems } = build();
      if (lineProblems.length) return setIssues({ errors: lineProblems, warnings: [] });
      const r = await previewPayeSetupAction(input, { regularTaxable: Number(sample.regularTaxable), irregularTaxable: Number(sample.irregularTaxable || 0), employeePension: Number(sample.employeePension || 0), basic: Number(sample.basic || 0), annualRent: sample.annualRent.trim() === "" ? null : Number(sample.annualRent) });
      if (!r.ok) return toast(false, r.error ?? "The sample could not be worked.");
      setPreview(r.data as PreviewResult);
    });
  const save = () =>
    start(async () => {
      const { input, lineProblems } = build();
      if (lineProblems.length) return setIssues({ errors: lineProblems, warnings: [] });
      const r = await saveDraftPayeAction(input);
      if (!r.ok) return toast(false, r.error ?? "It could not be saved.");
      toast(true, r.message ?? "Saved as a draft.");
      router.refresh();
    });

  const field = (k: keyof typeof f, label: string, opts: { type?: string; help?: string; placeholder?: string } = {}) => (
    <div>
      <Label htmlFor={`w-${k}`}>{label}</Label>
      <Input id={`w-${k}`} type={opts.type ?? "text"} value={f[k]} onChange={set(k)} placeholder={opts.placeholder} />
      {opts.help && <p className="mt-1 text-xs text-muted-foreground">{opts.help}</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">1. Jurisdiction and source</h2>
        <p className="text-sm text-muted-foreground">Federal Republic of Nigeria: personal income tax (PAYE). The rule is national; each employee&apos;s state of residence only decides where their PAYE is remitted. Nothing here is pre-filled: type the schedule from your tax adviser&apos;s source.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          {field("code", "Rule code", { placeholder: "e.g. PAYE" })}
          {field("name", "Rule name")}
          {field("version", "Version label", { help: "For example the year it starts." })}
        </div>
        {field("legalBasis", "Legal basis: the law, section, gazette or circular this comes from", { help: "Required. It is sent with the rule when it is put forward for HR and Finance to verify." })}
      </section>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">2. Effective date</h2>
        {field("effectiveFrom", "The rule applies from", { type: "date" })}
      </section>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">3. The schedule</h2>
        <div>
          <Label htmlFor="w-bands">Bands: one per line as lower limit, upper limit, rate %</Label>
          <Textarea id="w-bands" rows={6} value={f.bands} onChange={set("bands")} placeholder={"0,100000,5\n100000,300000,10\n300000,,20"} />
          <p className="mt-1 text-xs text-muted-foreground">Leave the upper limit blank on the top band. The example is invented. Bands must start at 0 and join up with no gap or overlap.</p>
        </div>
        <div>
          <Label htmlFor="w-reliefs">Reliefs: one per line as code, name, kind, rate, amount, cap (the last three may be blank)</Label>
          <Textarea id="w-reliefs" rows={4} value={f.reliefs} onChange={set("reliefs")} placeholder="CODE, Name, FIXED_ANNUAL,, 100000" />
          <p className="mt-1 text-xs text-muted-foreground">Kinds: {RELIEF_KIND_LIST.join(", ")}. Optional.</p>
        </div>
        <div>
          <Label htmlFor="w-exemptions">Exemptions: one per line as code, description, annual gross ceiling</Label>
          <Textarea id="w-exemptions" rows={3} value={f.exemptions} onChange={set("exemptions")} placeholder="CODE, Description, 360000" />
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          {field("payeDueDay", "PAYE due day (1 to 28)", { type: "number" })}
          {field("annualReturnMonth", "Annual return month", { type: "number" })}
          {field("annualReturnDay", "Annual return day", { type: "number" })}
          {field("latePenaltyPct", "Late penalty %", { type: "number" })}
        </div>
        <p className="text-xs text-muted-foreground">Filing dates and the late penalty are optional; leave blank until your adviser confirms them.</p>
      </section>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">4. Check the schedule</h2>
        <Button type="button" onClick={check} disabled={pending}>Check the schedule</Button>
        {issues && (
          <div aria-live="polite" className="space-y-2 text-sm">
            {issues.errors.length === 0 && <p className="rounded border border-green-300 bg-green-50 px-3 py-2 text-green-900">No problems found.</p>}
            {issues.errors.length > 0 && (
              <ul className="list-disc space-y-1 rounded border border-red-300 bg-red-50 py-2 pl-7 pr-3 text-red-900">
                {issues.errors.map((e, n) => <li key={n}>{e.message}</li>)}
              </ul>
            )}
            {issues.warnings.length > 0 && (
              <ul className="list-disc space-y-1 rounded border border-amber-300 bg-amber-50 py-2 pl-7 pr-3 text-amber-900">
                {issues.warnings.map((w, n) => <li key={n}>{w.message}</li>)}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">5. Preview a sample month</h2>
        <p className="text-sm text-muted-foreground">Type an invented monthly pay to see what the schedule does to it. It is worked by the same exact function the payroll uses. Nothing is saved.</p>
        <div className="grid gap-3 sm:grid-cols-5">
          {(["regularTaxable", "irregularTaxable", "employeePension", "basic", "annualRent"] as const).map((k) => (
            <div key={k}>
              <Label htmlFor={`s-${k}`}>{{ regularTaxable: "Regular taxable pay (₦ a month)", irregularTaxable: "One-off taxable pay (₦)", employeePension: "Employee pension (₦ a month)", basic: "Basic pay (₦ a month)", annualRent: "Annual rent (₦, optional)" }[k]}</Label>
              <Input id={`s-${k}`} type="number" min={0} step="0.01" value={sample[k]} onChange={(e) => { setSample({ ...sample, [k]: e.target.value }); setPreview(null); }} />
            </div>
          ))}
        </div>
        <Button type="button" variant="outline" onClick={runPreview} disabled={pending || sample.regularTaxable.trim() === ""}>Work the sample</Button>
        {preview && (
          <div className="space-y-2 text-sm">
            {preview.exempt ? (
              <p className="rounded border px-3 py-2">Exempt under {preview.exemptionCode}: annual gross ₦{naira(preview.annualGross)} is within the ceiling. PAYE ₦0.00.</p>
            ) : (
              <>
                <table className="w-full text-left">
                  <tbody>
                    <tr><td>Annual gross</td><td className="text-right">₦{naira(preview.annualGross)}</td></tr>
                    {preview.reliefs.map((r) => <tr key={r.code}><td>Relief: {r.name}</td><td className="text-right">−₦{naira(r.amount)}</td></tr>)}
                    <tr><td>Chargeable income</td><td className="text-right">₦{naira(preview.annualChargeable)}</td></tr>
                  </tbody>
                </table>
                <table className="w-full text-left">
                  <thead><tr><th>Band</th><th className="text-right">Rate</th><th className="text-right">Chargeable income in the band</th></tr></thead>
                  <tbody>
                    {preview.bandRows.map((b, n) => <tr key={n}><td>₦{naira(b.from)} to {b.to === null ? "no limit" : `₦${naira(b.to)}`}</td><td className="text-right">{b.rate}%</td><td className="text-right">₦{naira(b.inBand)}</td></tr>)}
                  </tbody>
                </table>
                <p>Annual tax ₦{naira(preview.annualTax)}. <strong>PAYE for the month: ₦{naira(preview.monthlyPaye)}.</strong></p>
              </>
            )}
          </div>
        )}
      </section>

      <section className="space-y-3 rounded border p-4">
        <h2 className="font-semibold">6. Save as a draft</h2>
        <p className="text-sm text-muted-foreground">Saving creates the rule <strong>switched off</strong>. The payroll cannot use it until it has been put forward, verified by one person from HR and one from Finance, and published. The server checks the schedule again before saving.</p>
        <Button type="button" onClick={save} disabled={pending || !issues || issues.errors.length > 0}>Save as a draft</Button>
      </section>
    </div>
  );
}
