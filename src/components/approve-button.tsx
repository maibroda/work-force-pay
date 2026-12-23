import { ActionButton } from "@/components/action-button";
import type { ActionResult } from "@/lib/action-result";
import type { OwnEntry } from "@/lib/second-person";

/** The approve button on an item somebody entered: on your own entry it says another person approves it, or, if only you can, asks why. The service checks again. */
export function ApproveButton({ own, action, children }: { own: OwnEntry; action: (reason?: string) => Promise<ActionResult>; children: React.ReactNode }) {
  if (own === "blocked") return <span className="text-xs text-muted-foreground">A different person approves this</span>;
  return (
    <ActionButton action={action} variant="success" reason={own === "reason"} reasonPlaceholder="Your own entry: why? (20+ characters)">
      {children}
    </ActionButton>
  );
}
