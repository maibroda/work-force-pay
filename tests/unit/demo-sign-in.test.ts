import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/(auth)/login/page";
import { demoSignInEnabled } from "@/lib/demo-sign-in";

// The sign-in page is public. It used to show the demo accounts and their password to everybody (docs/plans/sign-in-demo-accounts.md). It now shows them only while DEMO_SIGN_IN=on.

vi.mock("@/lib/auth/session", () => ({ getSession: async () => null }));
vi.mock("@/app/actions/auth", () => ({ loginAction: async () => undefined, verifyTotpLoginAction: async () => undefined }));

const page = async () => renderToStaticMarkup(createElement("div", null, await LoginPage({ searchParams: Promise.resolve({}) })));
const emailBox = (html: string) => html.match(/<input[^>]*name="email"[^>]*>/)?.[0] ?? "";

afterEach(() => vi.unstubAllEnvs());

describe("the demo sign-in switch", () => {
  it("is off unless the value is exactly the word on", () => {
    for (const value of [undefined, "", "true", "1", "yes", "off", "onn"]) expect(demoSignInEnabled({ DEMO_SIGN_IN: value }), String(value)).toBe(false);
    for (const value of ["on", "ON", " on "]) expect(demoSignInEnabled({ DEMO_SIGN_IN: value }), value).toBe(true);
  });
});

describe("the sign-in page", () => {
  it("shows no demo address, no password and an empty email box when the switch is off", async () => {
    for (const value of ["", "true"]) {
      vi.stubEnv("DEMO_SIGN_IN", value);
      const html = await page();
      expect(emailBox(html), value).not.toBe("");
      expect(emailBox(html), value).not.toContain("value=");
      expect(html, value).not.toContain("demosecurity");
      expect(html, value).not.toContain("Password123");
      expect(html, value).not.toMatch(/demo account/i);
    }
  });
  it("shows the list and fills in the admin address when the switch is on", async () => {
    vi.stubEnv("DEMO_SIGN_IN", "on");
    const html = await page();
    expect(emailBox(html)).toContain('value="admin@demosecurity.test"');
    expect(html).toContain("Password123!");
    expect(html).toContain("emp25@demosecurity.test");
  });
});
