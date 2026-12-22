/**
 * The list of pictures for the user manual. One entry per picture; `npm run manual:shots` takes them all.
 *
 * An entry says WHERE to point the camera (a route), WHO is signed in (a demo role, or nobody for a public page),
 * what to wait for before the shot, and the caption a chapter shows under it. The capture date and commit of each
 * picture are written to docs/manual/shots-log.json by the script, not typed here.
 *
 * Rules (checked by tests/unit/manual-shots-manifest.test.ts, no browser needed):
 *   - the route is a real page, and the role may really open it;
 *   - a caption never states a statutory rate; a picture that shows rates says "demo values";
 *   - every picture is of the SYNTHETIC demo company, with its "Demo company" banner left in.
 */
import type { Role } from "../../src/lib/auth/permissions";

/** One fixed window size for every picture, so the manual looks the same throughout. */
export const VIEWPORT = { width: 1280, height: 800 } as const;

/** Pages that work without signing in: photographed signed out. */
export const PUBLIC_ROUTES = ["/login"];

export interface ShotEntry {
  /** Becomes the file name: public/manual/img/<id>.png */
  id: string;
  route: string;
  /** The demo role to sign in as; null only for a public page. */
  role: Role | null;
  caption: string;
  /** Text that must be on the page before the shot (default: the page's main heading is there). */
  waitText?: string;
  /** True when the page shows statutory rates or thresholds: the caption must then say "demo values". */
  showsRates?: boolean;
  /** True when the route forwards to another page of the app (for example to the current run); the picture is of where it lands. */
  forwards?: boolean;
  /** Optional crop, in pixels of the window. */
  crop?: { x: number; y: number; width: number; height: number };
}

export const SHOTS: ShotEntry[] = [
  {
    id: "sign-in",
    route: "/login",
    role: null,
    caption: "The sign-in page: your email and your password. Forgotten it? Use Forgot password?",
    waitText: "Sign in",
    // just the form, which sits in the middle of the page (the demo accounts are shown only when DEMO_SIGN_IN is on)
    crop: { x: 420, y: 215, width: 440, height: 370 },
  },
  {
    id: "dashboard",
    route: "/",
    role: "PAYROLL_ADMIN",
    caption: "The dashboard as a payroll officer sees it: the current payroll, the problems that block it and the headline figures.",
    waitText: "Dashboard",
  },
  {
    id: "problems",
    route: "/problems",
    role: "PAYROLL_ADMIN",
    caption: "Problems: everything that must be put right before the next payroll can be approved.",
  },
  {
    id: "payroll-control",
    route: "/payroll/control",
    role: "PAYROLL_ADMIN",
    caption: "The Payroll Control Centre: where a payroll is checked, step by step, from open to locked. It opens on the current run.",
    forwards: true,
  },
  {
    id: "payroll-runs",
    route: "/payroll/runs",
    role: "PAYROLL_ADMIN",
    caption: "Payroll runs: each month's run and where it stands.",
  },
  {
    id: "payroll-periods",
    route: "/payroll/periods",
    role: "PAYROLL_ADMIN",
    caption: "Payroll periods: the months that are open, calculated, approved or locked.",
  },
  {
    id: "employees",
    route: "/employees",
    role: "HR_ADMIN",
    caption: "The employee list as an HR administrator sees it (invented people).",
  },
  {
    id: "clients",
    route: "/clients",
    role: "COMPANY_ADMIN",
    caption: "Clients: the organisations whose sites your workers are deployed to (invented clients).",
  },
  {
    id: "payroll-rules",
    route: "/settings/payroll-rules",
    role: "PAYROLL_ADMIN",
    caption: "Payroll rules: the settings the calculation reads. The figures are demo values, not advice.",
    showsRates: true,
  },
  {
    id: "help-centre",
    route: "/help",
    role: "PAYROLL_ADMIN",
    caption: "The Help Centre: the manual's chapters for your role, each marked Draft until it has been reviewed.",
    waitText: "Chapters",
  },
];
