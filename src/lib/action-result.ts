import type { Problem } from "@/lib/problem";

export type ActionResult = {
  ok: boolean;
  message?: string;
  error?: string;
  /** On failure: what kind of problem it is and what to do about it. The error text above is always present as well. */
  problem?: Problem;
  redirectTo?: string;
  data?: unknown;
};
