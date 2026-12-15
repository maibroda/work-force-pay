import Link from "next/link";
import type { WaitingItem } from "@/lib/waiting";

/**
 * "What needs you": the queues waiting on this person, each a count and a link. Nothing is shown when nothing is waiting. Plain links and text (works on a slow connection and with a screen
 * reader); an item that is overdue says so in words as well as colour.
 */
export function WaitingOnMe({ items }: { items: WaitingItem[] }) {
  if (!items.length) return null;
  return (
    <section aria-labelledby="waiting-on-me" className="no-print mb-4 rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
      <h2 id="waiting-on-me" className="mb-2 font-semibold">
        What needs you
      </h2>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.key}>
            <Link href={i.href} className="underline">
              {i.text}
            </Link>
            {i.overdue > 0 && <span className="ml-2 font-medium text-red-800">Overdue: answer these first</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
