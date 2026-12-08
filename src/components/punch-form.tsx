"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { recordPunchAction } from "@/app/actions/punches";
import { toast } from "./toaster";

type Opt = { value: string; label: string };

/** Records an arrival or a leaving time. The device's own clock is sent with it, so a clock that is wrong by more than 5 minutes is flagged. */
export function PunchForm({ people, sites, today }: { people: Opt[]; sites: Opt[]; today: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [v, setV] = useState({ kind: "IN", employeeId: "", beatId: "", date: today, time: "", source: "SUPERVISOR" });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const submit = () =>
    start(async () => {
      const res = await recordPunchAction({ ...v, deviceAt: new Date().toISOString() });
      toast(res.ok, res.ok ? (res.message ?? "Recorded.") : (res.error ?? "Failed."));
      if (res.ok) {
        setV({ ...v, employeeId: "", time: "" });
        router.refresh();
      }
    });
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div>
        <Label>Arrived or left</Label>
        <Select value={v.kind} onChange={set("kind")}>
          <option value="IN">Arrived</option>
          <option value="OUT">Left</option>
        </Select>
      </div>
      <div>
        <Label>Person</Label>
        <Select value={v.employeeId} onChange={set("employeeId")}>
          <option value="">— Select —</option>
          {people.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </Select>
      </div>
      <div>
        <Label>Site</Label>
        <Select value={v.beatId} onChange={set("beatId")}>
          <option value="">— Select —</option>
          {sites.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </Select>
      </div>
      <div>
        <Label>Date (Nigerian time)</Label>
        <Input type="date" value={v.date} onChange={set("date")} />
      </div>
      <div>
        <Label>Time (24-hour, such as 07:05)</Label>
        <Input type="text" inputMode="numeric" placeholder="07:05" value={v.time} onChange={set("time")} />
      </div>
      <div>
        <Label>Where the time came from</Label>
        <Select value={v.source} onChange={set("source")}>
          <option value="SUPERVISOR">Entered by a supervisor</option>
          <option value="SHARED_DEVICE">Shared device at the site</option>
        </Select>
      </div>
      <div className="sm:col-span-3">
        <Button onClick={submit} disabled={pending}>Record</Button>
      </div>
    </div>
  );
}
