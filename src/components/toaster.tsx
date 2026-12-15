"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import type { Problem } from "@/lib/problem";
import { ProblemNotice } from "./problem-notice";

type Toast = { id: number; ok: boolean; text: string; problem?: Problem | null };
const listeners = new Set<(t: Toast) => void>();
let seq = 0;

/** `problem` is what the server knew about a refusal (title, cause, next step, fix link); passed when the action's result has one. Without it the toast is the plain message, as before. */
export function toast(ok: boolean, text: string, problem?: Problem | null) {
  const t = { id: ++seq, ok, text, problem };
  listeners.forEach((l) => l(t));
}

export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const l = (t: Toast) => {
      setItems((x) => [...x, t]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== t.id)), t.ok ? 3500 : t.problem?.fixPath ? 25000 : 8000);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return (
    <div
      className="no-print fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2"
      role="status"
      aria-live="polite"
    >
      {items.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2 rounded-md border px-3 py-2 text-sm shadow-lg ${t.ok ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-red-200 bg-red-50 text-red-900"}`}
        >
          {t.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          {t.ok ? <span>{t.text}</span> : <ProblemNotice message={t.text} problem={t.problem} compact />}
        </div>
      ))}
    </div>
  );
}
