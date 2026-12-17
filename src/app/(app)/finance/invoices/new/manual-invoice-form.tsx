"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createManualInvoiceAction } from "@/app/actions/billing";
import { koboFromNaira, koboToNumber } from "@/lib/money-exact";
import { naira } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { toast } from "@/components/toaster";

type Opt = { value: string; label: string };
type Line = { description: string; quantity: string; rate: string };
const blank = (): Line => ({ description: "", quantity: "1", rate: "" });

/** A line's amount in whole kobo, or null while the quantity or rate is not a clean figure yet (shown as a dash, never guessed). */
function lineKobo(l: Line): number | null {
  const q = Number(l.quantity);
  if (!Number.isInteger(q) || q < 1 || !l.rate.trim()) return null;
  try {
    return koboFromNaira(Number(l.rate)) * q;
  } catch {
    return null;
  }
}

export function ManualInvoiceForm({ contracts, today, approvalRequired }: { contracts: Opt[]; today: string; approvalRequired: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [contractId, setContractId] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [billingMonth, setBillingMonth] = useState(today.slice(0, 7));
  const [reason, setReason] = useState("");
  const [vatPct, setVatPct] = useState("");
  const [whtPct, setWhtPct] = useState("");
  const [lines, setLines] = useState<Line[]>([blank()]);

  const update = (i: number, patch: Partial<Line>) => setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  const kobos = lines.map(lineKobo);
  const complete = kobos.every((k) => k !== null);
  const total = complete ? kobos.reduce<number>((a, k) => a + (k ?? 0), 0) : null;

  const save = () =>
    start(async () => {
      const res = await createManualInvoiceAction({
        contractId,
        invoiceDate,
        billingMonth,
        reason,
        vatPct,
        whtPct,
        linesJson: JSON.stringify(lines.map((l) => ({ description: l.description, quantity: Number(l.quantity), rate: Number(l.rate) }))),
      });
      toast(res.ok, res.ok ? (res.message ?? "Saved.") : (res.error ?? "Failed."));
      if (res.ok && res.redirectTo) {
        router.push(res.redirectTo);
        router.refresh();
      }
    });

  return (
    <div className="space-y-5 rounded-lg border bg-card p-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1 sm:col-span-3">
          <Label htmlFor="contractId">Contract *</Label>
          <Select id="contractId" value={contractId} onChange={(e) => setContractId(e.target.value)}>
            <option value="">— Choose the contract —</option>
            {contracts.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </Select>
          <p className="text-xs text-muted-foreground">The client is the contract&apos;s client. Its billing rule gives the direct and indirect split and says which tax applies to what.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="invoiceDate">Invoice date *</Label>
          <Input id="invoiceDate" type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          <p className="text-xs text-muted-foreground">It posts to the ledger on this date, so its accounting period must be open.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="billingMonth">Billing month *</Label>
          <Input id="billingMonth" type="month" value={billingMonth} onChange={(e) => setBillingMonth(e.target.value)} />
          <p className="text-xs text-muted-foreground">The month the charge relates to. It is shown on the invoice.</p>
        </div>
        <div className="space-y-1 sm:col-span-3">
          <Label htmlFor="reason">Why this invoice is raised without a payroll run *</Label>
          <Input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Recruitment fee for three guards placed in October" />
          <p className="text-xs text-muted-foreground">The approver reads this, and it goes into the audit trail.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="vatPct">VAT % (on the indirect charge)</Label>
          <Input id="vatPct" type="number" min={0} max={100} step="any" value={vatPct} onChange={(e) => setVatPct(e.target.value)} placeholder="from tax codes" />
          <p className="text-xs text-muted-foreground">Leave blank to use the approved VAT rate in force on the invoice date. A figure you type is used as it is.</p>
        </div>
        <div className="space-y-1">
          <Label htmlFor="whtPct">Withholding tax %</Label>
          <Input id="whtPct" type="number" min={0} max={100} step="any" value={whtPct} onChange={(e) => setWhtPct(e.target.value)} placeholder="from tax codes" />
          <p className="text-xs text-muted-foreground">Expected withholding, for information. It does not change the total due.</p>
        </div>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">Lines</p>
        <div className="mb-1 hidden grid-cols-12 gap-2 px-1 text-xs text-muted-foreground sm:grid">
          <span className="col-span-5">Description</span>
          <span className="col-span-1 text-right">Quantity</span>
          <span className="col-span-2 text-right">Rate (₦)</span>
          <span className="col-span-2 text-right">Amount</span>
          <span className="col-span-2" />
        </div>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-12 items-center gap-2 rounded-md border p-2">
              <Input className="col-span-12 sm:col-span-5" placeholder="e.g. Recruitment fee, three guards" value={l.description} onChange={(e) => update(i, { description: e.target.value })} aria-label={`Description, line ${i + 1}`} />
              <Input className="col-span-4 text-right sm:col-span-1" type="number" min={1} step={1} value={l.quantity} onChange={(e) => update(i, { quantity: e.target.value })} aria-label={`Quantity, line ${i + 1}`} />
              <Input className="col-span-5 text-right sm:col-span-2" type="number" min={0} step="0.01" placeholder="0.00" value={l.rate} onChange={(e) => update(i, { rate: e.target.value })} aria-label={`Rate, line ${i + 1}`} />
              <span className="col-span-3 text-right text-sm tabular-nums sm:col-span-2">{kobos[i] === null ? "—" : naira(koboToNumber(kobos[i] as never))}</span>
              <div className="col-span-12 flex justify-end sm:col-span-2">
                <Button type="button" variant="ghost" size="sm" disabled={lines.length === 1} onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))} aria-label={`Remove line ${i + 1}`}>
                  Remove
                </Button>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" disabled={lines.length >= 50} onClick={() => setLines((prev) => [...prev, blank()])}>
            Add a line
          </Button>
          <p className="text-sm">
            Invoice value (before VAT): <strong className="tabular-nums">{total === null ? "—" : naira(koboToNumber(total as never))}</strong>
          </p>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">VAT and the total due are worked out when you save, from the billing rule and the VAT rate, and shown on the invoice.</p>
      </div>

      <div className="flex justify-end">
        <Button type="button" onClick={save} disabled={pending}>
          {approvalRequired ? "Save as a draft" : "Save and post"}
        </Button>
      </div>
    </div>
  );
}
