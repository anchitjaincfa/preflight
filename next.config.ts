import type { NextConfig } from "next";

// COMMANDMENT 11/10: foundation-owned. Do not add a custom webpack() block —
// Next.js 16 builds with Turbopack and a discovered webpack config fails the build.
const nextConfig = {
  cacheComponents: false,
  poweredByHeader: false,
  reactStrictMode: true,
} satisfies NextConfig;

export default nextConfig;
