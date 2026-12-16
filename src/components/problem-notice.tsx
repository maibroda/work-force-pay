import Link from "next/link";
import type { Problem } from "@/lib/problem";

/**
 * What a person sees when something is refused: the message as it has always read, with, when the system knows more, a short title, the likely cause, the next step and a button to the screen
 * that fixes it. Without a problem it is exactly the old plain message. Plain text and a link only, so it works on a slow connection and with a screen reader.
 */
export function ProblemNotice({ message, problem, compact = false }: { message: string; problem?: Problem | null; compact?: boolean }) {
  if (!problem) return <span>{message}</span>;
  return (
    <span className="block space-y-1">
      <strong className="block">{problem.title}</strong>
      <span className="block">{message}</span>
      {!compact && problem.cause && <span className="block text-xs opacity-90">Why: {problem.cause}</span>}
      {!compact && problem.nextStep && <span className="block text-xs opacity-90">What to do: {problem.nextStep}</span>}
      {problem.ref && <span className="block text-xs opacity-70">Reference: {problem.ref}</span>}
      {problem.fixPath && (
        <Link href={problem.fixPath} className="mt-1 inline-block font-medium underline">
          {problem.fixLabel ?? "Open the screen that fixes it"}
        </Link>
      )}
    </span>
  );
}
