import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// Sent with every response. Not a full content policy: scripts and styles are left alone, because Next writes its own inline ones.
const BASE_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];
// Pages only: nobody may show them inside another page, and forms post only back to the app. The API routes that hand out files set their own, stricter policy.
const PAGE_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
];

const nextConfig: NextConfig = {
  // The smoke test builds into its own folder so it never collides with a running dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  headers: async () => [
    { source: "/(.*)", headers: BASE_HEADERS },
    { source: "/((?!api/).*)", headers: PAGE_HEADERS },
  ],
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
  // unzipper, which exceljs uses to read workbooks, can also read from Amazon S3 with a package it does not install. We never do, and without this the build stops looking for it.
  webpack: (config) => {
    config.resolve.alias["@aws-sdk/client-s3"] = false;
    return config;
  },
  // Document uploads: a 10 MB file plus its form fields is a little over Next's default 10 MB cap on a request body that passes through the middleware.
  experimental: { serverActions: { bodySizeLimit: "5mb" }, middlewareClientMaxBodySize: "12mb" },
  // The Help Centre reads its chapters from docs/manual/chapters at run time; make sure a traced (standalone) build ships them.
  // The built PDF and Word files (npm run manual:build), when there are any, travel with the pages that offer and serve them.
  outputFileTracingIncludes: {
    "/help": ["./docs/manual/chapters/**/*", "./dist/manual/**/*"],
    "/help/[slug]": ["./docs/manual/chapters/**/*"],
    "/api/help/manual/[file]": ["./docs/manual/chapters/**/*", "./dist/manual/**/*"],
  },
};

// Safe with no Sentry account: source-map upload silently no-ops without SENTRY_AUTH_TOKEN.
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: true,
});
