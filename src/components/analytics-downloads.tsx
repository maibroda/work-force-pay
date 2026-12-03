import { buttonVariants } from "@/components/ui/button";

/** Excel and CSV downloads of an analytics page's cards (HR analytics A7). They use the existing report download, which needs two-factor sign-in where the role requires it, and every download is recorded in the audit log with its format, month and row count. */
export function AnalyticsDownloads({ type, month }: { type: "analytics-executive" | "analytics-recruitment" | "analytics-productivity" | "analytics-hr-investment"; month: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Download these figures for {month}:</span>
      <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/${type}?month=${month}&format=xlsx`}>
        Excel
      </a>
      <a className={buttonVariants({ variant: "outline", size: "sm" })} href={`/api/reports/${type}?month=${month}`}>
        CSV
      </a>
    </div>
  );
}
