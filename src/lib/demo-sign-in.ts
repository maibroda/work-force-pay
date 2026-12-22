/**
 * The demo sign-in switch (docs/plans/sign-in-demo-accounts.md; CLAUDE.md rule 8: switches start OFF).
 *
 * The sign-in page is public. While `DEMO_SIGN_IN` is exactly "on" (any capitals, spaces around it ignored) it lists the demo accounts and their published password and fills in the
 * demo administrator's address. "true", "1", "yes" or a typo leave it OFF. It is for a demo on your own computer: leave it unset wherever the internet can reach.
 */
export function demoSignInEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.DEMO_SIGN_IN ?? "").trim().toLowerCase() === "on";
}
