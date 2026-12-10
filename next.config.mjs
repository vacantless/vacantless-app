import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // S861 (Next.js 16): `next build` no longer runs ESLint and the `eslint`
  // option is gone. `tsc --noEmit` stays the enforced gate; `npm run lint`
  // (eslint .) is the manual hygiene check.
  // S751 (Fable review, lower list): basic security headers on every response.
  // No page is meant to be framed by another site (the app frames only its own
  // pages and signed document links), so framing is same-origin only. No full
  // script CSP yet: it would need a nonce pass over every inline script first.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
  // S728: the nav says Plans -> /#pricing, but people type /pricing and ads
  // link it. Both short paths were 404s.
  async redirects() {
    return [
      // S875e: /pricing is a real page now (S875d); /plans goes there. The
      // home page has no #product section any more.
      { source: "/plans", destination: "/pricing", permanent: true },
      { source: "/features", destination: "/", permanent: true },
      { source: "/compare", destination: "/compare/showinghero", permanent: true },
      { source: "/videos", destination: "/how-to", permanent: true },
    ];
  },
  // S861 (Next 16 / Turbopack): the LTB and Ontario lease PDFs read at runtime
  // (fs.readFileSync) must be traced into each route's serverless function or
  // the download 500s in prod. Keys are globs: brackets in [id]/[token] are
  // escaped, or they read as a character class and match nothing (Turbopack
  // dropped every bracketed route this way). This list is the exact per-route
  // set the Next 14 webpack build bundled (S861 check: scripts compare
  // .next/**/*.nft.json before and after).
  outputFileTracingIncludes: {
    "/dashboard/tenancies/\\[id\\]": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/l1/official": ["./lib/forms/ltb-l1-2026.pdf", "./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/l10/official": ["./lib/forms/ltb-l10-2026.pdf", "./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/l2/official": ["./lib/forms/ltb-l2-2026.pdf", "./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/l9/official": ["./lib/forms/ltb-l9-2026.pdf", "./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/lease/\\[leaseId\\]": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/lease/\\[leaseId\\]/certificate": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/lease/\\[leaseId\\]/standard": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/lease/\\[leaseId\\]/standard/pdf": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf", "./lib/forms/ontario-2229e-2020-12-flat.pdf"],
    "/dashboard/tenancies/\\[id\\]/n1": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/n12/official": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/n13/official": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n13-2026.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/n4/official": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/dashboard/tenancies/\\[id\\]/n5/official": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf", "./lib/forms/ltb-n5-2026.pdf"],
    "/dashboard/tenancies/\\[id\\]/n6/official": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf", "./lib/forms/ltb-n6-2026.pdf"],
    "/dashboard/tenancies/\\[id\\]/n8/official": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf", "./lib/forms/ltb-n8-2026.pdf"],
    "/dashboard/tenancies/\\[id\\]/receipt": ["./lib/forms/ltb-n12-2026-10.pdf", "./lib/forms/ltb-n4-2026-09.pdf"],
    "/n1/\\[token\\]/official": ["./lib/forms/ltb-n1-2022.pdf"],
    "/notice/\\[token\\]/official": ["./lib/forms/ltb-n4-2026-09.pdf"],
    "/tools/n12/official": ["./lib/forms/ltb-n12-2026-10.pdf"],
    "/tools/n4/official": ["./lib/forms/ltb-n4-2026-09.pdf"],
    "/tools/n8/official": ["./lib/forms/ltb-n8-2026.pdf"],
    "/tools/rent-increase/n1/official": ["./lib/forms/ltb-n1-2022.pdf"],
    "/tools/standard-lease": ["./lib/forms/ontario-2229e-2020-12-flat.pdf"],
    "/tools/standard-lease/pdf": ["./lib/forms/ontario-2229e-2020-12-flat.pdf"],
  },
  experimental: {
    // Photo uploads ride a server action as multipart FormData. The default
    // body cap is 1 MB — far too small for phone photos — so raise it. Each
    // file is still validated at 10 MB (lib/photos.ts MAX_PHOTO_BYTES); this
    // headroom lets a few photos upload in one submit.
    serverActions: {
      bodySizeLimit: "30mb",
    },
  },
  // S861: Turbopack is the Next 16 default bundler; same canvas alias as below.
  turbopack: {
    resolveAlias: {
      canvas: "./lib/empty-module.js",
    },
  },
  webpack: (config) => {
    // pdf.js (client-side MLS data-sheet import, S292) references the Node-only
    // optional `canvas` package on its server path; the browser build never
    // needs it. Alias it to false so webpack doesn't try to bundle/resolve it
    // (the standard Next.js + pdf.js fix) — keeps the client build clean.
    config.resolve.alias.canvas = false;
    return config;
  },
};

export default withNextIntl(nextConfig);
