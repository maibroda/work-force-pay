import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WaitingOnMe } from "@/components/waiting-on-me";
import { QUEUES, toItem } from "@/lib/waiting";

const q = (k: string) => QUEUES.find((x) => x.key === k)!;
const html = (items: ReturnType<typeof toItem>[]) => renderToStaticMarkup(createElement(WaitingOnMe, { items }));

describe("the What needs you panel", () => {
  it("shows nothing when nothing is waiting", () => {
    expect(html([])).toBe("");
  });
  it("shows each queue as its sentence and a link to its page", () => {
    const out = html([toItem(q("PAY_RATES"), 2), toItem(q("ATTENDANCE"), 1)]);
    expect(out).toContain("What needs you");
    expect(out).toMatch(/<a [^>]*href="\/employees\/pay-rates"[^>]*>2 pay rate proposals waiting for your decision<\/a>/);
    expect(out).toMatch(/<a [^>]*href="\/operations\/attendance-approval"[^>]*>1 attendance day waiting for your approval<\/a>/);
  });
  it("says in words, not only colour, that something is overdue", () => {
    expect(html([toItem(q("DATA_REQUESTS"), 3, 1)])).toContain("Overdue: answer these first");
    expect(html([toItem(q("DATA_REQUESTS"), 3, 0)])).not.toContain("Overdue");
  });
});
