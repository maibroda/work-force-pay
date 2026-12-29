/**
 * One reading of a database address, for the checks that guard destructive commands (seed, reset, sealing back-fill), so they cannot disagree about which database is meant.
 * It reads the address as the connection does: `?host=` and `?user=` override what the address says, and the last one given wins. Nothing here returns the password.
 */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const bare = (host: string) => host.replace(/^\[|\]$/g, "").toLowerCase();

export const isLocalHost = (host: string) => LOCAL_HOSTS.has(bare(host));

export type DbAddress = { name: string; user: string; urlHost: string; redirect: string | null };

/** Nothing if the address cannot be read. */
export function readDbAddress(databaseUrl: string | undefined): DbAddress | null {
  let url: URL;
  try {
    url = new URL((databaseUrl ?? "").trim());
  } catch {
    return null;
  }
  const last = (key: string) => url.searchParams.getAll(key).at(-1) || null;
  return { name: decodeURIComponent(url.pathname.replace(/^\//, "")), user: last("user") ?? decodeURIComponent(url.username), urlHost: bare(url.hostname), redirect: last("host") };
}

/**
 * What has to be typed to confirm a database, and where it is. On this machine its name is enough. Anywhere else it is not: hosted databases are often all called "postgres",
 * so the user, host and database are asked for. Nothing if the address names no database or no host.
 */
export function targetOf(databaseUrl: string | undefined): { confirm: string; where: string } | null {
  const address = readDbAddress(databaseUrl);
  if (!address) return null;
  const host = address.redirect ? bare(address.redirect) : address.urlHost;
  if (!address.name || !host) return null;
  const where = `${address.user}@${host}/${address.name}`;
  return { confirm: isLocalHost(host) && isLocalHost(address.urlHost) ? address.name : where, where };
}
