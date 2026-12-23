/**
 * Reads the audit calls in a source text and reports those whose entry carries an email address (docs/plans/audit-no-user-email.md).
 * The first argument of logAudit is the acting person's context and is not stored, so only the entry (second argument) is read.
 */

/** Everything between the matching brackets of the call that starts at `open` (the index of its "("), or null if unbalanced. */
function callArguments(src: string, open: number): string[] | null {
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      for (i++; i < src.length && src[i] !== q; i++) if (src[i] === "\\") i++;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth === 0) {
        args.push(src.slice(start, i));
        return args;
      }
    } else if (c === "," && depth === 1) {
      args.push(src.slice(start, i));
      start = i + 1;
    }
  }
  return null;
}

/** Text with the words inside quotes removed (a field NAME is allowed) but the code inside `${...}` of a template kept. */
function withoutWords(text: string): string {
  return text
    .replace(/`((?:[^`\\]|\\.)*)`/g, (_m, body: string) => [...body.matchAll(/\$\{([^}]*)\}/g)].map((x) => ` ${x[1]} `).join("") || '""')
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
}

/**
 * A key that holds an address (email, emails, emailAddress, extraEmails), or a read of one (x.email). A count or a flag such as noEmail or emailEnabled
 * is not an address and is not flagged.
 */
const CARRIES_AN_ADDRESS = /(?:^|[^\w])(?:email|emails|emailAddress|extraEmails)\s*[:,}]|\.(?:email|emails|emailAddress)\b/;

/** The audit calls in `src` whose entry mentions an email, as `action` (or "?") strings. */
export function emailsInAuditCalls(src: string): string[] {
  const found: string[] = [];
  for (const m of src.matchAll(/\blogAudit\s*\(/g)) {
    const args = callArguments(src, m.index! + m[0].length - 1);
    if (!args || args.length < 2) continue;
    const entry = args[1];
    const code = withoutWords(entry);
    if (CARRIES_AN_ADDRESS.test(code)) found.push(/action:\s*"([A-Z0-9_]+)"/.exec(entry)?.[1] ?? "?");
  }
  return found;
}
