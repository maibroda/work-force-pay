"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { generateRosterAction, importRosterAction, setBeatRequirementsAction, setRotationPatternAction } from "@/app/actions/rosters";
import { toast } from "./toaster";
import { fileToBase64 } from "./import-file";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
type ShiftOpt = { id: string; code: string };

/** The pattern of a rotation: one box per weekday of each week of the cycle, a shift or a day off. */
export function RotationPatternEditor({ rotationId, cycleWeeks, cells, shifts }: { rotationId: string; cycleWeeks: number; cells: Array<{ week: number; weekday: number; shiftDefinitionId: string | null }>; shifts: ShiftOpt[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [grid, setGrid] = useState<Record<string, string>>(() => Object.fromEntries(cells.filter((c) => c.shiftDefinitionId).map((c) => [`${c.week}:${c.weekday}`, c.shiftDefinitionId as string])));
  const save = () =>
    start(async () => {
      const out = Object.entries(grid).filter(([, v]) => v).map(([k, v]) => ({ week: Number(k.split(":")[0]), weekday: Number(k.split(":")[1]), shiftDefinitionId: v }));
      const res = await setRotationPatternAction(rotationId, out);
      toast(res.ok, res.ok ? (res.message ?? "Saved.") : (res.error ?? "Failed."));
      if (res.ok) router.refresh();
    });
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr>
              <th className="px-2 py-1 text-left font-medium">Week</th>
              {DAYS.map((x) => (
                <th key={x} className="px-1 py-1 text-left font-medium">{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: cycleWeeks }, (_, w) => (
              <tr key={w}>
                <td className="px-2 py-1">{w + 1}</td>
                {DAYS.map((_, wd) => (
                  <td key={wd} className="px-1 py-1">
                    <Select className="h-8 w-24 text-xs" value={grid[`${w}:${wd}`] ?? ""} onChange={(e) => setGrid({ ...grid, [`${w}:${wd}`]: e.target.value })} aria-label={`Week ${w + 1} ${DAYS[wd]}`}>
                      <option value="">Off</option>
                      {shifts.map((s) => (
                        <option key={s.id} value={s.id}>{s.code}</option>
                      ))}
                    </Select>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button size="sm" onClick={save} disabled={pending}>Save pattern</Button>
    </div>
  );
}

/** Fills a draft roster from a rotation for the people chosen, each with the week of the cycle they start on. */
export function RosterGenerateForm({ rosterId, rotations, people, defaultAnchor }: { rosterId: string; rotations: Array<{ id: string; name: string; cycleWeeks: number }>; people: Array<{ id: string; label: string }>; defaultAnchor: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [rotationId, setRotationId] = useState(rotations[0]?.id ?? "");
  const [anchor, setAnchor] = useState(defaultAnchor);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const toggle = (id: string, on: boolean) => {
    const next = { ...chosen };
    if (on) next[id] = next[id] ?? "1";
    else delete next[id];
    setChosen(next);
  };
  const go = () =>
    start(async () => {
      const assignments = Object.entries(chosen).map(([employeeId, w]) => ({ employeeId, weekOffset: Math.trunc(Number(w) || 1) - 1 }));
      const res = await generateRosterAction(rosterId, rotationId, anchor, assignments);
      toast(res.ok, res.ok ? (res.message ?? "Done.") : (res.error ?? "Failed."));
      if (res.ok) router.refresh();
    });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>Rotation</Label>
          <Select value={rotationId} onChange={(e) => setRotationId(e.target.value)}>
            {rotations.map((r) => (
              <option key={r.id} value={r.id}>{r.name} ({r.cycleWeeks} {r.cycleWeeks === 1 ? "week" : "weeks"})</option>
            ))}
          </Select>
        </div>
        <div>
          <Label>Week 1 of the pattern starts the week of</Label>
          <Input type="date" value={anchor} onChange={(e) => setAnchor(e.target.value)} />
          <p className="mt-0.5 text-xs text-muted-foreground">Weeks run Monday to Sunday; any date in the first week will do.</p>
        </div>
      </div>
      <div>
        <Label>People deployed at this site</Label>
        <ul className="mt-1 divide-y rounded-md border text-sm">
          {people.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-1.5">
              <label className="flex flex-1 items-center gap-2">
                <input type="checkbox" checked={p.id in chosen} onChange={(e) => toggle(p.id, e.target.checked)} />
                {p.label}
              </label>
              {p.id in chosen && (
                <label className="flex items-center gap-1 text-xs text-muted-foreground">
                  starts on week
                  <Input className="h-8 w-16" type="number" min={1} value={chosen[p.id]} onChange={(e) => setChosen({ ...chosen, [p.id]: e.target.value })} />
                </label>
              )}
            </li>
          ))}
        </ul>
        {!people.length && <p className="mt-1 text-sm text-muted-foreground">Nobody is deployed at this site during these dates yet.</p>}
      </div>
      <Button size="sm" onClick={go} disabled={pending || !rotationId || !anchor || !Object.keys(chosen).length}>Fill the roster</Button>
    </div>
  );
}

/** Reads an Excel file in the browser and sends it to be checked and saved: all rows or none. */
export function RosterImportForm({ rosterId }: { rosterId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [file, setFile] = useState<File | null>(null);
  const go = () =>
    start(async () => {
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        toast(false, "The file is larger than 2 MB. Split it into smaller files.");
        return;
      }
      const res = await importRosterAction(rosterId, await fileToBase64(file));
      toast(res.ok, res.ok ? (res.message ?? "Done.") : (res.error ?? "Failed."));
      if (res.ok) {
        setFile(null);
        router.refresh();
      }
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a className="text-sm text-primary underline" href={`/api/operations/roster-import-template?rosterId=${rosterId}`}>
        Download the Excel format
      </a>
      <input type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" aria-label="Excel roster file" />
      <Button size="sm" onClick={go} disabled={pending || !file}>Import</Button>
    </div>
  );
}

/** What a site needs: how many people on each shift on each weekday. A blank box needs nobody. */
export function BeatRequirementsEditor({ beatId, shifts, cells }: { beatId: string; shifts: Array<{ id: string; code: string; name: string }>; cells: Array<{ shiftDefinitionId: string; weekday: number; requiredCount: number }> }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [grid, setGrid] = useState<Record<string, string>>(() => Object.fromEntries(cells.map((c) => [`${c.shiftDefinitionId}:${c.weekday}`, String(c.requiredCount)])));
  const save = () =>
    start(async () => {
      const out = Object.entries(grid)
        .filter(([, v]) => v.trim() !== "" && Number(v) !== 0)
        .map(([k, v]) => ({ shiftDefinitionId: k.split(":")[0], weekday: Number(k.split(":")[1]), requiredCount: Number(v) }));
      const res = await setBeatRequirementsAction(beatId, out);
      toast(res.ok, res.ok ? (res.message ?? "Saved.") : (res.error ?? "Failed."));
      if (res.ok) router.refresh();
    });
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="text-xs">
          <thead>
            <tr>
              <th className="px-2 py-1 text-left font-medium">Shift</th>
              {DAYS.map((x) => (
                <th key={x} className="px-1 py-1 text-left font-medium">{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shifts.map((s) => (
              <tr key={s.id}>
                <td className="px-2 py-1" title={s.name}>{s.code}</td>
                {DAYS.map((_, wd) => (
                  <td key={wd} className="px-1 py-1">
                    <Input className="h-8 w-16 text-xs" type="number" min={0} value={grid[`${s.id}:${wd}`] ?? ""} onChange={(e) => setGrid({ ...grid, [`${s.id}:${wd}`]: e.target.value })} aria-label={`${s.code} ${DAYS[wd]}: people needed`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button size="sm" onClick={save} disabled={pending}>Save requirements</Button>
    </div>
  );
}
