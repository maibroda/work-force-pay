import type { z } from "zod";

/**
 * Reads a change to SOME fields of a form: what comes back holds only what was sent. Zod 4's `partial()` fills a field's starting value (`default`) in when it is left out, so
 * saving that would overwrite what is already recorded. Every partial update goes through here.
 */
export function parsePatch<S extends z.ZodObject>(schema: S, raw: unknown): Partial<z.output<S>> {
  const parsed = schema.partial().parse(raw) as Record<string, unknown>;
  const sent = (raw ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(parsed).filter(([key]) => sent[key] !== undefined)) as Partial<z.output<S>>;
}
