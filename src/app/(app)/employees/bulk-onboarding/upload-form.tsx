"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { toast } from "@/components/toaster";

/** Sends the filled workbook to the server (multipart, up to 10 MB), which stores it encrypted and checks it, then opens the result. Nothing is posted. */
export function UploadForm() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");

  const send = async () => {
    const file = input.current?.files?.[0];
    if (!file) return toast(false, "Choose the filled-in workbook first.");
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/bulk-onboarding/upload", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { batch?: { id: string }; error?: string };
      if (!res.ok || !body.batch) return toast(false, body.error ?? "The upload failed. Nothing was saved.");
      toast(true, "Uploaded and checked.");
      router.push(`/employees/bulk-onboarding/${body.batch.id}`);
    } catch {
      toast(false, "The upload could not be sent. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="onboarding-file">Filled-in onboarding workbook (.xlsx)</Label>
        <Input id="onboarding-file" ref={input} type="file" accept=".xlsx" disabled={busy} onChange={(e) => setName(e.target.files?.[0]?.name ?? "")} />
        <p className="text-xs text-muted-foreground">Up to 10 MB and 25,000 rows on a sheet. The file is stored encrypted and checked. Nothing is created or changed in your company by this step.</p>
      </div>
      <Button onClick={send} disabled={busy || !name}>
        {busy ? "Checking…" : "Upload and check"}
      </Button>
    </div>
  );
}
