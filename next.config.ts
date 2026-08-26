import type { NextConfig } from "next";

// COMMANDMENT 11/10: foundation-owned. Do not add a custom webpack() block —
// Next.js 16 builds with Turbopack and a discovered webpack config fails the build.
const nextConfig = {
  cacheComponents: false,
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    // Belt-and-braces for authenticated surfaces. Route handlers already set these,
    // but a page segment in Next 16 cannot set its own headers, so they are set here.
    return [
      {
        source: "/:path(console|portal|order)/:rest*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0, must-revalidate" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
} satisfies NextConfig;

export default nextConfig;
