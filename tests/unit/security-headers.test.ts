import { describe, expect, it } from "vitest";
import config from "../../next.config";

/** The browser protections every page is sent with: no framing by another site, no content-type guessing, no address leaking to other sites. */
async function headersFor(path: string): Promise<Record<string, string>> {
  const rules = await config.headers!();
  const out: Record<string, string> = {};
  for (const r of rules) if (new RegExp(`^${r.source}$`).test(path)) for (const h of r.headers) out[h.key.toLowerCase()] = h.value;
  return out;
}

describe("security headers", () => {
  it.each(["/login", "/payroll", "/employees/abc", "/"])("protects the page %s", async (path) => {
    const h = await headersFor(path);
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["content-security-policy"]).toContain("form-action 'self'");
    expect(h["content-security-policy"]).toContain("object-src 'none'");
    expect(h["content-security-policy"]).toContain("base-uri 'self'");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["strict-transport-security"]).toMatch(/^max-age=\d{7,}$/);
    expect(h["permissions-policy"]).toContain("camera=()");
  });

  it("leaves the policy of the api routes to the routes themselves, which set stricter ones for files", async () => {
    const h = await headersFor("/api/documents/file");
    expect(h["content-security-policy"]).toBeUndefined();
    expect(h["x-content-type-options"]).toBe("nosniff");
  });
});
