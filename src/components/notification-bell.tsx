"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell } from "lucide-react";
import { badgeText, type InboxEntry } from "@/lib/waiting";
import { markNotificationsReadAction } from "@/app/actions/notifications";

/** How often the number is checked while the page is in view. */
const EVERY_MS = 30_000;

const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Lagos" });

/** The list inside the bell. Plain text and links, so it reads well with a screen reader and on a slow connection. */
export function BellPanel({ total, entries, failed, unread = 0, onFollow, onMarkRead }: { total: number; entries: (InboxEntry & { unread?: boolean })[] | null; failed: boolean; unread?: number; onFollow?: () => void; onMarkRead?: () => void }) {
  return (
    // below a wide screen the header wraps and the bell can sit anywhere across it, so the list spans the screen just under the bell; on a wide screen it hangs from the bell
    <div role="dialog" aria-label="Waiting for you" className="fixed inset-x-2 z-50 mt-1 max-h-[60vh] overflow-auto rounded-md border bg-card text-left shadow-lg lg:absolute lg:inset-x-auto lg:right-0 lg:top-full lg:max-h-[70vh] lg:w-96">
      <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="font-semibold">Waiting for you</h2>
        {!failed && unread > 0 && (
          <button type="button" onClick={onMarkRead} className="text-sm underline">
            Mark all as read
          </button>
        )}
      </div>
      {failed && <p role="alert" className="px-3 py-2 text-red-800">The list could not be loaded. Check your connection and open it again.</p>}
      {!failed && entries === null && <p className="px-3 py-2 text-muted-foreground">Loading…</p>}
      {!failed && entries?.length === 0 && <p className="px-3 py-2 text-muted-foreground">Nothing is waiting for you.</p>}
      {!failed && !!entries?.length && (
        <ul className="divide-y">
          {entries.map((e) => (
            <li key={`${e.queue}:${e.id}`} className="px-3 py-2">
              <p className="font-medium">
                {e.title}
                {e.unread && <span className="ml-2 rounded bg-blue-100 px-1.5 text-xs font-semibold text-blue-900">New</span>}
              </p>
              <p className="text-muted-foreground">
                {e.area}
                {e.reference ? ` · ${e.reference}` : ""}
              </p>
              <p className="text-muted-foreground">
                {[e.submittedBy ? `From ${e.submittedBy}` : "", e.since ? when(e.since) : "", "Awaiting decision"].filter(Boolean).join(" · ")}
              </p>
              <Link href={e.href} onClick={onFollow} className="font-medium underline">
                Review<span className="sr-only">: {e.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {!failed && !!entries?.length && total > entries.length && (
        <p className="border-t px-3 py-2 text-muted-foreground">
          Showing the newest {entries.length} of {total}. Open a queue to see the rest.
        </p>
      )}
      <p className="border-t px-3 py-2">
        <Link href="/notifications" onClick={onFollow} className="underline">
          Notification history
        </Link>
      </p>
    </div>
  );
}

/** The bell at the top of every page: how many things wait for this person, checked every 30 seconds while the page is in view. */
export function NotificationBell() {
  // null until the first answer: the bell does not say "nothing" before it knows
  const [total, setTotal] = useState<number | null>(null);
  const [entries, setEntries] = useState<(InboxEntry & { unread?: boolean })[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  const stopped = useRef(false);
  const path = usePathname();

  const load = useCallback(async () => {
    if (stopped.current) return;
    const list = openRef.current;
    try {
      const res = await fetch(`/api/me/waiting${list ? "?list=1" : ""}`, { cache: "no-store", headers: { Accept: "application/json" } });
      // signed out, or not allowed: stop asking until the page is loaded again
      if (res.status === 401 || res.status === 403 || res.redirected) {
        stopped.current = true;
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { total: number; unread?: number; entries?: (InboxEntry & { unread?: boolean })[] };
      setTotal(body.total);
      setUnread(body.unread ?? 0);
      if (body.entries) setEntries(body.entries);
      setFailed(false);
    } catch {
      if (list) setFailed(true);
    }
  }, []);

  useEffect(() => {
    openRef.current = open;
    void load();
  }, [open, path, load]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(tick, EVERY_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  const badge = badgeText(total ?? 0);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={total === null ? "Waiting for you" : `Waiting for you: ${total || "nothing"}`}
        className="relative flex h-9 w-9 items-center justify-center rounded hover:bg-accent"
        onClick={() => setOpen((v) => !v)}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {badge && (
          <span data-testid="bell-count" className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-red-700 px-1 text-center text-[10px] font-semibold leading-4 text-white">
            {badge}
          </span>
        )}
      </button>
      {open && (
        <BellPanel
          total={total ?? 0}
          entries={entries}
          failed={failed}
          unread={unread}
          onFollow={() => setOpen(false)}
          onMarkRead={async () => {
            await markNotificationsReadAction();
            await load();
          }}
        />
      )}
    </div>
  );
}
